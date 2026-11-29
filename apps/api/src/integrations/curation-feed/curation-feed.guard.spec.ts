import { UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  CurationFeedGuard,
  feedSignature,
  verifyFeedRequest,
} from './curation-feed.guard';

const API_KEY = 'test-feed-key';
const SECRET = 'test-signing-secret';
const secrets = {
  keySha256: crypto.createHash('sha256').update(API_KEY).digest('hex'),
  signingSecret: SECRET,
};
const NOW = 1_800_000_000;

function signedRequest(
  body: string,
  {
    ts = NOW,
    key = API_KEY,
    secret = SECRET,
  }: { ts?: number; key?: string; secret?: string } = {},
) {
  const timestamp = String(ts);
  return {
    headers: {
      authorization: `Bearer ${key}`,
      'x-feed-timestamp': timestamp,
      'x-feed-signature': feedSignature(secret, timestamp, body),
    },
    rawBody: body ? Buffer.from(body) : undefined,
  };
}

describe('verifyFeedRequest', () => {
  const body = JSON.stringify({ version: 1, playlists: [] });

  it('올바른 키·시각·서명이면 통과한다 (POST)', () => {
    expect(verifyFeedRequest(signedRequest(body), secrets, NOW)).toBeNull();
  });

  it('GET은 빈 body로 서명한 요청을 받는다', () => {
    expect(verifyFeedRequest(signedRequest(''), secrets, NOW)).toBeNull();
  });

  it('다른 비밀로 만든 서명은 거절한다', () => {
    const req = signedRequest(body, { secret: 'other-secret' });
    expect(verifyFeedRequest(req, secrets, NOW)).toBe('bad_signature');
  });

  it('서명 뒤 body가 바뀌면 거절한다', () => {
    const req = signedRequest(body);
    req.rawBody = Buffer.from(body.replace('[]', '[{}]'));
    expect(verifyFeedRequest(req, secrets, NOW)).toBe('bad_signature');
  });

  it('형식이 틀린 서명은 거절한다', () => {
    const req = signedRequest(body);
    req.headers['x-feed-signature'] = 'v1=xyz';
    expect(verifyFeedRequest(req, secrets, NOW)).toBe('bad_signature');
  });

  it('틀린 API 키는 거절한다', () => {
    const req = signedRequest(body, { key: 'wrong-key' });
    expect(verifyFeedRequest(req, secrets, NOW)).toBe('bad_key');
  });

  it('±300초를 넘은 타임스탬프는 만료로 거절한다', () => {
    expect(
      verifyFeedRequest(signedRequest(body, { ts: NOW - 301 }), secrets, NOW),
    ).toBe('expired');
    expect(
      verifyFeedRequest(signedRequest(body, { ts: NOW + 301 }), secrets, NOW),
    ).toBe('expired');
    expect(
      verifyFeedRequest(signedRequest(body, { ts: NOW - 300 }), secrets, NOW),
    ).toBeNull();
  });

  it('비밀값이 설정되지 않았으면 모두 거절한다', () => {
    expect(verifyFeedRequest(signedRequest(body), {}, NOW)).toBe(
      'not_configured',
    );
  });
});

describe('CurationFeedGuard', () => {
  const ctx = (req: unknown) =>
    ({ switchToHttp: () => ({ getRequest: () => req }) }) as any;

  beforeEach(() => {
    process.env.CURATION_FEED_KEY_SHA256 = secrets.keySha256;
    process.env.CURATION_FEED_SIGNING_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.CURATION_FEED_KEY_SHA256;
    delete process.env.CURATION_FEED_SIGNING_SECRET;
  });

  it('현재 시각으로 서명한 요청을 통과시킨다', () => {
    const req = signedRequest('{}', { ts: Math.floor(Date.now() / 1000) });
    expect(new CurationFeedGuard().canActivate(ctx(req))).toBe(true);
  });

  it('실패하면 이유 없이 401 { error }를 던진다', () => {
    const req = signedRequest('{}', {
      ts: Math.floor(Date.now() / 1000) - 1000,
    });
    try {
      new CurationFeedGuard().canActivate(ctx(req));
      fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(UnauthorizedException);
      expect((e as UnauthorizedException).getResponse()).toEqual({
        error: 'unauthorized',
      });
    }
  });
});
