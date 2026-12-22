import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('daily')
  @Roles(Role.ADMIN, Role.HR)
  getDailySummary(@Query('date') date?: string) {
    return this.reportsService.getDailySummary(date);
  }

  @Get('daily/details')
  @Roles(Role.ADMIN, Role.HR)
  getDailySummaryDetails(
    @Query('category') category: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.getDailySummaryDetails(category, date);
  }

  @Get('supervisor-summary')
  @Roles(Role.SUPERVISOR)
  getSupervisorSummary(
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
  ) {
    return this.reportsService.getSupervisorSummary(user.userId, date);
  }
}
