import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CreateServerDto, UpdateServerDto } from "./server.dto";

const VALID_OPENSSH_KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU=\n-----END OPENSSH PRIVATE KEY-----\n";

describe("CreateServerDto / UpdateServerDto PEM validation (#141)", () => {
  it("accepts a valid PEM/OpenSSH private key on create and update", async () => {
    const createDto = plainToInstance(CreateServerDto, {
      name: "Staging",
      ip_address: "192.0.2.1",
      ssh_user: "root",
      ssh_private_key: VALID_OPENSSH_KEY,
    });
    expect(await validate(createDto)).toHaveLength(0);

    const updateDto = plainToInstance(UpdateServerDto, {
      ssh_private_key: VALID_OPENSSH_KEY,
    });
    expect(await validate(updateDto)).toHaveLength(0);
  });

  it("allows empty string on UpdateServerDto to explicitly clear a stored per-server key", async () => {
    const updateDto = plainToInstance(UpdateServerDto, {
      ssh_private_key: "",
    });
    expect(await validate(updateDto)).toHaveLength(0);
  });

  it.each([
    "REPLACE_ME",
    "   ",
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest user@host",
    "-----BEGIN PUBLIC KEY-----\nMIIBIjAN\n-----END PUBLIC KEY-----",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END EC PRIVATE KEY-----",
  ])("rejects non-PEM private key payload %p", async (invalidKey) => {
    const createDto = plainToInstance(CreateServerDto, {
      name: "Staging",
      ip_address: "192.0.2.1",
      ssh_user: "root",
      ssh_private_key: invalidKey,
    });
    const errors = await validate(createDto);
    expect(errors.some((e) => e.property === "ssh_private_key")).toBe(true);

    const updateDto = plainToInstance(UpdateServerDto, {
      ssh_private_key: invalidKey,
    });
    const updateErrors = await validate(updateDto);
    expect(updateErrors.some((e) => e.property === "ssh_private_key")).toBe(
      true,
    );
  });
});
