import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import { RequestWithPrincipal } from '../decorators/auth.decorators';

export interface StandardErrorResponse {
  statusCode: number;
  errorCode: string;
  message: string;
  requestId: string;
  timestamp: string;
  path: string;
  details?: unknown[];
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithPrincipal>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred.';
    let details: unknown[] | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        if (typeof record.errorCode === 'string') {
          errorCode = record.errorCode;
        }
        if (Array.isArray(record.message)) {
          message = 'Validation failed.';
          details = record.message;
          errorCode = errorCode === 'INTERNAL_SERVER_ERROR' ? 'VALIDATION_ERROR' : errorCode;
        } else if (typeof record.message === 'string') {
          message = record.message;
        }
      }
      if (errorCode === 'INTERNAL_SERVER_ERROR') {
        errorCode = this.defaultCodeForStatus(statusCode);
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        errorCode = 'UNIQUE_CONFLICT';
        message = 'A conflicting record already exists.';
      } else if (exception.code === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        errorCode = 'NOT_FOUND';
        message = 'Requested resource was not found.';
      } else if (exception.code === 'P2003') {
        statusCode = HttpStatus.UNPROCESSABLE_ENTITY;
        errorCode = 'INVALID_REFERENCE';
        message = 'Referenced record does not exist.';
      }
    }

    if (statusCode >= 500) {
      this.logger.error(
        {
          requestId,
          method: req.method,
          path: req.originalUrl,
          statusCode,
          errName: exception instanceof Error ? exception.name : typeof exception,
        },
        exception instanceof Error ? exception.message : 'Unhandled server exception',
      );
      if (process.env.NODE_ENV === 'production') {
        message = 'An unexpected internal error occurred.';
      }
    }

    const payload: StandardErrorResponse = {
      statusCode,
      errorCode,
      message,
      requestId,
      timestamp: new Date().toISOString(),
      path: req.originalUrl,
      ...(details ? { details } : {}),
    };

    res.status(statusCode).json(payload);
  }

  private defaultCodeForStatus(status: number): string {
    switch (status) {
      case 400:
        return 'BAD_REQUEST';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 422:
        return 'UNPROCESSABLE_ENTITY';
      case 429:
        return 'RATE_LIMITED';
      default:
        return 'HTTP_ERROR';
    }
  }
}
