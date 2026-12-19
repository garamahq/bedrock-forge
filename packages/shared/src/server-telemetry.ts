import { z } from "zod";

export const ServerTelemetryPollPayloadSchema = z.object({
  serverId: z.number().int().positive().optional(),
  includeSlowChecks: z.boolean().optional(),
});
export type ServerTelemetryPollPayload = z.infer<
  typeof ServerTelemetryPollPayloadSchema
>;

export type ServerRaidStatus = "healthy" | "degraded" | "none";
export type ServerSmartStatus = "passed" | "failed" | "unavailable";

export interface TopServerProcess {
  pid: string;
  user: string;
  cpu: string;
  mem: string;
  command: string;
}

export interface ServerTelemetryAlert {
  type: "cpu" | "memory" | "disk" | "raid" | "services" | "updates" | "offline";
  level: "warning" | "critical";
  message: string;
}

export interface ParsedServerTelemetry {
  cpu_cores: number | null;
  cpu_usage: number | null;
  memory_used_mb: number | null;
  memory_total_mb: number | null;
  swap_used_mb: number | null;
  swap_total_mb: number | null;
  disk_used_gb: number | null;
  disk_total_gb: number | null;
  uptime_seconds: number | null;
  last_reboot_at: Date | null;
  load_average: [number, number, number] | null;
  os_name: string | null;
  kernel_version: string | null;
  cyberpanel_version: string | null;
  ols_version: string | null;
  reboot_required: boolean;
  pending_updates: number | null;
  pending_security_updates: number | null;
  raid_status: ServerRaidStatus;
  raid_detail: string | null;
  smart_status: ServerSmartStatus | null;
  failed_services_count: number;
  failed_services: string[];
  top_processes: TopServerProcess[];
  alerts: ServerTelemetryAlert[];
}

/**
 * Normalize raw `/usr/local/CyberCP/version.txt` output (e.g. `2.3\n8`, JSON,
 * or quoted strings) into a clean semantic string like `3.0.22` or `2.3.8`.
 */
export function normalizeCyberPanelVersionString(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    cleaned.startsWith("{")
  ) {
    try {
      const parsed: unknown = JSON.parse(cleaned);
      if (typeof parsed === "string") {
        cleaned = parsed.trim();
      } else if (
        typeof parsed === "object" &&
        parsed !== null &&
        "version" in parsed &&
        typeof (parsed as { version: unknown }).version === "string"
      ) {
        cleaned = (parsed as { version: string }).version.trim();
      }
    } catch {
      // keep raw text fallback
    }
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  if (lines.length >= 2 && /^\d+\.\d+$/.test(lines[0]) && /^\d+$/.test(lines[1])) {
    return `${lines[0]}.${lines[1]}`;
  }
  const verMatch = lines[0].match(/v?(\d+\.\d+(?:\.\d+)?)/i);
  return verMatch ? verMatch[1] : lines[0].slice(0, 32);
}

/**
 * Build a single fast, non-login SSH telemetry command immune to interactive
 * MOTD / `/etc/profile.d/cyberpanel.sh` banners via explicit section delimiters.
 */
