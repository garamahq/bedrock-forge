import { Test } from "@nestjs/testing";
import { getQueueToken } from "@nestjs/bullmq";
import { CronExpression } from "@nestjs/schedule";
import { QUEUES } from "@bedrock-forge/shared";
import { MaintenanceService } from "./maintenance.service";
import { MaintenanceRepository } from "./maintenance.repository";
import { CleanupSchedulesRepository } from "../cleanup-schedules/cleanup-schedules.repository";
import { WpActionsService } from "../wp-actions/wp-actions.service";

describe("MaintenanceService cleanup schedules (#76, #105)", () => {
  let service: MaintenanceService;
  let cleanupRepo: {
    findAllEnabled: jest.Mock;
    updateLastRun: jest.Mock;
  };
  let wpActions: {
    enqueueCleanup: jest.Mock;
  };

  beforeEach(async () => {
    cleanupRepo = {
      findAllEnabled: jest.fn().mockResolvedValue([]),
      updateLastRun: jest.fn().mockResolvedValue({}),
    };
    wpActions = {
      enqueueCleanup: jest.fn().mockResolvedValue({}),
    };

    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        { provide: MaintenanceRepository, useValue: {} },
        { provide: CleanupSchedulesRepository, useValue: cleanupRepo },
        { provide: WpActionsService, useValue: wpActions },
        {
          provide: getQueueToken(QUEUES.MONITORS),
          useValue: { getRepeatableJobs: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getQueueToken(QUEUES.BACKUPS),
          useValue: { getRepeatableJobs: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getQueueToken(QUEUES.PLUGIN_UPDATES),
          useValue: { getRepeatableJobs: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    service = module.get(MaintenanceService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("configures runCleanupSchedules cron to run every minute so non-:00 minutes fire in UTC (#76)", () => {
    const cronMeta = Reflect.getMetadata(
      "SCHEDULE_CRON_OPTIONS",
      MaintenanceService.prototype.runCleanupSchedules,
    ) as { cronTime?: string } | undefined;
    expect(cronMeta?.cronTime).toBe(CronExpression.EVERY_MINUTE);
  });

  it.each([0, 15, 30, 59])(
    "fires daily schedule at UTC minute %i without double-firing (#76)",
    async (minute) => {
      jest.useFakeTimers();

      const schedule = {
        environment_id: BigInt(10),
        enabled: true,
        frequency: "daily",
        hour: 3,
        minute,
        day_of_week: null,
        day_of_month: null,
        keep_revisions: 3,
        last_run_at: null as Date | null,
      };
      cleanupRepo.findAllEnabled.mockImplementation(async () => [schedule]);
      cleanupRepo.updateLastRun.mockImplementation(
        async (_envId: bigint, now: Date) => {
          schedule.last_run_at = now;
        },
      );

      // Tick through all 60 minutes of UTC hour 03
      for (let m = 0; m < 60; m++) {
        jest.setSystemTime(new Date(Date.UTC(2026, 10, 25, 3, m, 0)));
        await service.runCleanupSchedules();
      }

      expect(wpActions.enqueueCleanup).toHaveBeenCalledTimes(1);
      expect(wpActions.enqueueCleanup).toHaveBeenCalledWith(10, false, 3);

      // Re-running on same minute or hour should not duplicate
      jest.setSystemTime(new Date(Date.UTC(2026, 10, 25, 3, minute, 30)));
      await service.runCleanupSchedules();
      expect(wpActions.enqueueCleanup).toHaveBeenCalledTimes(1);
    },
  );

  it("fires weekly and monthly schedules at exact UTC minute without duplicating (#76)", async () => {
    jest.useFakeTimers();

    // 2026-11-25 is Wednesday (UTC day = 3, UTC date = 25)
    const weekly = {
      environment_id: BigInt(21),
      enabled: true,
      frequency: "weekly",
      hour: 4,
      minute: 15,
      day_of_week: 3,
      day_of_month: null,
      keep_revisions: 5,
      last_run_at: null as Date | null,
    };
    const monthly = {
      environment_id: BigInt(22),
      enabled: true,
      frequency: "monthly",
      hour: 4,
      minute: 15,
      day_of_week: null,
      day_of_month: 25,
      keep_revisions: 2,
      last_run_at: null as Date | null,
    };
    cleanupRepo.findAllEnabled.mockResolvedValue([weekly, monthly]);
    cleanupRepo.updateLastRun.mockImplementation(
      async (envId: bigint, now: Date) => {
        if (envId === BigInt(21)) weekly.last_run_at = now;
        if (envId === BigInt(22)) monthly.last_run_at = now;
      },
    );

    jest.setSystemTime(new Date(Date.UTC(2026, 10, 25, 4, 15, 0)));
    await service.runCleanupSchedules();
    expect(wpActions.enqueueCleanup).toHaveBeenCalledTimes(2);

    // Same day next week / next run guard
    jest.setSystemTime(new Date(Date.UTC(2026, 10, 26, 4, 15, 0)));
    await service.runCleanupSchedules();
    expect(wpActions.enqueueCleanup).toHaveBeenCalledTimes(2);
  });

  it("logs diagnostic warning for pre-existing schedules with unsupported frequency (#105)", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(Date.UTC(2026, 10, 25, 3, 30, 0)));

    const warnSpy = jest.spyOn((service as any).logger, "warn");
    cleanupRepo.findAllEnabled.mockResolvedValue([
      {
        environment_id: BigInt(99),
        enabled: true,
        frequency: "hourly",
        hour: 3,
        minute: 30,
        day_of_week: null,
        day_of_month: null,
        keep_revisions: 3,
        last_run_at: null,
      },
    ]);

    await service.runCleanupSchedules();

    expect(wpActions.enqueueCleanup).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("unsupported frequency"),
    );
  });
});

describe("MaintenanceService syncOrphanedRepeatableJobs (#140)", () => {
  it("audits id-less repeatable and v5 scheduler entries and removes disabled, missing, or archived entries", async () => {
    const repo = {
      findMonitor: jest.fn(async (id: bigint) => {
        if (id === BigInt(2)) {
          return {
            id: BigInt(2),
            enabled: true,
            environment: { project: { status: "archived" } },
          };
        }
        if (id === BigInt(23)) {
          return {
            id: BigInt(23),
            enabled: true,
            environment: { project: { status: "active" } },
          };
        }
        return null;
      }),
      findBackupSchedule: jest.fn(async (id: bigint) =>
        id === BigInt(5) ? { id: BigInt(5), enabled: false } : null,
      ),
      findPluginUpdateSchedule: jest.fn(async (id: bigint) =>
        id === BigInt(8)
          ? {
              id: BigInt(8),
              enabled: true,
              environment: { project: { status: "archived" } },
            }
          : null,
      ),
    };

    const makeMockQueue = (schedulers: unknown[], repeatables: unknown[]) => ({
      getJobSchedulers: jest.fn().mockResolvedValue(schedulers),
      removeJobScheduler: jest.fn().mockResolvedValue(true),
      getRepeatableJobs: jest.fn().mockResolvedValue(repeatables),
      removeRepeatableByKey: jest.fn().mockResolvedValue(true),
    });

    const monitorsQueue = makeMockQueue(
      [{ key: "monitor-23", id: null, name: "monitor:check" }],
      [
        { key: "monitor:check:monitor-2:::60000", name: "monitor:check" },
        { key: "monitor:check:monitor-23:::60000", name: "monitor:check" },
      ],
    );
    const backupsQueue = makeMockQueue(
      [{ key: "backup-schedule-5", id: null, name: "backup:scheduled" }],
      [],
    );
    const pluginUpdatesQueue = makeMockQueue(
      [],
      [
        {
          key: "plugin:scheduled-update:plugin-update-schedule-8:::0 3 * * *",
          name: "plugin:scheduled-update",
        },
      ],
    );

    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        { provide: MaintenanceRepository, useValue: repo },
        {
          provide: CleanupSchedulesRepository,
          useValue: { findAllEnabled: jest.fn().mockResolvedValue([]), updateLastRun: jest.fn() },
        },
        { provide: WpActionsService, useValue: { enqueueCleanup: jest.fn() } },
        { provide: getQueueToken(QUEUES.MONITORS), useValue: monitorsQueue },
        { provide: getQueueToken(QUEUES.BACKUPS), useValue: backupsQueue },
        {
          provide: getQueueToken(QUEUES.PLUGIN_UPDATES),
          useValue: pluginUpdatesQueue,
        },
      ],
    }).compile();

    const svc = module.get(MaintenanceService);
    await svc.syncOrphanedRepeatableJobs();

    expect(repo.findMonitor).toHaveBeenCalledWith(BigInt(2));
    expect(repo.findMonitor).toHaveBeenCalledWith(BigInt(23));
    expect(monitorsQueue.removeJobScheduler).toHaveBeenCalledWith("monitor-2");
    expect(monitorsQueue.removeRepeatableByKey).toHaveBeenCalledWith(
      "monitor:check:monitor-2:::60000",
    );
    expect(monitorsQueue.removeRepeatableByKey).not.toHaveBeenCalledWith(
      "monitor:check:monitor-23:::60000",
    );

    expect(backupsQueue.removeJobScheduler).toHaveBeenCalledWith(
      "backup-schedule-5",
    );

    expect(pluginUpdatesQueue.removeJobScheduler).toHaveBeenCalledWith(
      "plugin-update-schedule-8",
    );
    expect(pluginUpdatesQueue.removeRepeatableByKey).toHaveBeenCalledWith(
      "plugin:scheduled-update:plugin-update-schedule-8:::0 3 * * *",
    );
  });
});

describe("MaintenanceService rehydrateRepeatableJobs (DR empty Redis recovery)", () => {
  it("re-registers active monitors, backup schedules, plugin update schedules, and system backup schedules on startup", async () => {
    const repo = {
      failInterruptedJobs: jest.fn().mockResolvedValue({ count: 0 }),
      findActiveMonitors: jest
        .fn()
        .mockResolvedValue([{ id: BigInt(12), interval_seconds: 300 }]),
      findActiveBackupSchedules: jest.fn().mockResolvedValue([
        {
          id: BigInt(4),
          environment_id: BigInt(101),
          type: "full",
          frequency: "daily",
          hour: 2,
          minute: 30,
          day_of_week: null,
          day_of_month: null,
        },
      ]),
      findActivePluginUpdateSchedules: jest.fn().mockResolvedValue([
        {
          id: BigInt(7),
          environment_id: BigInt(101),
          frequency: "weekly",
          hour: 4,
          minute: 15,
          day_of_week: 1,
          day_of_month: null,
        },
      ]),
      findActiveSystemBackupSchedules: jest.fn().mockResolvedValue([
        {
          id: BigInt(1),
          frequency: "daily",
          hour: 3,
          minute: 0,
          day_of_week: null,
          day_of_month: null,
        },
      ]),
      findMonitor: jest.fn().mockResolvedValue({ id: BigInt(12), enabled: true }),
      findBackupSchedule: jest
        .fn()
        .mockResolvedValue({ id: BigInt(4), enabled: true }),
      findPluginUpdateSchedule: jest
        .fn()
        .mockResolvedValue({ id: BigInt(7), enabled: true }),
      findSystemBackupSchedule: jest
        .fn()
        .mockResolvedValue({ id: BigInt(1), enabled: true }),
    };

    const makeQueue = () => ({
      upsertJobScheduler: jest.fn().mockResolvedValue({ id: "ok" }),
      getJobSchedulers: jest.fn().mockResolvedValue([]),
      getRepeatableJobs: jest.fn().mockResolvedValue([]),
      removeJobScheduler: jest.fn().mockResolvedValue(true),
      removeRepeatableByKey: jest.fn().mockResolvedValue(true),
    });

    const monitorsQueue = makeQueue();
    const backupsQueue = makeQueue();
    const pluginUpdatesQueue = makeQueue();
    const systemBackupsQueue = makeQueue();

    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        { provide: MaintenanceRepository, useValue: repo },
        {
          provide: CleanupSchedulesRepository,
          useValue: {
            findAllEnabled: jest.fn().mockResolvedValue([]),
            updateLastRun: jest.fn(),
          },
        },
        { provide: WpActionsService, useValue: { enqueueCleanup: jest.fn() } },
        { provide: getQueueToken(QUEUES.MONITORS), useValue: monitorsQueue },
        { provide: getQueueToken(QUEUES.BACKUPS), useValue: backupsQueue },
        {
          provide: getQueueToken(QUEUES.PLUGIN_UPDATES),
          useValue: pluginUpdatesQueue,
        },
        {
          provide: getQueueToken(QUEUES.SYSTEM_BACKUPS),
          useValue: systemBackupsQueue,
        },
      ],
    }).compile();

    const svc = module.get(MaintenanceService);
    await svc.onApplicationBootstrap();

    expect(monitorsQueue.upsertJobScheduler).toHaveBeenCalledWith(
      "monitor-12",
      { every: 300_000 },
      expect.objectContaining({
        name: "monitor:check",
        data: { monitorId: 12 },
      }),
    );
    expect(backupsQueue.upsertJobScheduler).toHaveBeenCalledWith(
      "backup-schedule-4",
      { pattern: "30 2 * * *" },
      expect.objectContaining({
        name: "backup:scheduled",
        data: { scheduleId: 4, environmentId: 101, type: "full" },
      }),
    );
    expect(pluginUpdatesQueue.upsertJobScheduler).toHaveBeenCalledWith(
      "plugin-update-schedule-7",
      { pattern: "15 4 * * 1" },
      expect.objectContaining({
        name: "plugin:scheduled-update",
        data: { scheduleId: 7, environmentId: 101 },
      }),
    );
    expect(systemBackupsQueue.upsertJobScheduler).toHaveBeenCalledWith(
      "system-backup-schedule-1",
      { pattern: "0 3 * * *" },
      expect.objectContaining({
        name: "system-backup:scheduled",
        data: { scheduleId: 1 },
      }),
    );
  });
});
