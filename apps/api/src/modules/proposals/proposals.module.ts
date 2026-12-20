import { Module } from '@nestjs/common';
import { TendersModule } from '../tenders/tenders.module';
import { ProposalsController, ProposalsDirectoryController } from './proposals.controller';
import { ProposalsService } from './proposals.service';

@Module({
  imports: [TendersModule],
  controllers: [ProposalsDirectoryController, ProposalsController],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
