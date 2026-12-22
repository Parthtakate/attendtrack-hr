import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Headers,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { LocationService } from './location.service';
import { LocationPingDto, TimelineQueryDto } from './dto/location.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Location')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('location')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  @Post('ping')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  ping(
    @CurrentUser() user: AuthUser,
    @Body() dto: LocationPingDto,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
  ) {
    return this.locationService.ping(user, dto, idempotencyKey);
  }

  @Get('timeline')
  @Roles(Role.EMPLOYEE, Role.SUPERVISOR, Role.HR, Role.ADMIN)
  getTimeline(@CurrentUser() user: AuthUser, @Query() query: TimelineQueryDto) {
    return this.locationService.getTimeline(user, query);
  }
}
