import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PreflightReport,
  UpdatesCompareResponse,
} from "@bedrock-forge/shared";
import { ApiError } from "@/lib/api-error";
import { UpdatesSyncPanel } from "./UpdatesSyncPanel";
import { JobProgressPanel } from "./JobProgressPanel";
import { PreflightReportCard } from "./PreflightReportCard";
import type { Environment } from "../types";
import { renderWithProviders } from "@/test/render-with-providers";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => undefined;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => undefined;
  }
});

const envs: Environment[] = [
  {
    id: 1,
    type: "staging",
    url: "https://staging.example.com",
    google_drive_folder_id: "g-src",
    server: { name: "staging-vps" },
  },
  {
    id: 2,
    type: "production",
    url: "https://example.com",
    google_drive_folder_id: "g-tgt",
    server: { name: "prod-vps" },
  },
];

const compareResponse: UpdatesCompareResponse = {
  sourceEnvironmentId: 1,
  targetEnvironmentId: 2,
  sourceIsBedrock: true,
  targetIsBedrock: true,
  composerLockInSync: false,
  comparedAt: "2026-12-06T12:00:00.000Z",
  durationMs: 420,
  core: {
    kind: "core",
    slug: "wordpress-core",
    name: "WordPress Core",
    packageName: "roots/wordpress",
    management: "composer",
    sourceVersion: "6.7.2",
    targetVersion: "6.7.1",
    sourceConstraint: "^6.7",
    targetConstraint: "^6.7",
    sourceLockedVersion: "6.7.2",
    targetLockedVersion: "6.7.1",
    status: "source_newer",
    selectable: true,
  },
  plugins: [
    {
      kind: "plugin",
      slug: "woocommerce",
      name: "WooCommerce",
      packageName: "wpackagist-plugin/woocommerce",
      management: "composer",
      sourceVersion: "9.4.2",
      targetVersion: "9.3.0",
      sourceConstraint: "^9.4",
      targetConstraint: "^9.3",
      sourceLockedVersion: "9.4.2",
      targetLockedVersion: "9.3.0",
      status: "source_newer",
      selectable: true,
    },
    {
      kind: "plugin",
      slug: "akismet",
      name: "Akismet Anti-spam",
      packageName: "wpackagist-plugin/akismet",
      management: "composer",
      sourceVersion: "5.3.5",
      targetVersion: "5.3.5",
      sourceConstraint: "^5.3",
      targetConstraint: "^5.3",
      sourceLockedVersion: "5.3.5",
      targetLockedVersion: "5.3.5",
      status: "match",
      selectable: true,
    },
  ],
  themes: [
    {
      kind: "theme",
      slug: "lamah-theme",
      name: "Lamah Theme",
      packageName: null,
      management: "custom",
      sourceVersion: "2.1.0",
      targetVersion: "2.0.0",
      sourceConstraint: null,
      targetConstraint: null,
      sourceLockedVersion: null,
      targetLockedVersion: null,
      status: "source_newer",
      selectable: true,
    },
  ],
  warnings: [],
};

async function selectSourceAndTarget() {
  const triggers = screen.getAllByRole("combobox");
  await userEvent.click(triggers[0]);
  await userEvent.click(
    await screen.findByRole("option", { name: /staging.*staging-vps/i }),
  );
  await userEvent.click(triggers[1]);
  await userEvent.click(
    await screen.findByRole("option", { name: /production.*prod-vps/i }),
  );
}

