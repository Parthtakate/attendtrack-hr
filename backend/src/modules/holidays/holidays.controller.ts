import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { HolidaysService } from './holidays.service';
import {
  CreateCompanyHolidayDto,
  MonthQueryDto,
  UpdateCompanyHolidayDto,
  UpdateHolidayConfigDto,
} from './dto/holidays.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Holidays')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidaysService: HolidaysService) {}

  @Get('config')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getConfig() {
    return this.holidaysService.getConfig();
  }

  @Patch('config')
  @Roles(Role.ADMIN, Role.HR)
  updateConfig(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateHolidayConfigDto,
    @Req() req: Request,
  ) {
    return this.holidaysService.updateConfig(user, dto, req.ip);
  }

  @Get('calendar')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getCalendar(@Query() query: MonthQueryDto) {
    return this.holidaysService.getCalendar(query.year, query.month);
  }

  @Get('working-days')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getWorkingDays(@Query() query: MonthQueryDto) {
    return this.holidaysService.getMonthWorkingDays(query.year, query.month);
  }

  @Get('company')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getCompanyHolidays(@Query('activeOnly') activeOnly?: string) {
    return this.holidaysService.getCompanyHolidays(activeOnly === 'true');
  }

  @Post('company')
  @Roles(Role.ADMIN, Role.HR)
  createCompanyHoliday(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCompanyHolidayDto,
    @Req() req: Request,
  ) {
    return this.holidaysService.createCompanyHoliday(user, dto, req.ip);
  }

  @Patch('company/:id')
  @Roles(Role.ADMIN, Role.HR)
  updateCompanyHoliday(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCompanyHolidayDto,
    @Req() req: Request,
  ) {
    return this.holidaysService.updateCompanyHoliday(user, id, dto, req.ip);
  }

  @Delete('company/:id')
  @Roles(Role.ADMIN, Role.HR)
  deactivateCompanyHoliday(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.holidaysService.deactivateCompanyHoliday(user, id, req.ip);
  }
}
