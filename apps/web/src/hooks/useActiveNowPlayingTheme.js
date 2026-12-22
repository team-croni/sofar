import { useMemo, useSyncExternalStore } from 'react';
import { useAudio } from '../contexts/AudioContext';
import { usePlaylistsQuery } from './usePlaylists';
import { getPlaylistTheme, normalizeTheme, subscribeThemes, getThemesVersion } from '../utils/nowPlayingTheme';

/**
 * 현재 재생 중인 플레이리스트의 Now Playing 테마를 반환합니다.
 * - 내 플레이리스트: 내 플레이리스트 행(또는 로컬 사본)의 테마
 * - 공유 플레이리스트: 재생할 때 받은 플레이리스트에 테마가 들어 있으면 그 테마 (만든 사람이나 관리자가 정한 값)
 * - 그 밖의 출처(차트, 대기열 등)는 기본 테마
 */
export function useActiveNowPlayingTheme() {
  const { playingSource } = useAudio();
  const { data: playlists } = usePlaylistsQuery();
  // 로컬 테마 사본이 바뀌면 다시 계산 (DB 행이 그대로여도 즉시 반영)
  const themesVersion = useSyncExternalStore(subscribeThemes, getThemesVersion, getThemesVersion);

  return useMemo(() => {
    if (playingSource?.type === 'shared') {
      const data = playingSource.data;
      const saved = data?.now_playing_theme;
      if (saved && typeof saved === 'object') {
        return { theme: normalizeTheme(saved), playlist: data };
      }
      return { theme: normalizeTheme(null), playlist: null };
    }
    if (playingSource?.type !== 'my' || !playingSource.playlistId) {
      return { theme: normalizeTheme(null), playlist: null };
    }
    const playlist = (playlists || []).find((pl) => pl.id === playingSource.playlistId) || null;
    return { theme: getPlaylistTheme(playlist), playlist };
  }, [playingSource, playlists, themesVersion]);
}