export function buildServerTelemetryProbeCommand(opts: {
  includeSlowChecks?: boolean;
  includeTopProcesses?: boolean;
} = {}): string {
  const includeSlow = opts.includeSlowChecks ?? false;
  const includeProcs = opts.includeTopProcesses ?? true;

  const parts: string[] = [
    "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "export LC_ALL=C",
    "printf '===%s===\\n' CPU",
    "(top -bn1 2>/dev/null | grep -E '^%?Cpu\\(s\\)|^CPU:' | head -n1 || grep '^cpu ' /proc/stat 2>/dev/null | head -n1 || true)",
    "printf '===%s===\\n' CORES",
    "(nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo 2>/dev/null || echo '')",
    "printf '===%s===\\n' MEM",
    "(free -m 2>/dev/null || cat /proc/meminfo 2>/dev/null | head -n 20 || true)",
    "printf '===%s===\\n' DISK",
    "(df -m / 2>/dev/null | awk 'NR==2{print $2,$3,$4,$5}' || true)",
    "printf '===%s===\\n' UPTIME",
    "(cat /proc/uptime 2>/dev/null || true)",
    "printf '===%s===\\n' LOAD",
    "(cat /proc/loadavg 2>/dev/null || true)",
    "printf '===%s===\\n' OS",
    "(grep '^PRETTY_NAME=' /etc/os-release 2>/dev/null | head -n1 || uname -sr 2>/dev/null || true)",
    "printf '===%s===\\n' KERNEL",
    "(uname -r 2>/dev/null || true)",
    "printf '===%s===\\n' REBOOT_REQ",
    "(test -f /var/run/reboot-required && echo 'yes' || echo 'no')",
    "printf '===%s===\\n' PANEL",
    "(cat /usr/local/CyberCP/version.txt 2>/dev/null || true)",
    "printf '===%s===\\n' OLS",
    "(cat /usr/local/lsws/VERSION 2>/dev/null | head -n1 || true)",
    "printf '===%s===\\n' RAID",
    "(cat /proc/mdstat 2>/dev/null || true)",
    "printf '===%s===\\n' FAILED_UNITS",
    "(systemctl --failed --no-legend --no-pager --plain 2>/dev/null | awk '{print $1}' | head -n 15 || true)",
  ];

  if (includeSlow) {
    parts.push(
      "printf '===%s===\\n' UPDATES",
      "if [ -f /var/lib/update-notifier/updates-available ]; then " +
        "cat /var/lib/update-notifier/updates-available 2>/dev/null; " +
      "elif command -v apt-get >/dev/null 2>&1; then " +
        "SIM=$(timeout 12 apt-get -s -o Debug::NoLocking=true upgrade 2>/dev/null || true); " +
        "TOT=$(printf '%s\\n' \"$SIM\" | grep -c '^Inst ' || true); " +
        "SEC=$(printf '%s\\n' \"$SIM\" | grep '^Inst ' | grep -ci 'security' || true); " +
        "printf 'APT_COUNTS:%s:%s\\n' \"$TOT\" \"$SEC\"; " +
      "fi",
      "printf '===%s===\\n' SMART",
      "if command -v smartctl >/dev/null 2>&1; then " +
        "READABLE_SMART=0; FAILED_SMART=0; " +
        "for d in /dev/nvme[0-9]n1 /dev/sd[a-z]; do " +
          "[ -b \"$d\" ] || continue; " +
          "OUT=$(timeout 5 smartctl -H \"$d\" 2>&1 || true); " +
          "if printf '%s' \"$OUT\" | grep -qiE 'Permission denied|Operation not permitted'; then " +
            "OUT=$(timeout 5 sudo -n smartctl -H \"$d\" 2>&1 || true); " +
          "fi; " +
          "if printf '%s' \"$OUT\" | grep -qiE 'self-assessment test result:[[:space:]]*FAILED|SMART Health Status:[[:space:]]*(FAILED|CRITICAL|WARNING|BAD|FAULT)|Critical Warning:[[:space:]]*0x0*[1-9a-fA-F]'; then " +
            "READABLE_SMART=1; FAILED_SMART=1; " +
          "elif printf '%s' \"$OUT\" | grep -qiE 'self-assessment test result:[[:space:]]*PASSED|SMART Health Status:[[:space:]]*OK|Critical Warning:[[:space:]]*0x0+([[:space:]]|$)'; then " +
            "READABLE_SMART=1; " +
          "fi; " +
        "done; " +
        "if [ \"$FAILED_SMART\" = \"1\" ]; then echo 'failed'; elif [ \"$READABLE_SMART\" = \"1\" ]; then echo 'passed'; else echo 'unavailable'; fi; " +
      "else echo 'unavailable'; fi",
    );
  }

  if (includeProcs) {
    parts.push(
      "printf '===%s===\\n' PROCS",
      "(ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu 2>/dev/null | head -n 6 || true)",
    );
  }

  parts.push("printf '===%s===\\n' END");
  return parts.join("; ");
}

function extractMarkerSection(raw: string, tag: string): string {
  const startRe = new RegExp(`(?:^|\\r?\\n)===${tag}===[ \\t]*(?:\\r?\\n|$)`);
  const m = startRe.exec(raw);
  if (!m) return "";
  const after = raw.slice(m.index + m[0].length);
  const nextMatch = after.match(/(?:^|\r?\n)===[A-Z_]+===[ \t]*(?:\r?\n|$)/);
  const body =
    nextMatch && nextMatch.index !== undefined
      ? after.slice(0, nextMatch.index)
      : after;
  return body.trim();
}

