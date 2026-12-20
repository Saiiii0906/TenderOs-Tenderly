import { Module } from '@nestjs/common';
import { EvaluationsModule } from '../evaluations/evaluations.module';
import { EnvelopeOpeningController } from './envelope-opening.controller';
import { EnvelopeOpeningService } from './envelope-opening.service';

@Module({
  imports: [EvaluationsModule],
  controllers: [EnvelopeOpeningController],
  providers: [EnvelopeOpeningService],
  exports: [EnvelopeOpeningService],
})
export class EnvelopeOpeningModule {}
