import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { AppConfigService } from './app-config.service';
import {
  CreateOfficeDto,
  UpdateAppConfigDto,
  UpdateCompanyProfileDto,
  UpdateOfficeDto,
} from './dto/app-config.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Config')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('config')
export class AppConfigController {
  constructor(private readonly appConfigService: AppConfigService) {}

  @Get('app-version')
  getAppVersion(@Query('currentVersion') currentVersion?: string) {
    return this.appConfigService.getAppVersion(currentVersion);
  }

  @Patch('app-version')
  @Roles(Role.ADMIN)
  updateAppVersion(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateAppConfigDto,
    @Req() req: Request,
  ) {
    return this.appConfigService.updateAppVersion(user, dto, req.ip);
  }

  @Get('offices')
  getOffices(
    @CurrentUser() user: AuthUser,
    @Query('activeOnly') activeOnly?: string,
  ) {
    const onlyActive = user.role === Role.ADMIN ? activeOnly === 'true' : true;
    return this.appConfigService.getOffices(onlyActive);
  }

  @Post('offices')
  @Roles(Role.ADMIN)
  createOffice(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateOfficeDto,
    @Req() req: Request,
  ) {
    return this.appConfigService.createOffice(user, body, req.ip);
  }

  @Patch('offices/:id')
  @Roles(Role.ADMIN)
  updateOffice(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: UpdateOfficeDto,
    @Req() req: Request,
  ) {
    return this.appConfigService.updateOffice(user, id, body, req.ip);
  }

  @Get('offices/history')
  @Roles(Role.ADMIN)
  getOfficeHistory() {
    return this.appConfigService.getOfficeHistory();
  }

  @Get('salary-policy')
  @Roles(Role.ADMIN)
  getSalaryPolicy() {
    return this.appConfigService.getSalaryPolicy();
  }

  @Patch('salary-policy')
  @Roles(Role.ADMIN)
  updateSalaryPolicy(
    @CurrentUser() user: AuthUser,
    @Body() body: { basicPct: number; hraPct: number; allowancesPct: number },
    @Req() req: Request,
  ) {
    return this.appConfigService.updateSalaryPolicy(user, body, req.ip);
  }

  @Get('company-profile')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getCompanyProfile() {
    return this.appConfigService.getCompanyProfile();
  }

  @Patch('company-profile')
  @Roles(Role.ADMIN)
  updateCompanyProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateCompanyProfileDto,
    @Req() req: Request,
  ) {
    return this.appConfigService.updateCompanyProfile(user, dto, req.ip);
  }
}
