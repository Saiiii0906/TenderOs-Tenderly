import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { OutboxWorkerService } from './outbox-worker.service';

@Module({
  imports: [DocumentsModule],
  providers: [OutboxWorkerService],
  exports: [OutboxWorkerService],
})
export class OutboxWorkerModule {}
