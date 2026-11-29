import { Module } from '@nestjs/common';
import { ChartModule } from '../chart/chart.module';
import { CurationFeedController } from './curation-feed/curation-feed.controller';
import { CurationFeedAdminController } from './curation-feed/curation-feed-admin.controller';
import { CurationFeedGuard } from './curation-feed/curation-feed.guard';
import { CurationFeedRepository } from './curation-feed/curation-feed.repository';
import { CurationFeedService } from './curation-feed/curation-feed.service';

/** 외부 연동 (외부 큐레이션 피드) */
@Module({
  imports: [ChartModule],
  controllers: [CurationFeedController, CurationFeedAdminController],
  providers: [CurationFeedService, CurationFeedRepository, CurationFeedGuard],
})
export class IntegrationsModule {}
