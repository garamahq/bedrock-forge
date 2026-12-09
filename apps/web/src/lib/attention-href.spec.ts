import { describe, expect, it } from "vitest";
import { attentionHref } from "./attention-href";

describe("attentionHref", () => {
  it("routes domain expiry items with domainName to filtered domains page", () => {
    expect(
      attentionHref({
        type: "domain_expiring",
        actionPayload: { domainName: "example.com" },
      }),
    ).toBe("/domains?search=example.com");

    expect(
      attentionHref({
        type: "domain_warning",
        actionPayload: { domainName: "sub.example.com" },
      }),
    ).toBe("/domains?search=sub.example.com");
  });

  it("routes monitor_down to monitor detail when monitorId is present and /monitors otherwise", () => {
    expect(
      attentionHref({
        type: "monitor_down",
        projectId: 12,
        environmentId: 34,
        actionPayload: { environmentId: 34, monitorId: 88 },
      }),
    ).toBe("/monitors/88");

    expect(
      attentionHref({
        type: "monitor_down",
        projectId: 12,
        environmentId: 34,
        actionPayload: { environmentId: 34 },
      }),
    ).toBe("/monitors");
  });

  it("routes no_monitor to /monitors instead of project backups", () => {
    expect(
      attentionHref({
        type: "no_monitor",
        projectId: 12,
        environmentId: 34,
        actionPayload: { environmentId: 34 },
      }),
    ).toBe("/monitors");
  });

  it("routes environment-scoped project issues to the matching ProjectDetail tab", () => {
    expect(
      attentionHref({
        type: "plugin_scan_stale",
        projectId: 5,
        environmentId: 9,
      }),
    ).toBe("/projects/5?tab=plugins&env=9");

    expect(
      attentionHref({
        type: "no_security_schedule",
        projectId: 5,
        environmentId: 9,
      }),
    ).toBe("/projects/5?tab=security&env=9");

    expect(
      attentionHref({
        type: "sync_failed",
        projectId: 5,
        environmentId: 9,
      }),
    ).toBe("/projects/5?tab=sync&env=9");

    for (const type of [
      "backup_failed",
      "backup_overdue",
      "no_backup_schedule",
    ]) {
      expect(
        attentionHref({
          type,
          projectId: 5,
          environmentId: 9,
        }),
      ).toBe("/projects/5?tab=backups&env=9");
    }
  });

  it("falls back to project page when environmentId is missing, then configured fallback", () => {
    expect(
      attentionHref({
        type: "backup_overdue",
        projectId: 42,
      }),
    ).toBe("/projects/42");

    expect(attentionHref({ type: "unknown_issue" })).toBe("/problems");
    expect(attentionHref({ type: "unknown_issue" }, "/dashboard")).toBe(
      "/dashboard",
    );
  });
});
