import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Headers,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { PayrollService } from './payroll.service';
import { GeneratePayrollDto } from './dto/payroll.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Payroll')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @Post('generate')
  @Roles(Role.HR, Role.ADMIN)
  @Throttle({ default: { limit: 3, ttl: 3600000 } })
  generate(
    @CurrentUser() user: AuthUser,
    @Body() dto: GeneratePayrollDto,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.payrollService.generateDraft(user, dto, idempotencyKey, req.ip);
  }

  @Get()
  @Roles(Role.HR, Role.ADMIN)
  listBatches() {
    return this.payrollService.listBatches();
  }

  @Get('employee/:employeeId')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getEmployeePayslips(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
  ) {
    return this.payrollService.getEmployeePayslips(user, employeeId);
  }

  @Get(':batchId')
  @Roles(Role.HR, Role.ADMIN)
  getBatch(@Param('batchId') batchId: string) {
    return this.payrollService.getBatch(batchId);
  }

  @Patch(':batchId/finalize')
  @Roles(Role.HR, Role.ADMIN)
  finalize(
    @CurrentUser() user: AuthUser,
    @Param('batchId') batchId: string,
    @Req() req: Request,
  ) {
    return this.payrollService.finalizeBatch(user, batchId, req.ip);
  }

  @Get(':batchId/payslip/:employeeId')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getPayslip(
    @CurrentUser() user: AuthUser,
    @Param('batchId') batchId: string,
    @Param('employeeId') employeeId: string,
  ) {
    return this.payrollService.getPayslipSignedUrl(user, batchId, employeeId);
  }
}
