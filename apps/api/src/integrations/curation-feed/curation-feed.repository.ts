import { Injectable } from '@nestjs/common';
import { supabaseRest } from '../../listening/supabase-rest';
import {
  DEFAULT_FEED_SETTINGS,
  FeedCatalog,
  FeedCategoryEntry,
  FeedRequest,
  FeedRequestOptions,
  FeedSettings,
} from './curation-feed.types';

/** 피드 발신자가 가져간 뒤 이만큼 지나도 끝나지 않은 요청은 다시 내준다 */
const REQUEST_CLAIM_TTL_MS = 30 * 60_000;

/** curated_playlists에서 피드 갱신에 필요한 열 */
export interface FeedPlaylistRow {
  id: string;
  title: string;
  cover: string;
  is_active: boolean;
  external_revision: string | null;
  external_meta: {
    title?: string;
    cover?: string;
    skipped?: unknown[];
  } | null;
}

interface RequestRow {
  id: string;
  category_key: string;
  options?: FeedRequestOptions | null;
  status: FeedRequest['status'];
  playlist_id: string | null;
  reason: string | null;
  created_at: string;
  claimed_at: string | null;
  finished_at: string | null;
}

const toRequest = (r: RequestRow): FeedRequest => ({
  id: r.id,
  key: r.category_key,
  options: r.options ?? {},
  status: r.status,
  playlistId: r.playlist_id,
  reason: r.reason,
  createdAt: r.created_at,
  claimedAt: r.claimed_at,
  finishedAt: r.finished_at,
});

interface SettingsRow {
  enabled: boolean;
  auto_publish: boolean;
  track_count: number;
  min_tracks: number;
  max_per_artist: number;
  require_verified: boolean;
  categories: FeedCategoryEntry[] | null;
  /** supabase_curation_feed.sql 5단계 이전 DB에는 없다 */
  publish_enabled?: boolean;
  publish_per_day?: number;
  publish_explore?: boolean;
  updated_at?: string;
}

interface CatalogRow {
  entries: FeedCatalog['entries'] | null;
  basis: FeedCatalog['basis'] | null;
  generated_at: string;
  received_at: string;
}

function toSettings(row: SettingsRow): FeedSettings {
  return {
    enabled: row.enabled,
    autoPublish: row.auto_publish,
    trackCount: row.track_count,
    minTracks: row.min_tracks,
    maxPerArtist: row.max_per_artist,
    requireVerified: row.require_verified,
    categories: Array.isArray(row.categories) ? row.categories : [],
    publishEnabled: row.publish_enabled ?? DEFAULT_FEED_SETTINGS.publishEnabled,
    publishPerDay: row.publish_per_day ?? DEFAULT_FEED_SETTINGS.publishPerDay,
    publishExplore: row.publish_explore ?? DEFAULT_FEED_SETTINGS.publishExplore,
  };
}

export class FeedStorageError extends Error {}

/** PostgREST in.(…) 필터 값 (따옴표로 감싸 쉼표·괄호가 든 id도 안전하게) */
function idList(ids: string[]): string {
  return encodeURIComponent(
    ids.map((id) => `"${id.replace(/["\\]/g, '')}"`).join(','),
  );
}

/** 외부 큐레이션 피드 저장소 (Supabase REST, service role) */
@Injectable()
export class CurationFeedRepository {
  /** 설정 행. 아직 저장한 적이 없으면 null */
  async getSettings(): Promise<FeedSettings | null> {
    const res = await supabaseRest<SettingsRow[]>(
      'curation_feed_settings?id=eq.true&select=*',
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'settings read failed');
    const row = res.data?.[0];
    return row ? toSettings(row) : null;
  }

