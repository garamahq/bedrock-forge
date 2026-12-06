import {
  Injectable,
  NotFoundException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { MonitorsRepository } from "./monitors.repository";
import {
  QUEUES,
  JOB_TYPES,
  DEFAULT_JOB_OPTIONS,
  removeBullScheduler,
  syncBullScheduler,
} from "@bedrock-forge/shared";
import { CreateMonitorDto, UpdateMonitorDto } from "./dto/monitor.dto";

export interface PaginationQuery {
  page?: number;
  limit?: number;
  search?: string;
}

@Injectable()
export class MonitorsService {
  private readonly logger = new Logger(MonitorsService.name);

  constructor(
    private readonly repo: MonitorsRepository,
    @InjectQueue(QUEUES.MONITORS) private readonly queue: Queue,
  ) {}

  async findAll(query: PaginationQuery = {}) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    return this.repo.findAll({ page, limit, search: query.search });
  }

  async findOne(id: number) {
    const m = await this.repo.findById(BigInt(id));
    if (!m) throw new NotFoundException(`Monitor ${id} not found`);
    return m;
  }

  async create(dto: CreateMonitorDto) {
    const existing = await this.repo.findByEnvironmentId(
      BigInt(dto.environment_id),
    );
    if (existing) {
      throw new ConflictException(
        `A monitor already exists for environment ${dto.environment_id}`,
      );
    }

    const monitor = await this.repo.create({
      environment_id: BigInt(dto.environment_id),
      interval_seconds: dto.interval_seconds,
      ...(dto.enabled !== undefined && { enabled: dto.enabled }),
      ...(dto.check_ssl !== undefined && { check_ssl: dto.check_ssl }),
      ...(dto.ssl_alert_days !== undefined && {
        ssl_alert_days: dto.ssl_alert_days,
      }),
      ...(dto.check_dns !== undefined && { check_dns: dto.check_dns }),
      ...(dto.check_keyword !== undefined && {
        check_keyword: dto.check_keyword,
      }),
      ...(dto.keyword !== undefined && { keyword: dto.keyword }),
    });
    if (monitor.enabled) {
      await this.registerRepeatable(monitor);
    }
    return monitor;
  }

  async update(id: number, dto: UpdateMonitorDto) {
    const existing = await this.findOne(id);
    await this.unregisterRepeatable(existing);
    const monitor = await this.repo.update(BigInt(id), {
      ...(dto.interval_seconds !== undefined && {
        interval_seconds: dto.interval_seconds,
      }),
      ...(dto.enabled !== undefined && { enabled: dto.enabled }),
      ...(dto.check_ssl !== undefined && { check_ssl: dto.check_ssl }),
      ...(dto.ssl_alert_days !== undefined && {
        ssl_alert_days: dto.ssl_alert_days,
      }),
      ...(dto.check_dns !== undefined && { check_dns: dto.check_dns }),
      ...(dto.check_keyword !== undefined && {
        check_keyword: dto.check_keyword,
      }),
      ...(dto.keyword !== undefined && { keyword: dto.keyword }),
    });
    if (monitor.enabled) await this.registerRepeatable(monitor);
    return monitor;
  }

  async remove(id: number) {
    const monitor = await this.findOne(id);
    await this.unregisterRepeatable(monitor);
    return this.repo.delete(BigInt(id));
  }

  async findLogs(id: number, query: PaginationQuery) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 50));
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.repo.findLogs(BigInt(id), { skip, take: limit }),
      this.repo.countLogs(BigInt(id)),
    ]);
    return { items, total, page, limit };
  }

  async findResults(id: number, query: PaginationQuery) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(200, Math.max(1, query.limit ?? 100));
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.repo.findResults(BigInt(id), { skip, take: limit }),
      this.repo.countResults(BigInt(id)),
    ]);
    return { items, total, page, limit };
  }

  async toggle(id: number, active: boolean) {
    const monitor = await this.findOne(id);
    if (active) {
      await this.registerRepeatable(monitor);
    } else {
      await this.unregisterRepeatable(monitor);
    }
    return this.repo.update(BigInt(id), { enabled: active });
  }

  async triggerCheck(id: number) {
    const monitor = await this.findOne(id);
    await this.queue.add(
      JOB_TYPES.MONITOR_CHECK,
      { monitorId: Number(monitor.id) },
      {
        ...DEFAULT_JOB_OPTIONS,
        jobId: `manual-monitor-${monitor.id}-${Date.now()}`,
      },
    );
    return { success: true, message: `Check triggered for monitor ${id}` };
  }

  async registerRepeatable(monitor: {
    id: bigint;
    interval_seconds: number;
  }): Promise<void> {
    await syncBullScheduler({
      queue: this.queue,
      schedulerId: `monitor-${monitor.id}`,
      enabled: true,
      every: monitor.interval_seconds * 1000,
      jobName: JOB_TYPES.MONITOR_CHECK,
      data: { monitorId: Number(monitor.id) },
      jobOpts: DEFAULT_JOB_OPTIONS,
    });
  }

  async unregisterRepeatable(monitor: {
    id: bigint;
  }): Promise<void> {
    const schedulerId = `monitor-${monitor.id}`;
    try {
      const removed = await removeBullScheduler(this.queue, schedulerId);
      if (removed > 0) {
        this.logger.log(
          `Removed ${removed} scheduler/repeatable entry(ies) for monitor ${monitor.id}`,
        );
      }
    } catch (err) {
      this.logger.warn(`Could not remove repeatable job for monitor ${monitor.id}: ${err}`);
    }
  }
}
