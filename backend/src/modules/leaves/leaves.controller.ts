import {
  BadRequestException,
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Query,
  Headers,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { LeavesService } from './leaves.service';
import { CreateLeaveDto, LeaveQueryDto, ReviewLeaveDto } from './dto/leaves.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Leaves')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('leaves')
export class LeavesController {
  constructor(private readonly leavesService: LeavesService) {}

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

  @Get('balances/:employeeId')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getBalances(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Query('year') year?: string,
  ) {
    const parsedYear = year ? Number(year) : new Date().getUTCFullYear();
    if (Number.isNaN(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      throw new BadRequestException('Invalid year parameter');
    }
    return this.leavesService.getBalances(user, employeeId, parsedYear);
  }

  @Patch(':id/approve')
  @Roles(Role.HR, Role.ADMIN)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.approve(user, id, dto, req.ip);
  }

  @Patch(':id/reject')
  @Roles(Role.HR, Role.ADMIN)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.reject(user, id, dto, req.ip);
  }
}
