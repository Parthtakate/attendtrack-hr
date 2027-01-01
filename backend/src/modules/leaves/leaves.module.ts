import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { LeavesService } from './leaves.service';
import { LeaveBalancesService } from './leave-balances.service';
import { LeavesController } from './leaves.controller';

@Module({
  imports: [HolidaysModule],
  controllers: [LeavesController],
  providers: [LeavesService, LeaveBalancesService],
  exports: [LeavesService],
})
export class LeavesModule {}