export function parseRaidMdstat(mdstat: string): {
  status: ServerRaidStatus;
  detail: string | null;
} {
  if (!mdstat || !mdstat.trim()) {
    return { status: "none", detail: null };
  }
  const lines = mdstat.split(/\r?\n/).map((l) => l.trim());
  const arrayEntries: string[] = [];
  let degraded = false;

  for (let i = 0; i < lines.length; i++) {
    const headerMatch = lines[i].match(/^(md\d+)\s*:\s*(active\s+\S+.*)$/i);
    if (!headerMatch) continue;
    const mdName = headerMatch[1];
    const headerRest = headerMatch[2];
    const statusLine = lines[i + 1] ?? "";
    const bracketMatch = statusLine.match(/\[(\d+\/\d+)\]\s*\[([U_]+)\]/);

    if (/\(F\)/.test(headerRest)) {
      degraded = true;
    }
    if (bracketMatch) {
      const counts = bracketMatch[1];
      const map = bracketMatch[2];
      if (map.includes("_")) {
        degraded = true;
      }
      arrayEntries.push(`${mdName} [${counts}] [${map}]`);
    } else {
      arrayEntries.push(`${mdName}: ${headerRest.split(/\s+/).slice(0, 2).join(" ")}`);
    }
  }

  if (arrayEntries.length === 0) {
    return { status: "none", detail: null };
  }
  return {
    status: degraded ? "degraded" : "healthy",
    detail: arrayEntries.join(", "),
  };
}

export function parsePendingUpdatesSection(raw: string): {
  pendingUpdates: number | null;
  pendingSecurityUpdates: number | null;
} {
  if (!raw) {
    return { pendingUpdates: null, pendingSecurityUpdates: null };
  }

  const aptCountsMatch = raw.match(/APT_COUNTS:(\d+):(\d+)/);
  if (aptCountsMatch) {
    return {
      pendingUpdates: parseInt(aptCountsMatch[1], 10),
      pendingSecurityUpdates: parseInt(aptCountsMatch[2], 10),
    };
  }

  // Ubuntu /var/lib/update-notifier/updates-available format:
  // "14 updates can be applied immediately.\n5 of these updates are standard security updates."
  const totalMatch = raw.match(/(\d+)\s+(?:updates?|packages?)\s+can\s+be\s+(?:applied|updated)/i);
  const secMatch = raw.match(/(\d+)\s+.*security\s+updates?/i);
  if (totalMatch || secMatch) {
    const sec = secMatch ? parseInt(secMatch[1], 10) : 0;
    const tot = totalMatch ? parseInt(totalMatch[1], 10) : sec;
    return {
      pendingUpdates: tot,
      pendingSecurityUpdates: sec,
    };
  }

  return { pendingUpdates: null, pendingSecurityUpdates: null };
}

