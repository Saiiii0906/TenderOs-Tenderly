import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { TendersModule } from '../tenders/tenders.module';
import { OutboxWorkerService } from './outbox-worker.service';

@Module({
  imports: [DocumentsModule, TendersModule],
  providers: [OutboxWorkerService],
  exports: [OutboxWorkerService],
})
export class OutboxWorkerModule {}
