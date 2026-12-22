import {
  Controller,
  Post,
  Patch,
  Get,
  Param,
  Body,
  Query,
  Headers,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiTags, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { Role, AttendanceStatus } from '@prisma/client';
import { AttendanceService } from './attendance.service';
import { CheckInDto, CheckOutDto, AttendanceQueryDto } from './dto/attendance.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Attendance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Post('check-in')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR)
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('selfie', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  checkIn(
    @CurrentUser() user: AuthUser,
    @Body() dto: CheckInDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.attendanceService.checkIn(user, dto, file, idempotencyKey, req.ip);
  }

  @Patch(':id/check-out')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR)
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('selfie', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  checkOut(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CheckOutDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.attendanceService.checkOut(user, id, dto, file, idempotencyKey, req.ip);
  }

  @Get('today')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getTodayState(@CurrentUser() user: AuthUser) {
    return this.attendanceService.getTodayState(user);
  }

  @Get()
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  findAll(@CurrentUser() user: AuthUser, @Query() query: AttendanceQueryDto) {
    return this.attendanceService.findAll(user, query);
  }

  @Patch(':id/manual-update')
  @Roles(Role.HR, Role.ADMIN)
  manualUpdate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { checkOutAt?: string; status?: AttendanceStatus; reason: string },
    @Req() req: Request,
  ) {
    return this.attendanceService.manualUpdate(user, id, body, req.ip);
  }
}
