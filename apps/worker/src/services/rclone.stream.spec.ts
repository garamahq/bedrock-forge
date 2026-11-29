import { once } from "node:events";
import * as childProcess from "child_process";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import { EncryptionService } from "../encryption/encryption.service";
import { RcloneService } from "./rclone.service";

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  spawn: jest.fn(),
}));

describe("RcloneService short downloads", () => {
  it("retains all bytes when the producer exits before the SFTP consumer connects", async () => {
    const { spawn } = jest.requireActual<typeof childProcess>("child_process");
    const expected = Buffer.alloc(1790, 42);
    const producer = spawn(process.execPath, [
      "-e", "process.stdout.write(Buffer.alloc(1790, 42))",
    ]);
    const mock = jest.mocked(childProcess.spawn).mockReturnValue(producer);
    const service = new RcloneService(
      {} as PrismaService,
      {} as EncryptionService,
      { get: (key: string) => key === "rclone.remoteName" ? "test" : "/nonexistent/forge-test.conf" } as ConfigService,
    );
    try {
      const { stream } = service.downloadStream("gdrive:test-folder/archive.tar.gz");
      await once(producer, "close");
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks)).toEqual(expected);
    } finally {
      mock.mockReset();
      producer.kill();
    }
  });
});
