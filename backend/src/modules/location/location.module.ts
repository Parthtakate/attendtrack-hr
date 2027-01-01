import { Module } from '@nestjs/common';
import { LocationService } from './location.service';
import { LocationAlertService } from './location-alert.service';
import { LocationController } from './location.controller';

@Module({
  controllers: [LocationController],
  providers: [LocationService, LocationAlertService],
  exports: [LocationService],
})
export class LocationModule {}
