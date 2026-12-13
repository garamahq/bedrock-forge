import { Test } from "@nestjs/testing";
import { createHash } from "crypto";
import { RemoteOpsService } from "./remote-ops.service";
import { RemoteOpsRepository } from "./remote-ops.repository";
import { ServersService } from "../servers/servers.service";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
}));

const mockExecutor = {
  execute: jest.fn(),
  pullFile: jest.fn(),
  pushFile: jest.fn(),
};

const makeRepo = () => ({
  createAuditLog: jest.fn(),
  findTemplatesByEnvType: jest.fn(),
  findProjectById: jest.fn(),
  findEnvironmentById: jest.fn(),
  findNotes: jest.fn(),
  createNote: jest.fn(),
  updateNote: jest.fn(),
  deleteNote: jest.fn(),
  findAllTemplates: jest.fn(),
  createTemplate: jest.fn(),
  deleteTemplate: jest.fn(),
  findTemplatesForValidation: jest.fn(),
  findEnvironmentWithServerAndProject: jest.fn(),
  resourceExists: jest.fn(),
});

const makeServersService = () => ({
  getServerSshConfig: jest.fn().mockResolvedValue({}),
});

describe("RemoteOpsService", () => {
  let service: RemoteOpsService;
  let repo: ReturnType<typeof makeRepo>;
  let serversService: ReturnType<typeof makeServersService>;

  beforeEach(async () => {
    repo = makeRepo();
    serversService = makeServersService();
    (createRemoteExecutor as jest.Mock).mockReturnValue(mockExecutor);

    const module = await Test.createTestingModule({
      providers: [
        RemoteOpsService,
        { provide: RemoteOpsRepository, useValue: repo },
        { provide: ServersService, useValue: serversService },
      ],
    }).compile();

    service = module.get(RemoteOpsService);

    // Reset executor mocks
    mockExecutor.execute.mockReset();
    mockExecutor.pullFile.mockReset();
    mockExecutor.pushFile.mockReset();

    mockExecutor.execute.mockImplementation(async (cmd: string) => {
      if (cmd.includes("realpath")) {
        if (cmd.includes(".env")) {
          return { code: 0, stdout: "/var/www/.env", stderr: "" };
        }
        return { code: 0, stdout: "/var/www", stderr: "" };
      }
      if (cmd.includes("stat")) {
        return { code: 0, stdout: "100", stderr: "" };
      }
      if (cmd.includes("file -bi")) {
        return { code: 0, stdout: "text/plain", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });
  });

  describe("readEnvFile", () => {
    it("throws NotFoundException if environment does not exist", async () => {
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(null);
      await expect(service.readEnvFile(1)).rejects.toThrow(NotFoundException);
    });

    it("reads env file safely and reveals secrets if matching revealKey", async () => {
      const mockEnv = {
        id: BigInt(1),
        type: "production",
        root_path: "/var/www",
        server: { ip: "1.2.3.4", port: 22 },
        project: { name: "Test project" },
      };
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(mockEnv);
      repo.findTemplatesByEnvType.mockResolvedValue([]);
      mockExecutor.pullFile.mockResolvedValue(Buffer.from("API_KEY=super-secret-key\nAPP_NAME=Bedrock"));

      const res = await service.readEnvFile(1, "API_KEY");
      expect(res.variables).toContainEqual(
        expect.objectContaining({
          key: "API_KEY",
          value: "super-secret-key",
          is_secret: true,
        }),
      );
    });

    it("fully masks secret values by default", async () => {
      const mockEnv = {
        id: BigInt(1),
        type: "production",
        root_path: "/var/www",
        server: { ip: "1.2.3.4", port: 22 },
        project: { name: "Test project" },
      };
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(mockEnv);
      repo.findTemplatesByEnvType.mockResolvedValue([]);
      mockExecutor.pullFile.mockResolvedValue(
        Buffer.from("API_KEY=super-secret-key\nAPP_NAME=Bedrock"),
      );

      const res = await service.readEnvFile(1);
      expect(res.variables).toContainEqual(
        expect.objectContaining({
          key: "API_KEY",
          value: "",
          masked_value: "****",
          is_secret: true,
        }),
      );
      expect(res.content).toContain("API_KEY=****");
      expect(res.content).not.toContain("super-secret-key");
    });
  });

  describe("writeEnvFile", () => {
    it("writes env file and verifies validation rules", async () => {
      const mockEnv = {
        id: BigInt(1),
        type: "production",
        root_path: "/var/www",
        server: { ip: "1.2.3.4", port: 22 },
        project: { name: "Test project" },
      };
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(mockEnv);
      repo.findTemplatesForValidation.mockResolvedValue([]);
      mockExecutor.pullFile.mockResolvedValue(Buffer.from("API_KEY=key\n"));

      const dto = {
        path: ".env",
        content: "API_KEY=new-key\n",
        checksum: createHash("sha256").update("API_KEY=key\n").digest("hex"),
        confirmation: "production",
      };

      const res = await service.writeEnvFile(1, dto);
      expect(res.success).toBe(true);
      expect(mockExecutor.pushFile).toHaveBeenCalledWith(
        expect.objectContaining({
          remotePath: "/var/www/.env",
          content: "API_KEY=new-key\n",
        }),
      );
    });
  });

  describe("getNotes", () => {
    it("fetches resource notes", async () => {
      repo.findNotes.mockResolvedValue([{ id: 1, body: "note" }]);
      const res = await service.getNotes("project", "1");
      expect(repo.findNotes).toHaveBeenCalledWith("project", "1");
      expect(res).toEqual([{ id: 1, body: "note" }]);
    });
  });

  describe("createNote", () => {
    it("creates resource note after checking existence", async () => {
      repo.resourceExists.mockResolvedValue(true);
      repo.createNote.mockResolvedValue({ id: 1 });

      const dto = {
        resource_type: "project" as const,
        resource_id: "2",
        body: "Hello note",
        pinned: true,
      };

      const res = await service.createNote(dto, 3);
      expect(repo.resourceExists).toHaveBeenCalledWith("project", "2");
      expect(repo.createNote).toHaveBeenCalledWith({
        resource_type: "project",
        resource_id: BigInt(2),
        body: "Hello note",
        pinned: true,
        created_by_id: BigInt(3),
      });
      expect(res).toBeDefined();
    });
  });

  describe("RemoteOps security & ownership hardening (#155)", () => {
    const mockEnv = {
      id: BigInt(1),
      project_id: BigInt(10),
      type: "production",
      root_path: "/var/www",
      server: { id: BigInt(5), ip: "1.2.3.4", port: 22 },
      project: { id: BigInt(10), name: "Test project" },
    };

    it("preserves site ownership/readable mode on .env and reloads OLS on .htaccess edits", async () => {
      repo.findEnvironmentWithServerAndProject.mockResolvedValue({
        ...mockEnv,
        root_path: "/home/site/public_html",
      });
      repo.findTemplatesForValidation.mockResolvedValue([]);
      mockExecutor.pullFile.mockResolvedValue(
        Buffer.from("RewriteEngine On\n"),
      );
      mockExecutor.execute.mockImplementation(async (cmd: string) => {
        if (cmd.includes("realpath")) {
          return {
            code: 0,
            stdout: "/home/site/public_html/web/.htaccess",
            stderr: "",
          };
        }
        if (cmd.includes("stat -c '%u:%g:%a'")) {
          return { code: 0, stdout: "1002:99:644", stderr: "" };
        }
        if (cmd.includes("stat -c '%s'")) {
          return { code: 0, stdout: "20", stderr: "" };
        }
        if (cmd.includes("file -bi")) {
          return { code: 0, stdout: "text/plain", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      await service.writeFile(1, {
        path: "web/.htaccess",
        content: "RewriteEngine On\n# updated\n",
        checksum: createHash("sha256")
          .update("RewriteEngine On\n")
          .digest("hex"),
        confirmation: "production",
      });

      expect(mockExecutor.pushFile).toHaveBeenCalledWith(
        expect.objectContaining({
          remotePath: "/home/site/public_html/web/.htaccess",
          mode: 0o644,
        }),
      );
      expect(mockExecutor.execute).toHaveBeenCalledWith(
        expect.stringContaining("chown '1002:99' '/home/site/public_html/web/.htaccess'"),
        expect.any(Object),
      );
      expect(mockExecutor.execute).toHaveBeenCalledWith(
        expect.stringContaining("/usr/local/lsws/bin/lswsctrl reload"),
        expect.any(Object),
      );
    });

    it("keeps salts containing $foo#bar\"baz single-quoted and byte-for-byte identical after masked edits", async () => {
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(mockEnv);
      repo.findTemplatesForValidation.mockResolvedValue([]);
      const originalEnv = "AUTH_KEY='$foo#bar\"baz'\nWP_ENV=production\n";
      mockExecutor.pullFile.mockResolvedValue(Buffer.from(originalEnv));

      await service.writeEnvFile(1, {
        content: "AUTH_KEY=****\nWP_ENV=staging\n",
        checksum: createHash("sha256").update(originalEnv).digest("hex"),
        confirmation: "production",
      });

      expect(mockExecutor.pushFile).toHaveBeenCalledWith(
        expect.objectContaining({
          content: "AUTH_KEY='$foo#bar\"baz'\nWP_ENV=staging\n",
        }),
      );
    });

    it("compares .env secrets via SHA-256 without exposing plaintext and warns on shared cross-env secrets", async () => {
      repo.findProjectById.mockResolvedValue({ id: BigInt(10), name: "P" });
      repo.findEnvironmentById
        .mockResolvedValueOnce({
          id: BigInt(1),
          project_id: BigInt(10),
          type: "production",
        })
        .mockResolvedValueOnce({
          id: BigInt(2),
          project_id: BigInt(10),
          type: "staging",
        });
      repo.findEnvironmentWithServerAndProject
        .mockResolvedValueOnce({ ...mockEnv, id: BigInt(1), type: "production" })
        .mockResolvedValueOnce({ ...mockEnv, id: BigInt(2), type: "staging" });

      mockExecutor.pullFile
        .mockResolvedValueOnce(
          Buffer.from("DB_PASSWORD=shared-secret\nAPI_KEY=prod-only\n"),
        )
        .mockResolvedValueOnce(
          Buffer.from("DB_PASSWORD=shared-secret\nAPI_KEY=staging-only\n"),
        );

      const result = await service.compareEnvFiles(10, 1, 2);
      const dbRow = result.rows.find((r) => r.key === "DB_PASSWORD");
      const apiRow = result.rows.find((r) => r.key === "API_KEY");

      expect(dbRow).toMatchObject({
        is_secret: true,
        status: "same",
        left: "****",
        right: "****",
      });
      expect(apiRow).toMatchObject({
        is_secret: true,
        status: "different",
        left: "****",
        right: "****",
      });
      expect(JSON.stringify(result)).not.toContain("shared-secret");
      expect(JSON.stringify(result)).not.toContain("prod-only");
      expect(result.warnings).toEqual([
        expect.stringContaining("DB_PASSWORD"),
      ]);
    });

    it("masks .env reads and blocks .env downloads in File Browser with audit logs", async () => {
      repo.findEnvironmentWithServerAndProject.mockResolvedValue(mockEnv);
      mockExecutor.pullFile.mockResolvedValue(
        Buffer.from("DB_PASSWORD=top-secret\nWP_ENV=production\n"),
      );

      const readRes = await service.readFile(1, ".env", 1024, 42);
      expect(readRes.content).toContain("DB_PASSWORD=****");
      expect(readRes.content).not.toContain("top-secret");
      expect(repo.createAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: BigInt(42),
          action: "env_file.browser_read_masked",
        }),
      );

      await expect(service.downloadFile(1, ".env", 42)).rejects.toThrow(
        ForbiddenException,
      );
      expect(repo.createAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: BigInt(42),
          action: "env_file.download_blocked",
        }),
      );
    });
  });
});
