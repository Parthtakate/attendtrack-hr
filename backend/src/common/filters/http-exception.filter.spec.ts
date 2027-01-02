import { ArgumentsHost, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/payroll/generate' }),
      getResponse: () => ({ status: () => ({ json: () => undefined }) }),
    }),
  } as unknown as ArgumentsHost;

  function logged(error: unknown): string {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    new HttpExceptionFilter().catch(error, host);
    const text = log.mock.calls.flat().join('\n');
    log.mockRestore();
    return text;
  }

  it('keeps the data of a refused payroll out of the log', () => {
    const text = logged(
      new Prisma.PrismaClientValidationError('Invalid create:\n  grossSalary: 45678,', {
        clientVersion: '5',
      }),
    );
    expect(text).not.toContain('45678');
    expect(text).toContain('POST /payroll/generate - PrismaClientValidationError');
    expect(text).toContain('http-exception.filter.spec');
  });

  it('logs the code of a database error', () => {
    const text = logged(
      new Prisma.PrismaClientKnownRequestError('grossSalary: 45678', {
        code: 'P2002',
        clientVersion: '5',
      }),
    );
    expect(text).toContain('PrismaClientKnownRequestError P2002');
    expect(text).not.toContain('45678');
  });

  it('logs other errors in full', () => {
    expect(logged(new Error('Storage is full'))).toContain('Storage is full');
  });
});
