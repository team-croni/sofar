import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { CurationFeedGuard } from './curation-feed.guard';
import { CurationFeedService } from './curation-feed.service';
import {
  FeedResult,
  FeedSettings,
  parseFeedPayload,
} from './curation-feed.types';

/** 외부 큐레이션 피드 수신 엔드포인트 (서명 검증 가드 사용, AdminGuard 아님) */
@Controller('integrations/curation-feed')
@UseGuards(CurationFeedGuard)
export class CurationFeedController {
  private readonly logger = new Logger(CurationFeedController.name);

  constructor(private readonly service: CurationFeedService) {}

  /** 자동화 설정. 아직 저장한 적이 없으면 404 → 발신자는 기본값 사용 */
  @Get('config')
  async getConfig(): Promise<{ config: FeedSettings }> {
    let settings: FeedSettings | null;
    try {
      settings = await this.service.getSettings();
    } catch (e: any) {
      this.logger.error(
        `[CurationFeed] Config read failed: ${e?.message || e}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    if (!settings) throw new NotFoundException({ error: 'not configured' });
    return { config: settings };
  }

  /** 플레이리스트 묶음 수신 (생성 또는 갱신). 일부 실패해도 200 */
  @Post('playlists')
  @HttpCode(HttpStatus.OK)
  async receivePlaylists(
    @Req() req: { rawBody?: Buffer },
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<FeedResult> {
    const parsed = parseFeedPayload(body);
    if ('error' in parsed)
      throw new BadRequestException({ error: parsed.error });

    // Idempotency-Key는 원문 body의 sha256이다. 실제 body와 맞을 때만 캐시 키로 쓴다
    let key: string | null = null;
    const provided = (idempotencyKey || '').trim().toLowerCase();
    if (provided && req.rawBody) {
      const bodyHash = crypto
        .createHash('sha256')
        .update(req.rawBody)
        .digest('hex');
      if (provided === bodyHash) key = provided;
    }

    try {
      return await this.service.receiveIdempotent(key, parsed.value);
    } catch (e: any) {
      this.logger.error(`[CurationFeed] Receive failed: ${e?.message || e}`);
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }
}
