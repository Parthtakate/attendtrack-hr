
import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response, Request } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Log server-side failures without logging request bodies or credentials.
    if (status >= 500) {
      const error =
        exception instanceof Error
          ? exception
          : new Error(String(exception));

      this.logger.error(
        `${request.method} ${request.url} - ${error.message}`,
        error.stack,
      );
    }

    let message = 'Internal server error';
    let code = 'INTERNAL_ERROR';

    if (exception instanceof HttpException) {
      const res = exception.getResponse();

      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const obj = res as Record<string, unknown>;
        message = Array.isArray(obj.message)
          ? obj.message.join(', ')
          : String(obj.message ?? message);
        code = String(obj.code ?? obj.error ?? 'HTTP_ERROR')
          .toUpperCase()
          .replace(/\s+/g, '_');
      }
    }

    response.status(status).json({
      success: false,
      error: {
        code,
        message,
      },
    });
  }
}
