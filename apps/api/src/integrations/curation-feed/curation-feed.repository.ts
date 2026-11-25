import { Injectable } from '@nestjs/common';
import { supabaseRest } from '../../listening/supabase-rest';
import { FeedCategoryEntry, FeedSettings } from './curation-feed.types';

/** curated_playlists에서 피드 갱신에 필요한 열 */
export interface FeedPlaylistRow {
  id: string;
  title: string;
  cover: string;
  is_active: boolean;
  external_revision: string | null;
  external_meta: { title?: string; cover?: string; skipped?: unknown[] } | null;
}

interface SettingsRow {
  enabled: boolean;
  auto_publish: boolean;
  track_count: number;
  min_tracks: number;
  max_per_artist: number;
  require_verified: boolean;
  categories: FeedCategoryEntry[] | null;
  updated_at?: string;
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
  };
}

export class FeedStorageError extends Error {}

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
}
