import { execSync } from 'child_process';
import { testDatabaseUrl } from './use-test-database';

/** Creates the tables the same way as on a live server. */
export default function prepareDatabase(): void {
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
    stdio: 'pipe',
  });
}
