import { Global, Module } from '@nestjs/common';
import { MailService } from './mail/mail.service';
import { OutboxService } from './outbox/outbox.service';
import { PrismaService } from './prisma/prisma.service';
import { S3StorageService } from './storage/s3-storage.service';
import { TransactionService } from './transactions/transaction.service';

@Global()
@Module({
  providers: [PrismaService, TransactionService, OutboxService, S3StorageService, MailService],
  exports: [PrismaService, TransactionService, OutboxService, S3StorageService, MailService],
})
export class InfrastructureModule {}
