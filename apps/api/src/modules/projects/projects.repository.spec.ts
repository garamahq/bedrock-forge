import { ProjectsRepository } from "./projects.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { EncryptionService } from "../../common/encryption/encryption.service";

describe("ProjectsRepository", () => {
  it("filters coverage=down using last_is_up=false or failing legacy status codes and selects last_is_up/last_error", async () => {
    const projectFindMany = jest.fn().mockResolvedValue([]);
    const projectCount = jest.fn().mockResolvedValue(0);
    const prisma = {
      project: {
        findMany: projectFindMany,
        count: projectCount,
      },
      $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
    };
    const enc = {
      encrypt: jest.fn(),
      decrypt: jest.fn(),
    };

    const repo = new ProjectsRepository(
      prisma as unknown as PrismaService,
      enc as unknown as EncryptionService,
    );

    await repo.findAllPaginated({ coverage: "down", page: 1, limit: 20 } as never);

    expect(projectFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environments: {
            some: {
              monitors: {
                some: {
                  enabled: true,
                  OR: [
                    { last_is_up: false },
                    {
                      last_is_up: null,
                      last_status: { notIn: [200, 301, 302, 304] },
                    },
                  ],
                },
              },
            },
          },
        },
        include: expect.objectContaining({
          environments: expect.objectContaining({
            select: expect.objectContaining({
              monitors: expect.objectContaining({
                select: expect.objectContaining({
                  last_status: true,
                  last_is_up: true,
                  last_error: true,
                }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it("includes latest plugin_scans plugins selection in findById for is_bedrock detection", async () => {
    const projectFindUnique = jest.fn().mockResolvedValue({ id: BigInt(7) });
    const prisma = {
      project: {
        findUnique: projectFindUnique,
      },
    };
    const enc = { encrypt: jest.fn(), decrypt: jest.fn() };
    const repo = new ProjectsRepository(
      prisma as unknown as PrismaService,
      enc as unknown as EncryptionService,
    );

    await repo.findById(BigInt(7));

    expect(projectFindUnique).toHaveBeenCalledWith({
      where: { id: BigInt(7) },
      include: expect.objectContaining({
        environments: expect.objectContaining({
          include: expect.objectContaining({
            plugin_scans: {
              orderBy: { scanned_at: "desc" },
              take: 1,
              select: { plugins: true },
            },
          }),
        }),
      }),
    });
  });
});
