import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { PersonThrottlerGuard, REQUEST_LIMITS } from './common/guards/person-throttler.guard';
import { checkJwtSecrets } from './common/jwt-secrets';
import { PrismaModule } from './prisma/prisma.module';
import { R2Module } from './common/storage/r2.module';
import { FcmModule } from './common/notifications/fcm.module';
import { AuthModule } from './modules/auth/auth.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { LocationModule } from './modules/location/location.module';
import { LeavesModule } from './modules/leaves/leaves.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { AppConfigModule } from './modules/config/app-config.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { FieldVisitsModule } from './modules/field-visits/field-visits.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { ShiftsModule } from './modules/shifts/shifts.module';
import { HealthModule } from './modules/health/health.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RetentionModule } from './modules/retention/retention.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: checkJwtSecrets }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        // Sign-in tokens and request keys must never end up in the log.
        redact: {
          paths: ['req.headers.authorization', 'req.headers["x-idempotency-key"]', 'req.headers.cookie'],
          remove: true,
        },
      },
    }),
    ThrottlerModule.forRoot(REQUEST_LIMITS),
    JwtModule.register({}),
    PrismaModule,
    R2Module,
    FcmModule,
    AuthModule,
    AttendanceModule,
    LocationModule,
    LeavesModule,
    PayrollModule,
    AppConfigModule,
    HolidaysModule,
    FieldVisitsModule,
    EmployeesModule,
    ShiftsModule,
    HealthModule,
    ReportsModule,
    RetentionModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: PersonThrottlerGuard,
    },
  ],
})
export class AppModule {}
