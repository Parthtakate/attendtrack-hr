import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { EmployeesService } from './employees.service';
import {
  AssignRoleDto,
  AssignSupervisorDto,
  CreateEmployeeDto,
  CreateSalaryConfigDto,
  UpdateEmployeeDto,
} from './dto/employees.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Employees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get()
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR)
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('department') department?: string,
    @Query('isActive') isActive?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.employeesService.findAll(user, {
      search,
      department,
      isActive,
      // Bad or missing numbers fall back to the defaults; at most 100 rows a page.
      page: Math.max(1, Math.floor(Number(page)) || 1),
      limit: Math.min(100, Math.max(1, Math.floor(Number(limit)) || 20)),
    });
  }

  @Get('audit-logs/list')
  @Roles(Role.ADMIN)
  getAuditLogs(
    @Query('module') module?: string,
    @Query('action') action?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.employeesService.getAuditLogs({
      module,
      action,
      // Bad or missing numbers fall back to the defaults; at most 100 rows a page.
      page: Math.max(1, Math.floor(Number(page)) || 1),
      limit: Math.min(100, Math.max(1, Math.floor(Number(limit)) || 30)),
    });
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.HR)
  findOne(@Param('id') id: string) {
    return this.employeesService.findOne(id);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employeesService.create(user, dto, req.ip);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.HR)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employeesService.update(user, id, dto, req.ip);
  }

  @Patch(':id/role')
  @Roles(Role.ADMIN)
  assignRole(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignRoleDto,
    @Req() req: Request,
  ) {
    return this.employeesService.assignRole(user, id, dto, req.ip);
  }

  @Post(':id/supervisor')
  @Roles(Role.ADMIN)
  assignSupervisor(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignSupervisorDto,
    @Req() req: Request,
  ) {
    return this.employeesService.assignSupervisor(user, id, dto, req.ip);
  }

  @Post(':id/salary')
  @Roles(Role.ADMIN)
  createSalaryConfig(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateSalaryConfigDto,
    @Req() req: Request,
  ) {
    return this.employeesService.createSalaryConfig(user, id, dto, req.ip);
  }

  @Delete(':id/device-binding')
  @Roles(Role.ADMIN)
  resetDeviceBinding(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: Request,
  ) {
    return this.employeesService.resetDeviceBinding(user, id, body?.reason, req.ip);
  }
}
