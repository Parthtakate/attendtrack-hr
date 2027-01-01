import { randomBytes } from 'crypto';

/** The tests empty the database, so they only accept one that is meant for tests. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? '';
  if (!/\/[^/?]+_test(\?|$)/.test(url)) {
    throw new Error(
      'Set TEST_DATABASE_URL to an empty PostgreSQL database whose name ends with "_test".',
    );
  }
  return url;
}

process.env.DATABASE_URL = testDatabaseUrl();
process.env.NODE_ENV = 'test';
// The server does not start without them.
process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