export function parseServerTelemetryOutput(
  raw: string,
  nowMs: number = Date.now(),
): ParsedServerTelemetry {
  const cpuSection = extractMarkerSection(raw, "CPU");
  const coresSection = extractMarkerSection(raw, "CORES");
  const memSection = extractMarkerSection(raw, "MEM");
  const diskSection = extractMarkerSection(raw, "DISK");
  const uptimeSection = extractMarkerSection(raw, "UPTIME");
  const loadSection = extractMarkerSection(raw, "LOAD");
  const osSection = extractMarkerSection(raw, "OS");
  const kernelSection = extractMarkerSection(raw, "KERNEL");
  const rebootReqSection = extractMarkerSection(raw, "REBOOT_REQ");
  const panelSection = extractMarkerSection(raw, "PANEL");
  const olsSection = extractMarkerSection(raw, "OLS");
  const raidSection = extractMarkerSection(raw, "RAID");
  const failedUnitsSection = extractMarkerSection(raw, "FAILED_UNITS");
  const updatesSection = extractMarkerSection(raw, "UPDATES");
  const smartSection = extractMarkerSection(raw, "SMART");
  const procsSection = extractMarkerSection(raw, "PROCS");

  // 1. CPU & Cores
  let cpuUsage: number | null = null;
  const cpuMatch =
    cpuSection.match(/([\d.]+)%?\s*id(?:le)?\b/i) ||
    cpuSection.match(/,\s*([\d.]+)\s*id/i);
  if (cpuMatch) {
    const idle = parseFloat(cpuMatch[1]);
    if (!Number.isNaN(idle)) {
      cpuUsage = Math.max(0, Math.min(100, Math.round((100 - idle) * 10) / 10));
    }
  } else {
    const altCpuMatch = cpuSection.match(/([\d.]+)\s*us[,\s]+([\d.]+)\s*sy/i);
    if (altCpuMatch) {
      const us = parseFloat(altCpuMatch[1]);
      const sy = parseFloat(altCpuMatch[2]);
      if (!Number.isNaN(us) && !Number.isNaN(sy)) {
        cpuUsage = Math.max(0, Math.min(100, Math.round((us + sy) * 10) / 10));
      }
    }
  }

  const parsedCores = parseInt(coresSection, 10);
  const cpuCores =
    !Number.isNaN(parsedCores) && parsedCores > 0 ? parsedCores : null;

  // 2. Memory & Swap
  let memUsedMb: number | null = null;
  let memTotalMb: number | null = null;
  let swapUsedMb: number | null = null;
  let swapTotalMb: number | null = null;

  const memLineMatch = memSection.match(/Mem:\s+(\d+)\s+(\d+)/);
  if (memLineMatch) {
    memTotalMb = parseInt(memLineMatch[1], 10);
    memUsedMb = parseInt(memLineMatch[2], 10);
  } else {
    const totalKb = memSection.match(/MemTotal:\s+(\d+)/);
    const freeKb =
      memSection.match(/MemAvailable:\s+(\d+)/) ||
      memSection.match(/MemFree:\s+(\d+)/);
    if (totalKb && freeKb) {
      memTotalMb = Math.round(parseInt(totalKb[1], 10) / 1024);
      const availMb = Math.round(parseInt(freeKb[1], 10) / 1024);
      memUsedMb = Math.max(0, memTotalMb - availMb);
    }
  }

  const swapLineMatch = memSection.match(/Swap:\s+(\d+)\s+(\d+)/);
  if (swapLineMatch) {
    swapTotalMb = parseInt(swapLineMatch[1], 10);
    swapUsedMb = parseInt(swapLineMatch[2], 10);
  } else {
    const swapTotKb = memSection.match(/SwapTotal:\s+(\d+)/);
    const swapFreeKb = memSection.match(/SwapFree:\s+(\d+)/);
    if (swapTotKb && swapFreeKb) {
      swapTotalMb = Math.round(parseInt(swapTotKb[1], 10) / 1024);
      const freeMb = Math.round(parseInt(swapFreeKb[1], 10) / 1024);
      swapUsedMb = Math.max(0, swapTotalMb - freeMb);
    }
  }

  // 3. Disk
  let diskUsedGb: number | null = null;
  let diskTotalGb: number | null = null;
  const diskParts = diskSection.split(/\s+/);
  if (diskParts.length >= 2) {
    const totalM = parseFloat(diskParts[0]);
    const usedM = parseFloat(diskParts[1]);
    if (!Number.isNaN(totalM) && !Number.isNaN(usedM)) {
      diskTotalGb = Math.round((totalM / 1024) * 10) / 10;
      diskUsedGb = Math.round((usedM / 1024) * 10) / 10;
    }
  }

  // 4. Uptime & Last Reboot
  let uptimeSeconds: number | null = null;
  let lastRebootAt: Date | null = null;
  const uptimeMatch = uptimeSection.match(/^([\d.]+)/);
  if (uptimeMatch) {
    const parsedUptime = Math.floor(parseFloat(uptimeMatch[1]));
    if (!Number.isNaN(parsedUptime) && parsedUptime >= 0) {
      uptimeSeconds = parsedUptime;
      lastRebootAt = new Date(nowMs - parsedUptime * 1000);
    }
  }

  // 5. Load Average
  let loadAvg: [number, number, number] | null = null;
  const loadParts = loadSection.split(/\s+/);
  if (loadParts.length >= 3) {
    const l1 = parseFloat(loadParts[0]);
    const l5 = parseFloat(loadParts[1]);
    const l15 = parseFloat(loadParts[2]);
    if (!Number.isNaN(l1) && !Number.isNaN(l5) && !Number.isNaN(l15)) {
      loadAvg = [l1, l5, l15];
    }
  }

  // 6. OS, Kernel, Panel, OLS, Reboot Required
  let osName: string | null = null;
  if (osSection) {
    const prettyMatch = osSection.match(/PRETTY_NAME="?([^"\r\n]+)"?/);
    osName = (prettyMatch ? prettyMatch[1] : osSection.split(/\r?\n/)[0]).trim() || null;
  }
  const kernelVersion = kernelSection.split(/\r?\n/)[0]?.trim() || null;
  const rebootRequired = rebootReqSection.toLowerCase().startsWith("yes");
  const cyberpanelVersion = normalizeCyberPanelVersionString(panelSection);
  const olsVersion = olsSection.split(/\r?\n/)[0]?.trim() || null;

  // 7. RAID, SMART, Failed Systemd Services, Pending Updates
  const raid = parseRaidMdstat(raidSection);
  const failedServices = failedUnitsSection
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith("●"));

  const { pendingUpdates, pendingSecurityUpdates } =
    parsePendingUpdatesSection(updatesSection);

  let smartStatus: ServerSmartStatus | null = null;
  if (smartSection === "passed" || smartSection === "failed" || smartSection === "unavailable") {
    smartStatus = smartSection;
  }

  // 8. Top Processes
  const topProcesses: TopServerProcess[] = [];
  if (procsSection) {
    const procLines = procsSection.split(/\r?\n/).slice(1);
    for (const line of procLines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 5) {
        topProcesses.push({
          pid: parts[0],
          user: parts[1],
          cpu: `${parts[2]}%`,
          mem: `${parts[3]}%`,
          command: parts.slice(4).join(" "),
        });
      }
    }
  }

  // 9. Derived Operational Alerts
  const alerts: ServerTelemetryAlert[] = [];
  if (raid.status === "degraded") {
    alerts.push({
      type: "raid",
      level: "critical",
      message: `RAID array is DEGRADED (${raid.detail ?? "missing member"}) — replace failed drive immediately.`,
    });
  }
  if (smartStatus === "failed") {
    alerts.push({
      type: "raid",
      level: "critical",
      message: "SMART disk health check reported FAILED on one or more drives.",
    });
  }
  if (cpuUsage !== null) {
    if (cpuUsage >= 90) {
      alerts.push({
        type: "cpu",
        level: "critical",
        message: `CPU usage is critically high at ${cpuUsage}%.`,
      });
    } else if (cpuUsage >= 75) {
      alerts.push({
        type: "cpu",
        level: "warning",
        message: `CPU usage is elevated at ${cpuUsage}%.`,
      });
    }
  }
  if (memUsedMb !== null && memTotalMb !== null && memTotalMb > 0) {
    const memPct = Math.round((memUsedMb / memTotalMb) * 100);
    if (memPct >= 90) {
      alerts.push({
        type: "memory",
        level: "critical",
        message: `Memory usage is critically high at ${memPct}% (${(memUsedMb / 1024).toFixed(1)} / ${(memTotalMb / 1024).toFixed(1)} GB).`,
      });
    } else if (memPct >= 80) {
      alerts.push({
        type: "memory",
        level: "warning",
        message: `Memory usage is high at ${memPct}%.`,
      });
    }
  }
  if (diskUsedGb !== null && diskTotalGb !== null && diskTotalGb > 0) {
    const diskPct = Math.round((diskUsedGb / diskTotalGb) * 100);
    if (diskPct >= 90) {
      alerts.push({
        type: "disk",
        level: "critical",
        message: `Root disk is ${diskPct}% full (${diskUsedGb} / ${diskTotalGb} GB).`,
      });
    } else if (diskPct >= 80) {
      alerts.push({
        type: "disk",
        level: "warning",
        message: `Root disk is ${diskPct}% full.`,
      });
    }
  }
  if (failedServices.length > 0) {
    alerts.push({
      type: "services",
      level: "warning",
      message: `${failedServices.length} failed systemd unit(s): ${failedServices.slice(0, 4).join(", ")}`,
    });
  }

  return {
    cpu_cores: cpuCores,
    cpu_usage: cpuUsage,
    memory_used_mb: memUsedMb,
    memory_total_mb: memTotalMb,
    swap_used_mb: swapUsedMb,
    swap_total_mb: swapTotalMb,
    disk_used_gb: diskUsedGb,
    disk_total_gb: diskTotalGb,
    uptime_seconds: uptimeSeconds,
    last_reboot_at: lastRebootAt,
    load_average: loadAvg,
    os_name: osName,
    kernel_version: kernelVersion,
    cyberpanel_version: cyberpanelVersion,
    ols_version: olsVersion,
    reboot_required: rebootRequired,
    pending_updates: pendingUpdates,
    pending_security_updates: pendingSecurityUpdates,
    raid_status: raid.status,
    raid_detail: raid.detail,
    smart_status: smartStatus,
    failed_services_count: failedServices.length,
    failed_services: failedServices,
    top_processes: topProcesses,
    alerts,
  };
}
