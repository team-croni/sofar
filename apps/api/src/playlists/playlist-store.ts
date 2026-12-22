import { supabaseRest } from '../listening/supabase-rest';
import { OFFICIAL_AUTHOR, officialAccountId } from './official-account';

/**
 * 서버가 플레이리스트(playlists)와 수록곡(tracks)을 쓰는 함수 모음.
 * 관리자 편집과 외부 큐레이션 피드가 함께 쓴다. (사용자가 앱에서 만드는 것은 웹·앱이 Supabase에 직접 쓴다)
 */

export interface PlaylistTrackInput {
  /** 이미 저장된 곡이면 tracks.id (같은 행을 고쳐 가사 싱크 값을 지킨다) */
  id?: string;
  custom_title: string;
  custom_artist: string;
  youtube_video_id?: string;
}

export interface NewPlaylistInput {
  title: string;
  cover?: string | null;
  isPublic?: boolean;
  tracks: PlaylistTrackInput[];
  nowPlayingTheme?: object | null;
}

/** DB가 거절했거나 응답하지 않음 */
export class PlaylistStoreError extends Error {}
/** 저장할 수 없는 곡 목록 (관리자에게 그대로 보여 줄 문구) */
export class InvalidTracksError extends Error {}

const idList = (ids: string[]) =>
  encodeURIComponent(
    ids.map((id) => `"${id.replace(/["\\]/g, '')}"`).join(','),
  );

/** 빈 줄은 버리고, 영상이 없는 곡이 있으면 알려 준다 (tracks.youtube_video_id는 비울 수 없다) */
export function cleanTracks(tracks: PlaylistTrackInput[]): Array<{
  id?: string;
  custom_title: string;
  custom_artist: string;
  youtube_video_id: string;
}> {
  const rows = (Array.isArray(tracks) ? tracks : [])
    .map((t) => ({
      id: t?.id ? String(t.id) : undefined,
      custom_title: String(t?.custom_title || '').trim(),
      custom_artist: String(t?.custom_artist || '').trim(),
      youtube_video_id: String(t?.youtube_video_id || '').trim(),
    }))
    .filter((t) => t.custom_title || t.custom_artist);
  const missing = rows.filter((t) => !t.youtube_video_id);
  if (missing.length > 0) {
    const names = missing
      .slice(0, 3)
      .map((t) => t.custom_title || t.custom_artist)
      .join(', ');
    throw new InvalidTracksError(
      `유튜브 영상이 연결되지 않은 곡이 ${missing.length}개 있습니다: ${names}${missing.length > 3 ? ' 외' : ''}`,
    );
  }
  return rows;
}

/**
 * sofar 공식 계정으로 플레이리스트를 만들고 id를 돌려준다.
 * 곡까지 모두 저장한 뒤에 공개해서, 곡이 빈 플레이리스트가 앱에 보이지 않게 한다.
 */
export async function createOfficialPlaylist(
  input: NewPlaylistInput,
): Promise<string> {
  const tracks = cleanTracks(input.tracks);
  const userId = await officialAccountId();
  const created = await supabaseRest<Array<{ id: string }>>('playlists', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      user_id: userId,
      author: OFFICIAL_AUTHOR,
      title: input.title,
      cover_url: input.cover || null,
      is_public: false,
      ...(input.nowPlayingTheme
        ? { now_playing_theme: input.nowPlayingTheme }
        : {}),
    }),
  });
  const id = created.data?.[0]?.id;
  if (!created.ok || !id)
    throw new PlaylistStoreError(created.error || 'playlist insert failed');

  try {
    await insertTracks(id, tracks, 0);
    if (input.isPublic) await setPlaylistsPublic([id], true);
  } catch (e) {
    // 반만 저장된 플레이리스트를 남기지 않는다
    await deletePlaylists([id]).catch(() => undefined);
    throw e;
  }
  return id;
}

async function insertTracks(
  playlistId: string,
  tracks: ReturnType<typeof cleanTracks>,
  offset: number,
) {
  if (tracks.length === 0) return;
  const res = await supabaseRest('tracks', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(
      tracks.map((t, i) => ({
        playlist_id: playlistId,
        youtube_video_id: t.youtube_video_id,
        custom_title: t.custom_title,
        custom_artist: t.custom_artist,
        sequence: offset + i,
      })),
    ),
  });
  if (!res.ok) throw new PlaylistStoreError(res.error || 'track insert failed');
}

