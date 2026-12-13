import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { Request, Response } from "express";

function redactSensitiveErrorText(input: string): string {
  return input
    .replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, "$1***@")
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{8,}\b/g, "***")
    .replace(/Authorization:\s*Bearer\s+\S+/gi, "Authorization: Bearer ***");
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return value;
  if (typeof value === "string") {
    return redactSensitiveErrorText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        /token|secret|password|private_key|encrypted|authorization/i.test(k) &&
        typeof v === "string"
      ) {
        out[k] = "***";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("HttpExceptionFilter");

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const raw =
      exception instanceof HttpException
        ? exception.getResponse()
        : "Internal server error";

    let rawMessage: unknown = raw;
    let code: string | undefined;
    let details: unknown;

    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const body = raw as Record<string, unknown>;
      rawMessage = body.message ?? raw;
      if (typeof body.code === "string" && body.code.length > 0) {
        code = body.code;
      }
      if (body.details !== undefined) {
        details = redactValue(body.details);
      }
    }

    const message = redactValue(rawMessage);

    if (status >= 400) {
      this.logger.warn(
        `HTTP ${status} on ${request.method} ${request.path}: ${JSON.stringify(message)}`,
      );
      if (status >= 500) {
        this.logger.error(
          redactSensitiveErrorText(
            exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
          ),
        );
      }
    }

    const payload: Record<string, unknown> = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.path,
      message,
    };
    if (code !== undefined) {
      payload.code = code;
    }
    if (details !== undefined) {
      payload.details = details;
    }

    response.status(status).json(payload);
  }
}
