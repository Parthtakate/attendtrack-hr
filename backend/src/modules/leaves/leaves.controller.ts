import {
  Controller,
  Post,
  Get,
  Patch,
  Put,
  Param,
  Body,
  Query,
  Headers,
  HttpCode,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { LeavesService } from './leaves.service';
import { LeaveBalancesService } from './leave-balances.service';
import {
  ApproveLeaveDto,
  CancelLeaveDto,
  CreateLeaveDto,
  LeaveAllowanceDto,
  LeaveBalanceQueryDto,
  LeavePreviewDto,
  LeaveQueryDto,
  RefuseLeaveDto,
  ShortenLeaveDto,
} from './dto/leaves.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { currentYearInIndia } from './leave-days';

@ApiTags('Leaves')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('leaves')
export class LeavesController {
  constructor(
    private readonly leavesService: LeavesService,
    private readonly balancesService: LeaveBalancesService,
  ) {}

  @Post()
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  apply(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateLeaveDto,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.leavesService.apply(user, dto, idempotencyKey, req.ip);
  }

  @Get()
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  findAll(@CurrentUser() user: AuthUser, @Query() query: LeaveQueryDto) {
    return this.leavesService.findAll(user, query);
  }

  /** Not a GET, because the kind of leave would end up in the server log. */
  @Post('preview')
  @HttpCode(200)
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  preview(@CurrentUser() user: AuthUser, @Body() dto: LeavePreviewDto) {
    return this.leavesService.preview(user, dto);
  }

  @Get('balances')
  @Roles(Role.HR, Role.ADMIN)
  listBalances(@Query() query: LeaveBalanceQueryDto) {
    return this.balancesService.listBalances(query, query.year ?? currentYearInIndia());
  }

  @Put('balances')
  @Roles(Role.HR, Role.ADMIN)
  setAllowanceForEveryone(
    @CurrentUser() user: AuthUser,
    @Body() dto: LeaveAllowanceDto,
    @Req() req: Request,
  ) {
    return this.balancesService.setAllowanceForEveryone(user, dto, req.ip);
  }

  @Get('balances/:employeeId')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getBalances(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Query() query: LeaveBalanceQueryDto,
  ) {
    return this.balancesService.getBalances(user, employeeId, query.year ?? currentYearInIndia());
  }

  @Put('balances/:employeeId')
  @Roles(Role.HR, Role.ADMIN)
  setAllowance(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Body() dto: LeaveAllowanceDto,
    @Req() req: Request,
  ) {
    return this.balancesService.setAllowance(user, employeeId, dto, req.ip);
  }

  @Get(':id')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leavesService.findOne(user, id);
  }

  @Patch(':id/approve')
  @Roles(Role.HR, Role.ADMIN)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ApproveLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.approve(user, id, dto, req.ip);
  }

  @Patch(':id/reject')
  @Roles(Role.HR, Role.ADMIN)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RefuseLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.reject(user, id, dto, req.ip);
  }

  @Patch(':id/cancel')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CancelLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.cancel(user, id, dto, req.ip);
  }

  @Patch(':id/decline-cancel')
  @Roles(Role.HR, Role.ADMIN)
  declineCancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RefuseLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.declineCancel(user, id, dto, req.ip);
  }

  @Patch(':id/shorten')
  @Roles(Role.HR, Role.ADMIN)
  shorten(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ShortenLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.shorten(user, id, dto, req.ip);
  }
}
