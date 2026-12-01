import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../../admin/admin.guard';
import { CurationFeedService, FeedBulkAction } from './curation-feed.service';
import {
  CATEGORY_VALUES,
  DEFAULT_FEED_SETTINGS,
  FeedCatalog,
  FeedRequest,
  FeedRunStatus,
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
    /** 발신자가 마지막으로 보낸 추천 조합 목록 (없거나 읽지 못하면 null) */
    catalog: FeedCatalog | null;
    /** 받은 플레이리스트 묶음의 백그라운드 처리 상태 */
    run: FeedRunStatus;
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
    // 목록은 보조 정보라 읽지 못해도 설정 화면은 연다
    const catalog = await this.service.getCatalog().catch(() => null);
    try {
      const saved = await this.service.getSettings();
      return {
        success: true,
        configured: Boolean(saved),
        data: saved ?? DEFAULT_FEED_SETTINGS,
        catalog,
        run: this.service.getRunStatus(),
        options,
      };
    } catch {
      return {
        success: false,
        configured: false,
        data: DEFAULT_FEED_SETTINGS,
        catalog,
        run: this.service.getRunStatus(),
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

  /** 외부 피드 플레이리스트 일괄 게시·삭제(카테고리도 해제). body: { ids: string[] } */
  @Post('playlists/:action')
  @HttpCode(HttpStatus.OK)
  async bulk(
    @Param('action') action: string,
    @Body() body: unknown,
  ): Promise<{
    success: boolean;
    updated: string[];
    removedCategories: string[];
  }> {
    if (!['publish', 'remove'].includes(action))
      throw new BadRequestException('알 수 없는 작업입니다.');
    const ids =
      body && typeof body === 'object' && Array.isArray((body as any).ids)
        ? ((body as any).ids as unknown[])
        : null;
    if (
      !ids ||
      ids.length === 0 ||
      ids.length > 100 ||
      !ids.every((id) => typeof id === 'string' && /^[\w-]{1,120}$/.test(id))
    )
      throw new BadRequestException(
        'ids는 1–100개의 플레이리스트 id여야 합니다.',
      );
    const result = await this.service.bulkUpdate(
      action as FeedBulkAction,
      ids as string[],
    );
    return { success: true, ...result };
  }

  /**
   * 바로 만들기: 태그(또는 조합)마다 새 플레이리스트 한 편을 요청한다.
   * body: { keys: string[], options?: FeedRequestOptions } — options는 모든 키에 같이 적용된다.
   */
  @Post('requests')
  async createRequests(
    @Body() body: unknown,
  ): Promise<{ success: boolean; data: FeedRequest[] }> {
    const keys =
      body && typeof body === 'object' && Array.isArray((body as any).keys)
        ? ((body as any).keys as unknown[])
        : [];
    try {
      const options =
        body && typeof body === 'object' ? (body as any).options : undefined;
      return {
        success: true,
        data: await this.service.createRequests(keys, options),
      };
    } catch (e: any) {
      throw new BadRequestException(e?.message || '요청을 만들지 못했습니다.');
    }
  }

  /** 최근 요청과 상태 */
  @Get('requests')
  async listRequests(): Promise<{ success: boolean; data: FeedRequest[] }> {
    try {
      return { success: true, data: await this.service.listRequests() };
    } catch {
      return { success: false, data: [] };
    }
  }

  /** 제목을 정해 게시한다. body: { title: string } */
  @Post('playlists/:id/publish')
  @HttpCode(HttpStatus.OK)
  async publishWithTitle(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ success: boolean }> {
    const title =
      body && typeof (body as any).title === 'string'
        ? ((body as any).title as string).trim()
        : '';
    if (!/^[\w-]{1,120}$/.test(id) || !title || title.length > 100)
      throw new BadRequestException('제목은 1–100자여야 합니다.');
    const ok = await this.service.publishWithTitle(id, title);
    if (!ok)
      throw new BadRequestException('피드 플레이리스트를 찾지 못했습니다.');
    return { success: true };
  }
}
