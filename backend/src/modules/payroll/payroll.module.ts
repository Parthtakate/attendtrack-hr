import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module';
import { HolidaysModule } from '../holidays/holidays.module';
import { PayrollService } from './payroll.service';
import { PayrollController } from './payroll.controller';

@Module({
  imports: [AppConfigModule, HolidaysModule],
  controllers: [PayrollController],
  providers: [PayrollService],
  exports: [PayrollService],
})
export class PayrollModule {}
