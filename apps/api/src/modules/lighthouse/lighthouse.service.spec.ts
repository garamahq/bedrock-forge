import { ServiceUnavailableException } from "@nestjs/common";
import { Queue } from "bullmq";
import { JOB_TYPES } from "@bedrock-forge/shared";
import { LighthouseRepository } from "./lighthouse.repository";
import { LighthouseService } from "./lighthouse.service";

describe("LighthouseService queueing", () => {
  const findEnvironment = jest.fn();
  const findRunning = jest.fn();
  const createJobExecution = jest.fn();
  const createAudit = jest.fn();
  const updateJobExecutionBullId = jest.fn();
  const failQueuedExecution = jest.fn();
  const add = jest.fn();
  let service: LighthouseService;

  beforeEach(() => {
    jest.resetAllMocks();
    findEnvironment.mockResolvedValue({
      id: 2n,
      url: "https://example.test",
      monitors: [],
    });
    findRunning.mockResolvedValue(null);
    createJobExecution.mockResolvedValue({ id: 9n });
    createAudit.mockResolvedValue({ id: 8n });
    add.mockResolvedValue({ id: "lighthouse-8" });
    failQueuedExecution.mockResolvedValue(undefined);
    service = new LighthouseService(
      {
        findEnvironment,
        findRunning,
        createJobExecution,
        createAudit,
        updateJobExecutionBullId,
        failQueuedExecution,
      } as unknown as LighthouseRepository,
      { add } as unknown as Queue,
    );
  });

  it("links a new audit and execution in the worker payload", async () => {
    await expect(
      service.trigger({ environment_id: 2, strategy: "desktop" }),
    ).resolves.toEqual({ auditId: 8, jobExecutionId: 9 });
    expect(add).toHaveBeenCalledWith(
      JOB_TYPES.LIGHTHOUSE_AUDIT,
      {
        auditId: 8,
        environmentId: 2,
        url: "https://example.test",
        strategy: "desktop",
        jobExecutionId: 9,
      },
      expect.objectContaining({ jobId: "lighthouse-8" }),
    );
    expect(updateJobExecutionBullId).toHaveBeenCalledWith(9n, "lighthouse-8");
    expect(failQueuedExecution).not.toHaveBeenCalled();
  });

  it("marks both queued records failed when queue submission fails", async () => {
    add.mockRejectedValue(new Error("Redis disconnected"));
    await expect(service.trigger({ environment_id: 2 })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(failQueuedExecution).toHaveBeenCalledWith(9n, expect.any(String));
    expect(updateJobExecutionBullId).not.toHaveBeenCalled();
  });

  it("settles the execution if audit creation fails", async () => {
    createAudit.mockRejectedValue(new Error("Insert failed"));
    await expect(service.trigger({ environment_id: 2 })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(failQueuedExecution).toHaveBeenCalledWith(9n, expect.any(String));
    expect(add).not.toHaveBeenCalled();
  });

  it("reuses an audit already running for this environment and strategy", async () => {
    findRunning.mockResolvedValue({ id: 12, job_execution_id: 13 });
    await expect(service.trigger({ environment_id: 2 })).resolves.toEqual({
      auditId: 12,
      jobExecutionId: 13,
      reused: true,
    });
    expect(createJobExecution).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });
});