describe("UpdatesSyncPanel", () => {
  beforeEach(() => {
    apiMocks.post.mockReset();
  });

  it("compares versions, allows selective filtering & toggling, and submits selected updates", async () => {
    apiMocks.post
      .mockResolvedValueOnce(compareResponse)
      .mockResolvedValueOnce({ jobId: "upd-job-1", jobExecutionId: 44 });

    renderWithProviders(<UpdatesSyncPanel projectId={5} environments={envs} />);

    await selectSourceAndTarget();
    await userEvent.click(
      screen.getByRole("button", { name: /Compare Versions/i }),
    );

    expect(apiMocks.post).toHaveBeenCalledWith("/sync/updates/compare", {
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
    });

    expect(await screen.findByText("WordPress Core")).toBeVisible();
    expect(screen.getByText("WooCommerce")).toBeVisible();
    expect(screen.getByText("Lamah Theme")).toBeVisible();

    // Clear selection and select All Plugins only
    await userEvent.click(screen.getByRole("button", { name: /^Clear$/i }));
    await userEvent.click(
      screen.getByRole("button", { name: /All Plugins/i }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: /Promote Selected Updates/i }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/2 plugin\(s\)/i);

    await userEvent.click(
      screen.getByRole("button", { name: /Yes, promote updates/i }),
    );

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith("/sync/updates/push", {
        sourceEnvironmentId: 1,
        targetEnvironmentId: 2,
        mode: "selective",
        includeCore: false,
        pluginSlugs: ["woocommerce", "akismet"],
        themeSlugs: [],
        skipSafetyBackup: false,
      });
    });
  });

  it("supports Full Composer Lock mode and promotes exact composer.lock parity", async () => {
    apiMocks.post
      .mockResolvedValueOnce(compareResponse)
      .mockResolvedValueOnce({ jobId: "upd-job-2", jobExecutionId: 45 });

    renderWithProviders(<UpdatesSyncPanel projectId={5} environments={envs} />);

    await selectSourceAndTarget();
    await userEvent.click(
      screen.getByRole("button", { name: /Compare Versions/i }),
    );
    await screen.findByText("WordPress Core");

    await userEvent.click(
      screen.getByRole("button", { name: /Full Composer Lock/i }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: /Promote Composer Lockfile/i }),
    );

    await screen.findByRole("dialog");
    await userEvent.click(
      screen.getByRole("button", { name: /Yes, promote updates/i }),
    );

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/sync/updates/push",
        expect.objectContaining({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          mode: "lockfile",
        }),
      );
    });
  });

  it("renders inline structured error alert when Compare Versions fails with COMPOSER_INVALID_JSON", async () => {
    apiMocks.post.mockRejectedValueOnce(
      new ApiError({
        message: "production composer.json contains invalid JSON (Syntax error).",
        status: 400,
        statusText: "Bad Request",
        code: "COMPOSER_INVALID_JSON",
        details: {
          environment: "production",
          file: "composer.json",
          jsonError: "Syntax error",
        },
      }),
    );

    renderWithProviders(<UpdatesSyncPanel projectId={5} environments={envs} />);

    await selectSourceAndTarget();
    await userEvent.click(
      screen.getByRole("button", { name: /Compare Versions/i }),
    );

    expect(
      await screen.findByText("Version comparison failed"),
    ).toBeInTheDocument();
    expect(screen.getByText("COMPOSER_INVALID_JSON")).toBeInTheDocument();
    expect(
      screen.getByText(/production environment's composer\.json/i),
    ).toBeInTheDocument();
  });

  it("renders enhanced InlineErrorAlert with Rolled back badge in JobProgressPanel on failure", () => {
    render(
      <JobProgressPanel
        progress={null}
        jobDone={{
          jobId: "upd-job-fail",
          status: "failed",
          message:
            "Target site health check failed after updates (Loopback HTTP 500) — automatically rolled back Target to pre-update Composer snapshot.",
        }}
        jobExecutionId={88}
        isBusy={false}
      />,
    );

    expect(screen.getByText("Rolled back")).toBeInTheDocument();
    expect(
      screen.getByText(/automatically restored the target environment/i),
    ).toBeInTheDocument();
  });

  it("highlights Warning rows explicitly in PreflightReportCard and supports Check Readiness in UpdatesSyncPanel", async () => {
    const preflightReport: PreflightReport = {
      operation: "sync:updates" as never,
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      overall: "warn",
      checkedAt: "2026-12-07T10:00:00.000Z",
      durationMs: 320,
      checks: [
        {
          id: "concurrency",
          title: "Environment availability",
          status: "pass",
          summary: "No conflicting jobs running on production.",
        },
        {
          id: "compatibility",
          title: "PHP & WordPress compatibility",
          status: "warn",
          summary: "PHP version differs: source 8.3.6 vs target 8.1.2.",
        },
      ],
    };

    render(<PreflightReportCard report={preflightReport} />);
    expect(screen.getByText("Warning")).toBeInTheDocument();
    expect(screen.getByText(/1 warning:/i)).toBeInTheDocument();

    apiMocks.post.mockResolvedValueOnce(preflightReport);
    renderWithProviders(<UpdatesSyncPanel projectId={5} environments={envs} />);
    await selectSourceAndTarget();
    await userEvent.click(
      screen.getByRole("button", { name: /Check Readiness/i }),
    );
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/sync/preflight",
        expect.objectContaining({
          operation: "sync:updates",
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
        }),
      );
    });
  });
});
