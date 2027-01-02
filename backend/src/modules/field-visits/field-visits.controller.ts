import {
  Controller,
  Post,
  Get,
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
import { FieldVisitsService } from './field-visits.service';
import {
  AssignFieldVisitDto,
  CreateFieldVisitDto,
  FieldVisitQueryDto,
  ReviewFieldVisitExceptionDto,
  UpdateFieldVisitStatusDto,
} from './dto/field-visits.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Field Visits')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('field-visits')
export class FieldVisitsController {
  constructor(private readonly fieldVisitsService: FieldVisitsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.HR)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateFieldVisitDto,
    @Req() req: Request,
  ) {
    return this.fieldVisitsService.create(user, dto, req.ip);
  }

  @Get()
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  findAll(@CurrentUser() user: AuthUser, @Query() query: FieldVisitQueryDto) {
    return this.fieldVisitsService.findAll(user, query);
  }

  @Get('geocode')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR)
  geocode(@Query('q') q: string) {
    return this.fieldVisitsService.geocodeAddress(q);
  }

  @Get('reverse-geocode')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  reverseGeocode(@Query('lat') lat: string, @Query('lng') lng: string) {
    return this.fieldVisitsService.reverseGeocode(Number(lat), Number(lng));
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.HR, Role.SUPERVISOR, Role.EMPLOYEE)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.fieldVisitsService.findOne(user, id);
  }

  @Patch(':id/assign')
  @Roles(Role.ADMIN, Role.HR)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignFieldVisitDto,
    @Req() req: Request,
  ) {
    return this.fieldVisitsService.assign(user, id, dto, req.ip);
  }

  @Patch(':id/status')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.ADMIN, Role.HR)
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateFieldVisitStatusDto,
    @Req() req: Request,
  ) {
    return this.fieldVisitsService.updateStatus(user, id, dto, req.ip);
  }

  @Patch(':id/exception-review')
  @Roles(Role.ADMIN, Role.HR)
  reviewException(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewFieldVisitExceptionDto,
    @Req() req: Request,
  ) {
    return this.fieldVisitsService.reviewException(user, id, dto, req.ip);
  }
}
