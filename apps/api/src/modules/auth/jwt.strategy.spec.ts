import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtStrategy } from "./jwt.strategy";
import type { AuthRepository } from "./auth.repository";

describe("JwtStrategy (#154)", () => {
  it("rejects active JWTs for locked accounts with UnauthorizedException", async () => {
    const authRepo = {
      findUserById: jest.fn().mockResolvedValue({
        id: BigInt(1),
        email: "locked@forge.local",
        locked_until: new Date(Date.now() + 15 * 60_000),
        user_roles: [{ role: { name: "admin" } }],
      }),
    };
    const config = {
      get: jest.fn().mockReturnValue("test-jwt-secret"),
    };

    const strategy = new JwtStrategy(
      config as unknown as ConfigService,
      authRepo as unknown as AuthRepository,
    );

    await expect(
      strategy.validate({ sub: 1, email: "locked@forge.local", roles: ["admin"] }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("allows active JWTs when locked_until is null or expired", async () => {
    const authRepo = {
      findUserById: jest.fn().mockResolvedValue({
        id: BigInt(1),
        email: "active@forge.local",
        locked_until: new Date(Date.now() - 60_000),
        user_roles: [{ role: { name: "manager" } }],
      }),
    };
    const config = {
      get: jest.fn().mockReturnValue("test-jwt-secret"),
    };

    const strategy = new JwtStrategy(
      config as unknown as ConfigService,
      authRepo as unknown as AuthRepository,
    );

    await expect(
      strategy.validate({ sub: 1, email: "active@forge.local", roles: ["manager"] }),
    ).resolves.toEqual({
      id: 1,
      email: "active@forge.local",
      roles: ["manager"],
    });
  });
});
