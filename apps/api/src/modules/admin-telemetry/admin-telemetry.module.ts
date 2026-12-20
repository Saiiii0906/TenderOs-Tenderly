import { Module } from '@nestjs/common';
import { AdminTelemetryController } from './admin-telemetry.controller';

@Module({
  controllers: [AdminTelemetryController],
})
export class AdminTelemetryModule {}
