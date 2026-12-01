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
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { CurationFeedGuard } from './curation-feed.guard';
import { CurationFeedService } from './curation-feed.service';
import {
  FeedRequestOptions,
  FeedSettings,
  parseFeedCatalog,
  parseFeedPayload,
  UUID_RE,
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

  /**
   * 플레이리스트 묶음 수신. 줄을 세우고 바로 202로 답한다.
   * 생성·갱신은 뒤에서 차례로 처리하고, 결과는 관리자 자동화 설정에서 본다.
   */
  @Post('playlists')
  @HttpCode(HttpStatus.ACCEPTED)
  receivePlaylists(
    @Req() req: { rawBody?: Buffer },
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): { status: 'queued' | 'duplicate'; queued: number } {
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

    const { queued, duplicate } = this.service.enqueue(key, parsed.value);
    return { status: duplicate ? 'duplicate' : 'queued', queued };
  }

  /** 지금 만들 수 있는 추천 조합 목록 수신. 매번 통째로 바꾼다 */
  @Post('catalog')
  @HttpCode(HttpStatus.OK)
  async receiveCatalog(@Body() body: unknown): Promise<{ received: number }> {
    const parsed = parseFeedCatalog(body);
    if ('error' in parsed)
      throw new BadRequestException({ error: parsed.error });
    try {
      return await this.service.saveCatalog(parsed.value);
    } catch (e: any) {
      this.logger.error(
        `[CurationFeed] Catalog save failed: ${e?.message || e}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }

  /** 관리자 "만들기" 요청 중 처리할 것을 가져간다 (가져간 것은 claimed가 된다) */
  @Get('requests')
  async claimRequests(): Promise<{
    requests: Array<{ id: string; key: string; options?: FeedRequestOptions }>;
  }> {
    try {
      const rows = await this.service.claimRequests();
      return {
        requests: rows.map((r) => ({
          id: r.id,
          key: r.key,
          ...(Object.keys(r.options ?? {}).length
            ? { options: r.options }
            : {}),
        })),
      };
    } catch (e: any) {
      this.logger.error(
        `[CurationFeed] Request claim failed: ${e?.message || e}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }

  /** 피드 발신자가 만들 수 없었던 요청 (곡 부족 등) */
  @Post('requests/:id/fail')
  @HttpCode(HttpStatus.OK)
  async failRequest(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    if (!UUID_RE.test(id)) throw new BadRequestException({ error: 'bad id' });
    const reason =
      body && typeof (body as any).reason === 'string'
        ? (body as any).reason
        : 'not built';
    await this.service.failRequest(id, reason);
    return { ok: true };
  }
}