  async saveSettings(s: FeedSettings): Promise<FeedSettings> {
    const res = await supabaseRest<SettingsRow[]>('curation_feed_settings', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        id: true,
        enabled: s.enabled,
        auto_publish: s.autoPublish,
        track_count: s.trackCount,
        min_tracks: s.minTracks,
        max_per_artist: s.maxPerArtist,
        require_verified: s.requireVerified,
        categories: s.categories,
        publish_enabled: s.publishEnabled,
        publish_per_day: s.publishPerDay,
        publish_explore: s.publishExplore,
        updated_at: new Date().toISOString(),
      }),
    });
    const row = res.data?.[0];
    if (!res.ok || !row)
      throw new FeedStorageError(res.error || 'settings save failed');
    return toSettings(row);
  }

  async findByExternalId(externalId: string): Promise<FeedPlaylistRow | null> {
    const res = await supabaseRest<FeedPlaylistRow[]>(
      `curated_playlists?external_id=eq.${encodeURIComponent(externalId)}&select=id,title,cover,is_active,external_revision,external_meta`,
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'playlist read failed');
    return res.data?.[0] ?? null;
  }

  async insertPlaylist(row: Record<string, unknown>): Promise<string> {
    const res = await supabaseRest<Array<{ id: string }>>('curated_playlists', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(row),
    });
    const id = res.data?.[0]?.id;
    if (!res.ok || !id)
      throw new FeedStorageError(res.error || 'playlist insert failed');
    return id;
  }

  async updatePlaylist(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    const res = await supabaseRest(
      `curated_playlists?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(patch),
      },
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'playlist update failed');
  }

  /** 피드 플레이리스트 여러 개를 한 번에 바꾼다 (피드로 받은 것만). 바뀐 id 목록을 돌려준다 */
  async updateFeedPlaylists(
    ids: string[],
    patch: Record<string, unknown>,
  ): Promise<string[]> {
    if (ids.length === 0) return [];
    const res = await supabaseRest<Array<{ id: string }>>(
      `curated_playlists?source=eq.curation_feed&id=in.(${idList(ids)})&select=id`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      },
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'playlist update failed');
    return (res.data || []).map((r) => r.id);
  }

  /** 피드 플레이리스트를 지운다 (피드로 받은 것만). 지운 행의 id와 external_id를 돌려준다 */
  async deleteFeedPlaylists(
    ids: string[],
  ): Promise<Array<{ id: string; external_id: string | null }>> {
    if (ids.length === 0) return [];
    const res = await supabaseRest<
      Array<{ id: string; external_id: string | null }>
    >(
      `curated_playlists?source=eq.curation_feed&id=in.(${idList(ids)})&select=id,external_id`,
      { method: 'DELETE', headers: { Prefer: 'return=representation' } },
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'playlist delete failed');
    return res.data || [];
  }

  /** 발신자가 마지막으로 보낸 추천 조합 목록. 아직 받은 적이 없으면 null */
  async getCatalog(): Promise<FeedCatalog | null> {
    const res = await supabaseRest<CatalogRow[]>(
      'curation_feed_catalog?id=eq.true&select=entries,basis,generated_at,received_at',
    );
    if (!res.ok) throw new FeedStorageError(res.error || 'catalog read failed');
    const row = res.data?.[0];
    if (!row) return null;
    return {
      generatedAt: row.generated_at,
      receivedAt: row.received_at,
      basis: row.basis ?? {},
      entries: Array.isArray(row.entries) ? row.entries : [],
    };
  }

  async saveCatalog(c: FeedCatalog): Promise<void> {
    const res = await supabaseRest('curation_feed_catalog', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: true,
        entries: c.entries,
        basis: c.basis,
        generated_at: c.generatedAt,
        received_at: c.receivedAt,
      }),
    });
    if (!res.ok) throw new FeedStorageError(res.error || 'catalog save failed');
  }

  // ───────── 관리자 "만들기" 요청 ─────────

  /** 키마다 요청 하나. 세부 조건이 있으면 모든 요청에 같이 붙인다 */
  async createRequests(
    keys: string[],
    options: FeedRequestOptions = {},
  ): Promise<FeedRequest[]> {
    // 조건이 없으면 options 열을 보내지 않는다 (열을 추가하기 전 DB에서도 기존 요청은 그대로 된다)
    const extra = Object.keys(options).length ? { options } : {};
    const res = await supabaseRest<RequestRow[]>('curation_feed_requests', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(keys.map((k) => ({ category_key: k, ...extra }))),
    });
    if (!res.ok || !res.data)
      throw new FeedStorageError(res.error || 'request create failed');
    return res.data.map(toRequest);
  }

  async listRequests(limit = 30): Promise<FeedRequest[]> {
    const res = await supabaseRest<RequestRow[]>(
      `curation_feed_requests?order=created_at.desc&limit=${limit}&select=*`,
    );
    if (!res.ok) throw new FeedStorageError(res.error || 'request read failed');
    return (res.data || []).map(toRequest);
  }

  /**
   * 피드 발신자가 처리할 요청을 가져간다: 대기 중이거나, 가져간 지 오래됐는데 끝나지 않은 것.
   * 가져간 것은 claimed로 바꿔 다음 조회에서 다시 나가지 않게 한다.
   */
  async claimRequests(limit = 10): Promise<FeedRequest[]> {
    const stale = new Date(Date.now() - REQUEST_CLAIM_TTL_MS).toISOString();
    const res = await supabaseRest<RequestRow[]>(
      `curation_feed_requests?or=(status.eq.pending,and(status.eq.claimed,claimed_at.lt.${encodeURIComponent(stale)}))&order=created_at.asc&limit=${limit}&select=*`,
    );
    if (!res.ok) throw new FeedStorageError(res.error || 'request read failed');
    const rows = res.data || [];
    if (rows.length === 0) return [];
    const upd = await supabaseRest<RequestRow[]>(
      `curation_feed_requests?id=in.(${idList(rows.map((r) => r.id))})`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          status: 'claimed',
          claimed_at: new Date().toISOString(),
        }),
      },
    );
    if (!upd.ok)
      throw new FeedStorageError(upd.error || 'request claim failed');
    return (upd.data || []).map(toRequest);
  }

  /** 요청 상태 변경 (끝났으면 finished_at도 남긴다) */
  async updateRequest(
    id: string,
    patch: {
      status: FeedRequest['status'];
      playlistId?: string | null;
      reason?: string | null;
    },
  ): Promise<void> {
    const done = patch.status === 'done' || patch.status === 'failed';
    const res = await supabaseRest(
      `curation_feed_requests?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: patch.status,
          ...(patch.playlistId !== undefined
            ? { playlist_id: patch.playlistId }
            : {}),
          ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
          finished_at: done ? new Date().toISOString() : null,
          ...(patch.status === 'pending' ? { claimed_at: null } : {}),
        }),
      },
    );
    if (!res.ok)
      throw new FeedStorageError(res.error || 'request update failed');
  }
}
