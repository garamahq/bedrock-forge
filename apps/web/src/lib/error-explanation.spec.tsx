import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ApiError } from "./api-error";
import { InlineErrorAlert, parseErrorExplanation } from "./error-explanation";

describe("parseErrorExplanation", () => {
  it("explains COMPOSER_INVALID_JSON with environment, file, and JSON error", () => {
    const err = new ApiError({
      message: "production composer.json contains invalid JSON (Syntax error).",
      status: 400,
      statusText: "Bad Request",
      code: "COMPOSER_INVALID_JSON",
      details: {
        environment: "production",
        file: "composer.json",
        jsonError: "Syntax error",
      },
    });

    const parsed = parseErrorExplanation(err, "Version comparison failed");
    expect(parsed.code).toBe("COMPOSER_INVALID_JSON");
    expect(parsed.why).toMatch(/composer\.json/i);
    expect(parsed.why).toMatch(/production/i);
    expect(parsed.suggestion).toMatch(/JSON syntax/i);
    expect(parsed.technicalDetail).toContain("Syntax error");
  });

  it("explains COMPOSER_VALIDATE_FAILED with validation errors in technicalDetail", () => {
    const err = new ApiError({
      message: 'staging composer.json failed validation: "require" must be an object',
      status: 400,
      statusText: "Bad Request",
      code: "COMPOSER_VALIDATE_FAILED",
      details: {
        environment: "staging",
        file: "composer.json",
        errors: ['"require" must be an object mapping packages to version constraints.'],
      },
    });

    const parsed = parseErrorExplanation(err);
    expect(parsed.code).toBe("COMPOSER_VALIDATE_FAILED");
    expect(parsed.why).toMatch(/composer validate|schema/i);
    expect(parsed.technicalDetail).toContain('"require" must be an object');
  });

  it("identifies Composer dependency resolution and VCS auth failures", () => {
    const depErr = new Error(
      "Selective Composer update failed: Your requirements could not be resolved to an installable set of packages.",
    );
    const parsedDep = parseErrorExplanation(depErr);
    expect(parsedDep.why).toMatch(/dependency|constraint|composer/i);
    expect(parsedDep.suggestion).toMatch(/composer\.json|constraints|Full Composer Lock/i);

    const authErr = new Error(
      "Composer failed: Could not authenticate against github.com (401)",
    );
    const parsedAuth = parseErrorExplanation(authErr);
    expect(parsedAuth.why).toMatch(/private|repository|authentication/i);
    expect(parsedAuth.suggestion).toMatch(/auth\.json|deploy key|SSH/i);
  });

  it("marks automatic rollback messages and reassures target restoration", () => {
    const parsed = parseErrorExplanation(
      "Target site health check failed after updates (Loopback HTTP 500) — automatically rolled back Target to pre-update Composer snapshot.",
      "Updates sync failed",
    );

    expect(parsed.rolledBack).toBe(true);
    expect(parsed.why).toMatch(/health check|500|restored|rolled back/i);
    expect(parsed.suggestion).toMatch(/execution log|staging/i);
  });

  it("renders InlineErrorAlert with code badge, rolledBack badge, and expandable technical details", async () => {
    const user = userEvent.setup();
    const err = new ApiError({
      message: "staging composer.json contains invalid JSON (Syntax error).",
      status: 400,
      statusText: "Bad Request",
      code: "COMPOSER_INVALID_JSON",
      details: {
        environment: "staging",
        file: "composer.json",
        jsonError: "Syntax error",
      },
    });

    render(<InlineErrorAlert error={err} title="Version comparison failed" />);

    expect(screen.getByText("Version comparison failed")).toBeInTheDocument();
    expect(screen.getByText("COMPOSER_INVALID_JSON")).toBeInTheDocument();
    expect(screen.queryByText(/JSON Error: Syntax error/)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /technical details/i }),
    );
    expect(screen.getByText(/JSON Error: Syntax error/)).toBeInTheDocument();
  });

  it("explains wrapped Composer DNS / curl error 6 and identifies the unreachable host", () => {
    const wrappedErr = new Error(
      "Composer failed: curl error 6 while downloading https://packeton.lamah.ly/packages.json: Cou\nld not resolve host: packeton.lamah.ly",
    );

    const parsed = parseErrorExplanation(wrappedErr);
    expect(parsed.why).toContain("packeton.lamah.ly");
    expect(parsed.why).toMatch(/DNS|unreachable|offline/i);
    expect(parsed.suggestion).toMatch(/composer\.json|GitHub|Satis/i);
  });

  it("explains missing PHP curl or zip extensions for Composer CLI", () => {
    const extErr = new Error(
      "Composer update failed: You do not have the PHP curl extension enabled",
    );

    const parsed = parseErrorExplanation(extErr);
    expect(parsed.why).toMatch(/curl or zip extension/i);
    expect(parsed.suggestion).toMatch(/lsphp|php-curl/i);
  });

  it("renders high-contrast warning token classes on rolledBack badge instead of dark-on-dark warning-foreground", () => {
    const err = new Error(
      "Target site health check failed after updates (Loopback HTTP 500) — automatically rolled back Target to pre-update Composer snapshot.",
    );

    render(<InlineErrorAlert error={err} title="Updates sync failed" />);
    const badge = screen.getByText("Rolled back");
    expect(badge.className).toContain("text-warning");
    expect(badge.className).not.toContain("text-warning-foreground");
  });
});
