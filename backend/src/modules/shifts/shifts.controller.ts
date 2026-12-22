import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { Role } from '@prisma/client';
import { ShiftsService } from './shifts.service';
import { AssignShiftDto, CreateShiftDto } from './dto/shifts.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Shifts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shiftsService: ShiftsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.HR)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateShiftDto,
    @Req() req: Request,
  ) {
    return this.shiftsService.create(user, dto, req.ip);
  }

  @Get()
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  findAll() {
    return this.shiftsService.findAll();
  }

  @Post('assign')
  @Roles(Role.ADMIN, Role.HR)
  assign(
    @CurrentUser() user: AuthUser,
    @Body() dto: AssignShiftDto,
    @Req() req: Request,
  ) {
    return this.shiftsService.assign(user, dto, req.ip);
  }

  @Get('my')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  getMyShifts(@CurrentUser() user: AuthUser) {
    return this.shiftsService.getMyShifts(user);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.HR)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      startTime?: string;
      endTime?: string;
      graceMinutes?: number;
      isNightShift?: boolean;
      isActive?: boolean;
    },
    @Req() req: Request,
  ) {
    return this.shiftsService.update(user, id, body, req.ip);
  }
}
