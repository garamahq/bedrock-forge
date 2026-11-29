import { Test } from "@nestjs/testing";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { MonitorsService } from "./monitors.service";
import { MonitorsRepository } from "./monitors.repository";

describe("MonitorsService", () => {
  let service: MonitorsService;
  let repo: {
    findById: jest.Mock;
    findByEnvironmentId: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let queue: {
    add: jest.Mock;
    removeJobScheduler: jest.Mock;
    getJobSchedulers: jest.Mock;
  };

  beforeEach(async () => {
    repo = {
      findById: jest.fn(),
      findByEnvironmentId: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    queue = {
      add: jest.fn(),
      removeJobScheduler: jest.fn(),
      getJobSchedulers: jest.fn().mockResolvedValue([]),
    };

    const module = await Test.createTestingModule({
      providers: [
        MonitorsService,
        { provide: MonitorsRepository, useValue: repo },
        { provide: getQueueToken(QUEUES.MONITORS), useValue: queue },
      ],
    }).compile();

    service = module.get(MonitorsService);
  });

  it("throws ConflictException instead of 500 when creating duplicate monitor for an environment", async () => {
    repo.findByEnvironmentId.mockResolvedValue({
      id: BigInt(1),
      environment_id: BigInt(1),
    });

    await expect(
      service.create({ environment_id: 1, interval_seconds: 60 }),
    ).rejects.toThrow(ConflictException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("creates monitor and registers scheduler when none exists for environment", async () => {
    repo.findByEnvironmentId.mockResolvedValue(null);
    repo.create.mockResolvedValue({
      id: BigInt(10),
      environment_id: BigInt(5),
      interval_seconds: 120,
      enabled: true,
    });

    const created = await service.create({
      environment_id: 5,
      interval_seconds: 120,
    });

    expect(created.id).toBe(BigInt(10));
    expect(repo.create).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it("throws NotFoundException when monitor does not exist", async () => {
    repo.findById.mockResolvedValue(null);
    await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
  });
});
