import { Module } from '@nestjs/common';
import { FieldVisitsService } from './field-visits.service';
import { FieldVisitsController } from './field-visits.controller';

@Module({
  controllers: [FieldVisitsController],
  providers: [FieldVisitsService],
  exports: [FieldVisitsService],
})
export class FieldVisitsModule {}
