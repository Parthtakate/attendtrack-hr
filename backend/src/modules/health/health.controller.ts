import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  /** Public. Answers 200 only when the database answers; says how many migrations ran and where files go. */
  @Get()
  async check() {
    let migrations: number;
    try {
      const rows = await this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`;
      migrations = Number(rows[0]?.count ?? 0);
    } catch {
      throw new ServiceUnavailableException({ code: 'DATABASE_DOWN', message: 'Database not reachable' });
    }
    const r2Configured = Boolean(
      (this.configService.get('R2_ACCOUNT_ID') || this.configService.get('R2_ENDPOINT')) &&
        this.configService.get('R2_ACCESS_KEY_ID') &&
        this.configService.get('R2_SECRET_ACCESS_KEY'),
    );
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      timezone: 'Asia/Kolkata',
      database: 'ok',
      migrations,
      storage: r2Configured ? 'r2' : 'local',
      environment: this.configService.get<string>('NODE_ENV') ?? 'development',
    };
  }
}
