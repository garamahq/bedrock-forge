import { NotFoundException } from "@nestjs/common";
import { JOB_TYPES } from "@bedrock-forge/shared";
import { PluginUpdateSchedulesService } from "./plugin-update-schedules.service";

describe("PluginUpdateSchedulesService (#140)", () => {
  let service: PluginUpdateSchedulesService;
  let repo: {
    findByEnvironment: jest.Mock;
    upsert: jest.Mock;
    delete: jest.Mock;
  };
  let envService: { existsById: jest.Mock };
  let queue: {
    upsertJobScheduler: jest.Mock;
    removeJobScheduler: jest.Mock;
    getJobSchedulers: jest.Mock;
    getRepeatableJobs: jest.Mock;
    removeRepeatableByKey: jest.Mock;
    add: jest.Mock;
  };

  beforeEach(() => {
    repo = {
      findByEnvironment: jest.fn(),
      upsert: jest.fn().mockResolvedValue({ id: BigInt(7) }),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    envService = { existsById: jest.fn().mockResolvedValue(true) };
    queue = {
      upsertJobScheduler: jest.fn().mockResolvedValue({ id: "next-job" }),
      removeJobScheduler: jest.fn().mockResolvedValue(true),
      getJobSchedulers: jest.fn().mockResolvedValue([]),
      getRepeatableJobs: jest.fn().mockResolvedValue([]),
      removeRepeatableByKey: jest.fn().mockResolvedValue(true),
      add: jest.fn(),
    };

    service = new PluginUpdateSchedulesService(
      repo as never,
      envService as never,
      queue as never,
    );
  });

  it("registers a BullMQ job scheduler and cleans legacy id-less repeatables when enabled", async () => {
    queue.getRepeatableJobs.mockResolvedValue([
      {
        key: "plugin:scheduled-update:plugin-update-schedule-7:::0 4 * * 1",
        name: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
      },
      {
        key: "plugin:scheduled-update:plugin-update-schedule-70:::0 4 * * 1",
        name: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
      },
    ]);

    await service.upsert(12, {
      enabled: true,
      frequency: "weekly",
      hour: 4,
      minute: 0,
      day_of_week: 1,
    });

    expect(queue.removeJobScheduler).toHaveBeenCalledWith(
      "plugin-update-schedule-7",
    );
    expect(queue.removeRepeatableByKey).toHaveBeenCalledWith(
      "plugin:scheduled-update:plugin-update-schedule-7:::0 4 * * 1",
    );
    expect(queue.removeRepeatableByKey).not.toHaveBeenCalledWith(
      "plugin:scheduled-update:plugin-update-schedule-70:::0 4 * * 1",
    );
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      "plugin-update-schedule-7",
      { pattern: "0 4 * * 1" },
      expect.objectContaining({
        name: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
        data: { scheduleId: 7, environmentId: 12 },
      }),
    );
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("removes scheduler and legacy repeatables without registering when disabled", async () => {
    queue.getRepeatableJobs.mockResolvedValue([
      {
        key: "plugin:scheduled-update:plugin-update-schedule-7:::0 4 * * 1",
        name: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
      },
    ]);

    await service.upsert(12, {
      enabled: false,
      frequency: "daily",
      hour: 2,
      minute: 30,
    });

    expect(queue.removeJobScheduler).toHaveBeenCalledWith(
      "plugin-update-schedule-7",
    );
    expect(queue.removeRepeatableByKey).toHaveBeenCalledWith(
      "plugin:scheduled-update:plugin-update-schedule-7:::0 4 * * 1",
    );
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it("throws NotFoundException when environment does not exist", async () => {
    envService.existsById.mockResolvedValue(false);
    await expect(
      service.upsert(99, {
        enabled: true,
        frequency: "daily",
        hour: 1,
        minute: 0,
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
