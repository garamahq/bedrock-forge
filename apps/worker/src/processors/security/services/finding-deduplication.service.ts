import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "crypto";
import { PrismaService } from "../../../prisma/prisma.service";
import {
  SCAN_TYPE_OWNED_CATEGORIES,
  type SecurityFinding,
  type SecurityScanType,
} from "@bedrock-forge/shared";
import type { SecurityFindingStatus } from "@prisma/client";
import { toPrismaJsonValue } from "../../../utils/prisma-json";

export interface UpsertFindingsParams {
  serverId?: number;
  environmentId?: number;
  scanId?: number;
  scanType?: SecurityScanType;
  findings: SecurityFinding[];
  scannerVersion?: string;
}

export interface UpsertFindingsOutcome {
  newlyOpened: SecurityFinding[];
  reopened: SecurityFinding[];
  activeOpen: SecurityFinding[];
  suppressedCount: number;
  autoResolvedCount: number;
}

@Injectable()
export class FindingDeduplicationService {
  private readonly logger = new Logger(FindingDeduplicationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Computes a deterministic dedup_key for a security finding based on its
   * target scope (server or environment), category, title, and resource path.
   */
  computeDedupKey(
    scope: { serverId?: number; environmentId?: number },
    category: string,
    title: string,
    resource?: string,
  ): string {
    const raw = `${scope.serverId ?? ""}:${scope.environmentId ?? ""}:${category.trim().toLowerCase()}:${title.trim().toLowerCase()}:${(resource ?? "").trim().toLowerCase()}`;
    return createHash("sha1").update(raw).digest("hex").substring(0, 32);
  }

  /**
   * Persists findings into the security_findings table:
   * - Inserts new findings with status = 'new' and creates an initial transition record.
   * - Preserves operator-suppressed statuses ('ignored', 'false_positive') without reopening them!
   * - Reopens only previously 'resolved' or 'remediated' findings when re-detected (regression).
   * - Auto-resolves open findings exclusively within `SCAN_TYPE_OWNED_CATEGORIES[scanType]`
   *   when a completed scan no longer detects them.
   */
  async upsertFindings(
    params: UpsertFindingsParams,
  ): Promise<UpsertFindingsOutcome> {
    const {
      serverId,
      environmentId,
      scanId,
      scanType,
      findings,
      scannerVersion,
    } = params;

    const outcome: UpsertFindingsOutcome = {
      newlyOpened: [],
      reopened: [],
      activeOpen: [],
      suppressedCount: 0,
      autoResolvedCount: 0,
    };

    const now = new Date();
    const seenDedupKeys = new Set<string>();

    for (const f of findings ?? []) {
      const dedupKey = this.computeDedupKey(
        { serverId, environmentId },
        f.category,
        f.title,
        f.resource,
      );
      seenDedupKeys.add(dedupKey);

      try {
        const existing = await this.prisma.securityFinding.findFirst({
          where: { dedup_key: dedupKey },
        });

        if (existing) {
          const isSuppressed =
            existing.status === "ignored" ||
            existing.status === "false_positive";

          if (isSuppressed) {
            outcome.suppressedCount++;
            await this.prisma.securityFinding.update({
              where: { id: existing.id },
              data: {
                scan_id: scanId ? BigInt(scanId) : existing.scan_id,
                last_seen_at: now,
                scanner_version: scannerVersion ?? existing.scanner_version,
              },
            });
            continue;
          }

          const shouldReopen =
            existing.status === "resolved" || existing.status === "remediated";

          const newStatus: SecurityFindingStatus = shouldReopen
            ? "new"
            : existing.status;

          await this.prisma.securityFinding.update({
            where: { id: existing.id },
            data: {
              scan_id: scanId ? BigInt(scanId) : existing.scan_id,
              severity: f.severity,
              status: newStatus,
              description: f.description,
              evidence: toPrismaJsonValue(f.metadata ?? null),
              resource: f.resource ?? null,
              recommendation: f.remediation ?? null,
              remediation_available: f.remediation_available ?? false,
              remediation_type: f.remediation_type ?? null,
              remediation_meta: toPrismaJsonValue(f.remediation_meta ?? null),
              last_seen_at: now,
              resolved_at: shouldReopen ? null : existing.resolved_at,
              scanner_version: scannerVersion ?? existing.scanner_version,
            },
          });

          if (shouldReopen) {
            outcome.reopened.push(f);
            outcome.activeOpen.push(f);
            await this.prisma.securityFindingTransition.create({
              data: {
                finding_id: existing.id,
                from_status: existing.status,
                to_status: "new",
                note: "Reopened by scanner: finding re-detected after previous resolution",
              },
            });
            this.logger.log(
              `Reopened finding ${existing.id} [${f.category}] "${f.title}" (${existing.status} -> new)`,
            );
          } else if (newStatus !== "acknowledged") {
            outcome.activeOpen.push(f);
          }
        } else {
          const created = await this.prisma.securityFinding.create({
            data: {
              scan_id: scanId ? BigInt(scanId) : null,
              server_id: serverId ? BigInt(serverId) : null,
              environment_id: environmentId ? BigInt(environmentId) : null,
              category: f.category,
              severity: f.severity,
              status: "new",
              title: f.title,
              description: f.description,
              evidence: toPrismaJsonValue(f.metadata ?? null),
              resource: f.resource ?? null,
              recommendation: f.remediation ?? null,
              remediation_available: f.remediation_available ?? false,
              remediation_type: f.remediation_type ?? null,
              remediation_meta: toPrismaJsonValue(f.remediation_meta ?? null),
              first_seen_at: now,
              last_seen_at: now,
              scanner_version: scannerVersion ?? "1.0.0",
              dedup_key: dedupKey,
            },
          });

          await this.prisma.securityFindingTransition.create({
            data: {
              finding_id: created.id,
              from_status: null,
              to_status: "new",
              note: "Initial detection by security scanner",
            },
          });

          outcome.newlyOpened.push(f);
          outcome.activeOpen.push(f);

          this.logger.debug(
            `Created new security finding ${created.id} [${f.severity}] ${f.title}`,
          );
        }
      } catch (err) {
        this.logger.error(
          `Failed to upsert finding "${f.title}" (dedup_key: ${dedupKey}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Scoped auto-resolution: close open findings belonging ONLY to categories
    // owned by the completed scanType that were not detected in this scan run.
    const ownedCategories = scanType
      ? SCAN_TYPE_OWNED_CATEGORIES[scanType]
      : undefined;
    if (
      ownedCategories &&
      ownedCategories.length > 0 &&
      (serverId || environmentId) &&
      typeof this.prisma.securityFinding?.findMany === "function"
    ) {
      try {
        const openCandidates = await this.prisma.securityFinding.findMany({
          where: {
            ...(serverId
              ? { server_id: BigInt(serverId) }
              : { environment_id: BigInt(environmentId!) }),
            category: { in: ownedCategories },
            status: { in: ["new", "investigating"] },
          },
          select: { id: true, status: true, dedup_key: true, title: true },
        });

        for (const candidate of openCandidates) {
          if (candidate.dedup_key && seenDedupKeys.has(candidate.dedup_key)) {
            continue;
          }
          await this.prisma.securityFinding.update({
            where: { id: candidate.id },
            data: {
              status: "resolved",
              resolved_at: now,
            },
          });
          await this.prisma.securityFindingTransition.create({
            data: {
              finding_id: candidate.id,
              from_status: candidate.status,
              to_status: "resolved",
              note: `Auto-resolved: issue no longer detected during ${scanType} scan`,
            },
          });
          outcome.autoResolvedCount++;
        }
      } catch (err) {
        this.logger.warn(
          `Scoped auto-resolution failed for ${scanType}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return outcome;
  }
}