/**
 * 수록곡을 받은 목록으로 맞춘다. 이미 있던 곡(id가 같거나, id 없이 같은 영상)은 같은 행을 고치고
 * (가사 싱크 유지, 영상이 바뀌면 0으로), 새 곡을 넣은 다음 빠진 곡을 지운다. 중간에 실패해도 곡이 사라지지 않는 순서다.
 */
export async function replaceTracks(
  playlistId: string,
  input: PlaylistTrackInput[],
): Promise<void> {
  const tracks = cleanTracks(input);
  const current = await supabaseRest<
    Array<{ id: string; youtube_video_id: string; lyric_offset: number }>
  >(
    `tracks?playlist_id=eq.${encodeURIComponent(playlistId)}&select=id,youtube_video_id,lyric_offset`,
  );
  if (!current.ok)
    throw new PlaylistStoreError(current.error || 'track read failed');
  const saved = new Map((current.data || []).map((t) => [t.id, t]));

  const kept = new Set<string>();
  const given = new Set(tracks.map((t) => t.id).filter(Boolean));
  const findSaved = (t: (typeof tracks)[number]) => {
    if (t.id && saved.has(t.id))
      return kept.has(t.id) ? undefined : saved.get(t.id);
    return [...saved.values()].find(
      (r) =>
        r.youtube_video_id === t.youtube_video_id &&
        !kept.has(r.id) &&
        !given.has(r.id),
    );
  };
  const updates: Array<Record<string, unknown>> = [];
  const inserts: Array<Record<string, unknown>> = [];
  tracks.forEach((t, sequence) => {
    const row = {
      playlist_id: playlistId,
      youtube_video_id: t.youtube_video_id,
      custom_title: t.custom_title,
      custom_artist: t.custom_artist,
      sequence,
    };
    const before = findSaved(t);
    if (!before) {
      inserts.push(row);
      return;
    }
    kept.add(before.id);
    updates.push({
      ...row,
      id: before.id,
      lyric_offset:
        before.youtube_video_id === t.youtube_video_id
          ? (before.lyric_offset ?? 0)
          : 0,
    });
  });

  for (const [path, prefer, rows] of [
    [
      'tracks?on_conflict=id',
      'resolution=merge-duplicates,return=minimal',
      updates,
    ],
    ['tracks', 'return=minimal', inserts],
  ] as const) {
    if (rows.length === 0) continue;
    const res = await supabaseRest(path, {
      method: 'POST',
      headers: { Prefer: prefer },
      body: JSON.stringify(rows),
    });
    if (!res.ok) throw new PlaylistStoreError(res.error || 'track save failed');
  }

  const removed = [...saved.keys()].filter((id) => !kept.has(id));
  if (removed.length === 0) return;
  const res = await supabaseRest(
    `tracks?playlist_id=eq.${encodeURIComponent(playlistId)}&id=in.(${idList(removed)})`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
  if (!res.ok) throw new PlaylistStoreError(res.error || 'track delete failed');
}

/** 공개 여부를 바꾸고, 실제로 바뀐 id를 돌려준다 */
export async function setPlaylistsPublic(
  ids: string[],
  isPublic: boolean,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const res = await supabaseRest<Array<{ id: string }>>(
    `playlists?id=in.(${idList(ids)})&select=id`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_public: isPublic }),
    },
  );
  if (!res.ok)
    throw new PlaylistStoreError(res.error || 'playlist update failed');
  return (res.data || []).map((r) => r.id);
}

/** 플레이리스트와 수록곡을 지우고, 실제로 지운 id를 돌려준다 */
export async function deletePlaylists(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const tracks = await supabaseRest(`tracks?playlist_id=in.(${idList(ids)})`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  if (!tracks.ok)
    throw new PlaylistStoreError(tracks.error || 'track delete failed');
  const res = await supabaseRest<Array<{ id: string }>>(
    `playlists?id=in.(${idList(ids)})&select=id`,
    { method: 'DELETE', headers: { Prefer: 'return=representation' } },
  );
  if (!res.ok)
    throw new PlaylistStoreError(res.error || 'playlist delete failed');
  return (res.data || []).map((r) => r.id);
}
