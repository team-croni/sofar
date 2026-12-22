import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import * as crypto from 'crypto';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { ChartService } from '../src/chart/chart.service';
import { CurationFeedRepository } from '../src/integrations/curation-feed/curation-feed.repository';
import { feedSignature } from '../src/integrations/curation-feed/curation-feed.guard';

const API_KEY = 'e2e-feed-key';
const SECRET = 'e2e-signing-secret';

describe('Curation feed (e2e)', () => {
  let app: NestExpressApplication;
  const repo = {
    getSettings: jest.fn().mockResolvedValue(null),
    saveSettings: jest.fn(),
    findRecord: jest.fn().mockResolvedValue(null),
    insertRecord: jest.fn(),
    createPlaylist: jest.fn(async () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  };

  beforeAll(async () => {
    process.env.CURATION_FEED_KEY_SHA256 = crypto
      .createHash('sha256')
      .update(API_KEY)
      .digest('hex');
    process.env.CURATION_FEED_SIGNING_SECRET = SECRET;

    const moduleRef = await Test.createTestingModule({
      imports: [IntegrationsModule],
    })
      .overrideProvider(ChartService)
      .useValue({
        matchOriginalTrack: async ({
          searchQuery,
        }: {
          searchQuery: string;
        }) => ({
          youtube_video_id: `vid-${searchQuery}`,
          durationSec: 200,
        }),
      })
      .overrideProvider(CurationFeedRepository)
      .useValue(repo)
      .compile();

    // main.ts와 같은 설정
    app = moduleRef.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    app.useBodyParser('json', { limit: '2mb' });
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.CURATION_FEED_KEY_SHA256;
    delete process.env.CURATION_FEED_SIGNING_SECRET;
  });

  const signed = (body: string) => {
    const ts = String(Math.floor(Date.now() / 1000));
    return {
      Authorization: `Bearer ${API_KEY}`,
      'X-Feed-Timestamp': ts,
      'X-Feed-Signature': feedSignature(SECRET, ts, body),
    };
  };

  const bigPayload = () => ({
    version: 1,
    generatedAt: new Date().toISOString(),
    playlists: Array.from({ length: 30 }, (_, p) => ({
      externalId: `cf:genre:test${p}`,
      revision: 'r1',
      category: 'genre',
      categoryKey: 'genre:hiphop',
      title: `Playlist ${p}`,
      tracks: Array.from({ length: 20 }, (_, i) => ({
        position: i + 1,
        artist: `Artist ${p}-${i}`,
        title: `Song ${p}-${i}`,
        catalog: {
          artist: 'A',
          title: 'B',
          itunesTrackId: 1,
          releaseYear: 2014,
        },
        durationSec: 200,
        artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg',
        searchQuery: `Artist ${p}-${i} Song ${p}-${i}`,
        tags: [{ type: 'genre', value: 'hiphop', confidence: 0.85 }],
      })),
    })),
  });

  it('GET /config: 서명이 맞고 설정이 없으면 404', async () => {
    await request(app.getHttpServer())
      .get('/api/integrations/curation-feed/config')
      .set(signed(''))
      .expect(404)
      .expect({ error: 'not configured' });
  });

  it('GET /config: 서명이 없으면 401 { error }', async () => {
    await request(app.getHttpServer())
      .get('/api/integrations/curation-feed/config')
      .expect(401)
      .expect({ error: 'unauthorized' });
  });

  it('POST /playlists: 100kb가 넘는 묶음도 rawBody로 서명을 검증하고 202로 받는다', async () => {
    const body = JSON.stringify(bigPayload());
    expect(body.length).toBeGreaterThan(100 * 1024);
    const res = await request(app.getHttpServer())
      .post('/api/integrations/curation-feed/playlists')
      .set(signed(body))
      .set('Content-Type', 'application/json')
      .set(
        'Idempotency-Key',
        crypto.createHash('sha256').update(body).digest('hex'),
      )
      .send(body)
      .expect(202);
    // 명세 v2: 받으면 바로 202로 답하고 백그라운드에서 처리한다
    expect(res.body).toEqual({ status: 'queued', queued: 30 });

    // 같은 Idempotency-Key로 다시 보내면 중복으로 처리하지 않는다
    const again = await request(app.getHttpServer())
      .post('/api/integrations/curation-feed/playlists')
      .set(signed(body))
      .set('Content-Type', 'application/json')
      .set(
        'Idempotency-Key',
        crypto.createHash('sha256').update(body).digest('hex'),
      )
      .send(body)
      .expect(202);
    expect(again.body.status).toBe('duplicate');
  });

  it('POST /playlists: 서명 후 body가 바뀌면 401', async () => {
    const body = JSON.stringify({ version: 1, playlists: [] });
    await request(app.getHttpServer())
      .post('/api/integrations/curation-feed/playlists')
      .set(signed(body))
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ version: 1, playlists: [], x: 1 }))
      .expect(401);
  });

  it('POST /playlists: 형식이 틀리면 400 { error }', async () => {
    const body = JSON.stringify({ version: 2, playlists: [] });
    const res = await request(app.getHttpServer())
      .post('/api/integrations/curation-feed/playlists')
      .set(signed(body))
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(400);
    expect(res.body).toEqual({ error: 'unsupported version' });
  });
});
