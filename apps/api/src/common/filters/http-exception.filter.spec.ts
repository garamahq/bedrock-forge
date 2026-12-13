import { ArgumentsHost, BadRequestException, HttpStatus } from "@nestjs/common";
import { HttpExceptionFilter } from "./http-exception.filter";

function makeMockHost() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response = { status };
  const request = { method: "POST", path: "/api/sync/updates/compare" };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe("HttpExceptionFilter", () => {
  it("preserves legacy error envelope for plain string exceptions", () => {
    const filter = new HttpExceptionFilter();
    const { host, status, json } = makeMockHost();

    filter.catch(new BadRequestException("Missing parameters"), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = json.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.statusCode).toBe(400);
    expect(payload.path).toBe("/api/sync/updates/compare");
    expect(payload.message).toBe("Missing parameters");
    expect(payload.code).toBeUndefined();
    expect(payload.details).toBeUndefined();
  });

  it("forwards structured code and details while redacting URL credentials", () => {
    const filter = new HttpExceptionFilter();
    const { host, status, json } = makeMockHost();

    filter.catch(
      new BadRequestException({
        message:
          "Failed fetching https://oauth2:ghp_secret12345@github.com/org/repo.git",
        code: "COMPOSER_INVALID_JSON",
        details: {
          environment: "target",
          file: "composer.json",
          hintUrl: "https://user:supersecret@gitlab.example.com/team/pkg.git",
        },
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = json.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.code).toBe("COMPOSER_INVALID_JSON");
    expect(payload.message).toBe(
      "Failed fetching https://***@github.com/org/repo.git",
    );
    expect(payload.details).toEqual({
      environment: "target",
      file: "composer.json",
      hintUrl: "https://***@gitlab.example.com/team/pkg.git",
    });
  });
});
