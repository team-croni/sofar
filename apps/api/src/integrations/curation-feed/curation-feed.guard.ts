import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';

/** 요청 시각과 서버 시각의 허용 차이 (재전송 공격 방지) */
export const FEED_TIMESTAMP_TOLERANCE_SEC = 300;

export interface FeedAuthSecrets {
  /** API 키의 sha256 hex (원문 키는 서버에 두지 않는다) */
  keySha256: string;
  signingSecret: string;
}

export interface FeedAuthRequest {
  headers: Record<string, string | string[] | undefined>;
  rawBody?: Buffer;
}

export type FeedAuthFailure =
  'not_configured' | 'bad_key' | 'bad_timestamp' | 'expired' | 'bad_signature';

function header(req: FeedAuthRequest, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) || '';
}

/** 길이가 달라도 예외 없이 상수 시간에 가깝게 비교한다 */
function safeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    // 길이 차이로 인한 조기 반환 시간도 줄이기 위해 같은 길이끼리 한 번 비교한다
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function feedSignature(
  secret: string,
  timestamp: string,
  rawBody: Buffer | string,
): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(`${timestamp}.`);
  hmac.update(rawBody);
  return `v1=${hmac.digest('hex')}`;
}

/**
 * 외부 큐레이션 피드 요청 검증.
 * 1) Bearer 키 → sha256 → 저장된 해시와 비교
 * 2) X-Feed-Timestamp가 ±300초 이내
 * 3) X-Feed-Signature = v1=hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))
 * 성공하면 null, 실패하면 실패 이유(로그용)를 돌려준다.
 */
export function verifyFeedRequest(
  req: FeedAuthRequest,
  secrets: Partial<FeedAuthSecrets>,
  nowSec: number = Math.floor(Date.now() / 1000),
): FeedAuthFailure | null {
  const keySha256 = (secrets.keySha256 || '').trim().toLowerCase();
  const signingSecret = secrets.signingSecret || '';
  if (!/^[0-9a-f]{64}$/.test(keySha256) || !signingSecret)
    return 'not_configured';

  // 1) API 키
  const auth = header(req, 'authorization');
  const match = /^Bearer\s+(\S+)$/i.exec(auth);
  if (!match) return 'bad_key';
  const providedHash = crypto.createHash('sha256').update(match[1]).digest();
  if (!safeEqual(providedHash, Buffer.from(keySha256, 'hex'))) return 'bad_key';

  // 2) 타임스탬프
  const timestamp = header(req, 'x-feed-timestamp');
  if (!/^\d{1,12}$/.test(timestamp)) return 'bad_timestamp';
  if (Math.abs(nowSec - Number(timestamp)) > FEED_TIMESTAMP_TOLERANCE_SEC)
    return 'expired';

  // 3) 서명 (GET은 rawBody가 없으므로 빈 문자열)
  const signature = header(req, 'x-feed-signature').trim().toLowerCase();
  if (!/^v1=[0-9a-f]{64}$/.test(signature)) return 'bad_signature';
  const expected = feedSignature(
    signingSecret,
    timestamp,
    req.rawBody ?? Buffer.alloc(0),
  );
  if (!safeEqual(Buffer.from(signature), Buffer.from(expected)))
    return 'bad_signature';

  return null;
}

@Injectable()
export class CurationFeedGuard implements CanActivate {
  private readonly logger = new Logger(CurationFeedGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<FeedAuthRequest>();
    const failure = verifyFeedRequest(req, {
      keySha256: process.env.CURATION_FEED_KEY_SHA256,
      signingSecret: process.env.CURATION_FEED_SIGNING_SECRET,
    });
    if (failure) {
      if (failure === 'not_configured') {
        this.logger.warn(
          '[CurationFeed] CURATION_FEED_KEY_SHA256 / CURATION_FEED_SIGNING_SECRET is not configured. Requests are blocked.',
        );
      } else {
        this.logger.warn(`[CurationFeed] Rejected request: ${failure}`);
      }
      // 실패 이유는 응답에 자세히 알리지 않는다
      throw new UnauthorizedException({ error: 'unauthorized' });
    }
    return true;
  }
}
