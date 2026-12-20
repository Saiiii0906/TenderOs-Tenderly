import { Module } from '@nestjs/common';
import { DocumentScanService } from './document-scan.service';
import { DocumentsController } from './documents.controller';
import { MalwareScannerService } from './malware-scanner.service';

@Module({
  controllers: [DocumentsController],
  providers: [MalwareScannerService, DocumentScanService],
  exports: [DocumentScanService, MalwareScannerService],
})
export class DocumentsModule {}
