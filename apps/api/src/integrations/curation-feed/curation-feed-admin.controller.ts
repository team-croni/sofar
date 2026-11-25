import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../../admin/admin.guard';
import { CurationFeedService } from './curation-feed.service';
import {
  CATEGORY_VALUES,
  DEFAULT_FEED_SETTINGS,
  FeedSettings,
  MAX_CATEGORIES,
  parseFeedSettings,
} from './curation-feed.types';

/** 관리자 "자동화 설정" (외부 큐레이션 피드) */
@Controller('admin/curation-feed')
@UseGuards(AdminGuard)
export class CurationFeedAdminController {
  constructor(private readonly service: CurationFeedService) {}

  @Get('settings')
  async getSettings(): Promise<{
    success: boolean;
    configured: boolean;
    data: FeedSettings;
    options: {
      categoryValues: Record<string, readonly string[]>;
      maxCategories: number;
    };
    message?: string;
  }> {
    const options = {
      categoryValues: CATEGORY_VALUES,
      maxCategories: MAX_CATEGORIES,
    };
    try {
      const saved = await this.service.getSettings();
      return {
        success: true,
        configured: Boolean(saved),
        data: saved ?? DEFAULT_FEED_SETTINGS,
        options,
      };
    } catch {
      return {
        success: false,
        configured: false,
        data: DEFAULT_FEED_SETTINGS,
        options,
        message:
          '설정을 불러오지 못했습니다. supabase_curation_feed.sql 마이그레이션을 확인해 주세요.',
      };
    }
  }

  @Put('settings')
  async saveSettings(
    @Body() body: unknown,
  ): Promise<{ success: boolean; data: FeedSettings }> {
    const parsed = parseFeedSettings(body);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const data = await this.service.saveSettings(parsed.value);
    return { success: true, data };
  }
}
