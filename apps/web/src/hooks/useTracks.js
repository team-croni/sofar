import { getPlaylistAuthorName } from './useSettings';
import { useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../contexts/AuthContext';
import { useAuth } from '../contexts/AuthContext';
import { useAudio } from '../contexts/AudioContext';
import { searchYoutube } from '../utils/youtube';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/** 유튜브 영상 ID(11자)만 저장한다. iTunes 검색 결과 ID(itunes-…) 같은 값은 빈 값으로 저장해 재생할 때 다시 매칭되게 한다. */
const toYoutubeId = (...candidates) =>
  candidates.find((v) => typeof v === 'string' && YOUTUBE_ID_REGEX.test(v)) || '';

export function usePlaylistTracksQuery(playlistId) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['tracks', playlistId, user?.id || 'guest'],
    initialData: () => {
      if (!playlistId) return undefined;
      if (user && !user.isGuest) return undefined;
      try {
        const localTr = localStorage.getItem('sofar_tracks');
        if (!localTr) return undefined;
        const parsed = JSON.parse(localTr);
        const filtered = parsed.filter(t => t.playlist_id === playlistId);
        return filtered.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
      } catch (e) {
        return undefined;
      }
    },
    queryFn: async () => {
      if (!playlistId) return [];

      if (user && !user.isGuest && supabase) {
        if (!UUID_REGEX.test(playlistId)) {
          return [];
        }
        const { data, error } = await supabase
          .from('tracks')
          .select('*')
          .eq('playlist_id', playlistId)
          .order('sequence', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });
        if (error) throw error;
        return data || [];
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        if (localTr) {
          const parsed = JSON.parse(localTr);
          const filtered = parsed.filter(t => t.playlist_id === playlistId);
          return filtered.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
        }
        return [];
      }
    },
    enabled: !!playlistId,
    staleTime: 1000 * 60 * 5,
  });
}

export function useAddTrackMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (trackData) => {
      let { playlistId, videoId, title, artist, sequence, durationSec, duration } = trackData;
      videoId = toYoutubeId(videoId);
      const validDuration = typeof durationSec === 'number' && durationSec > 0 
        ? durationSec 
        : (typeof duration === 'number' && duration > 0 ? duration : 0);

      if (user && !user.isGuest && supabase) {
        let validPlaylistId = playlistId;

        // 만약 playlistId가 유효한 UUID가 아니라면 (예: 게스트 sample-pl 등이 넘어온 경우)
        if (!UUID_REGEX.test(validPlaylistId)) {
          const { data: userPlaylists } = await supabase
            .from('playlists')
            .select('id, title')
            .eq('user_id', user.id)
            .order('created_at', { ascending: true })
            .limit(1);

          if (userPlaylists && userPlaylists.length > 0) {
            validPlaylistId = userPlaylists[0].id;
          } else {
            const authorName = getPlaylistAuthorName(user, '나의 플레이리스트');
            const { data: newPl, error: plErr } = await supabase
              .from('playlists')
              .insert({
                user_id: user.id,
                title: '내 플레이리스트',
                author: authorName
              })
              .select()
              .single();
            if (plErr) throw plErr;
            validPlaylistId = newPl.id;
          }
          queryClient.invalidateQueries({ queryKey: ['playlists'] });
        }

        if (videoId) {
          const { data: dupCheck } = await supabase
            .from('tracks')
            .select('id')
            .eq('playlist_id', validPlaylistId)
            .eq('youtube_video_id', videoId)
            .limit(1);

          if (dupCheck && dupCheck.length > 0) {
            const err = new Error('ALREADY_EXISTS');
            err.code = 'ALREADY_EXISTS';
            throw err;
          }
        }

        const cleanSequence = typeof sequence === 'number' && !isNaN(sequence) ? sequence : 0;

        const insertPayload = {
          playlist_id: validPlaylistId,
          youtube_video_id: videoId || '',
          custom_title: title || '알 수 없는 곡',
          custom_artist: artist || '알 수 없는 아티스트',
          sequence: cleanSequence,
        };

        const { data, error } = await supabase
          .from('tracks')
          .insert(insertPayload)
          .select()
          .single();
        if (error) {
          if (error.code === '23505') {
            const err = new Error('ALREADY_EXISTS');
            err.code = 'ALREADY_EXISTS';
            throw err;
          }
          throw error;
        }
        return data;
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        const tracks = localTr ? JSON.parse(localTr) : [];

        const isDuplicate = tracks.some(t => 
          t.playlist_id === playlistId && 
          ((videoId && t.youtube_video_id === videoId) || 
           (t.custom_title === title && t.custom_artist === artist))
        );
        if (isDuplicate) {
          const err = new Error('ALREADY_EXISTS');
          err.code = 'ALREADY_EXISTS';
          throw err;
        }

        const newTrack = {
          id: `tr-${Date.now()}-${Math.random()}`,
          playlist_id: playlistId,
          youtube_video_id: videoId || '',
          custom_title: title || '알 수 없는 곡',
          custom_artist: artist || '알 수 없는 아티스트',
          durationSec: validDuration,
          duration: validDuration,
          sequence: typeof sequence === 'number' && !isNaN(sequence) 
            ? sequence 
            : tracks.filter(t => t.playlist_id === playlistId).length,
          created_at: new Date().toISOString()
        };
        const updated = [...tracks, newTrack];
        localStorage.setItem('sofar_tracks', JSON.stringify(updated));
        return newTrack;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tracks'] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

export function useAddTracksMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ playlistId, tracks, targetIndex }) => {
      if (!tracks || tracks.length === 0) return { inserted: [], skippedCount: 0 };

      // 0. 각 트랙의 videoId 사전 확보 (비어있는 경우 검색 쿼리로 병렬 매칭하여 동일 빈 문자열 충돌 방지)
      const resolvedTracks = await Promise.all(
        tracks.map(async (t) => {
          let videoId = (typeof t.youtube_video_id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(t.youtube_video_id) ? t.youtube_video_id : '')
            || (typeof t.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(t.videoId) ? t.videoId : '')
            || (typeof t.id === 'string' && !t.id.startsWith('tr-') && /^[a-zA-Z0-9_-]{11}$/.test(t.id) ? t.id : '');

          const title = t.custom_title || t.title || t.name || t.trackName || '';
          const artist = t.custom_artist || t.artist || t.artistName || t.singer || '';
          const durationSec = t.durationSec || t.duration || 0;

          if (!videoId) {
            const query = t.searchQuery || `${title} ${artist}`.trim();
            if (query) {
              try {
                const results = await searchYoutube(query, durationSec);
                if (results && results.length > 0) {
                  const candidateId = results[0].youtube_video_id || results[0].id || '';
                  if (typeof candidateId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(candidateId)) {
                    videoId = candidateId;
                  }
                }
              } catch (e) {
                console.warn('YouTube search failed for track:', title, e);
              }
            }
          }

          return {
            ...t,
            custom_title: title || t.custom_title || t.title || '알 수 없는 곡',
            custom_artist: artist || t.custom_artist || t.artist || '알 수 없는 아티스트',
            youtube_video_id: videoId || '',
            durationSec,
          };
        })
      );

      if (user && !user.isGuest && supabase && UUID_REGEX.test(playlistId)) {
        // 1. 단일 쿼리로 대상 플레이리스트의 기존 트랙 목록 조회 (유튜브 ID + 제목/가수 복합 키)
        const { data: existingData } = await supabase
          .from('tracks')
          .select('*')
          .eq('playlist_id', playlistId)
          .order('sequence', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });

        const existingTracks = existingData || [];
        const existingVideoSet = new Set(
          existingTracks.map(t => t.youtube_video_id).filter(Boolean)
        );
        const existingTitleArtistSet = new Set(
          existingTracks.map(t => `${(t.custom_title || '').trim().toLowerCase()}::${(t.custom_artist || '').trim().toLowerCase()}`)
        );

        // 들어오는 일괄 tracks 내부의 중복도 함께 필터링
        const seenInBatchVideo = new Set();
        const seenInBatchTitleArtist = new Set();

        const nonDuplicates = resolvedTracks.filter(t => {
          const vId = t.youtube_video_id || t.videoId;
          const title = (t.custom_title || t.title || '').trim().toLowerCase();
          const artist = (t.custom_artist || t.artist || '').trim().toLowerCase();
          const titleArtistKey = `${title}::${artist}`;

          if (vId && existingVideoSet.has(vId)) return false;
          if (title && artist && existingTitleArtistSet.has(titleArtistKey)) return false;

          if (vId && seenInBatchVideo.has(vId)) return false;
          if (title && artist && seenInBatchTitleArtist.has(titleArtistKey)) return false;

          if (vId) seenInBatchVideo.add(vId);
          if (title && artist) seenInBatchTitleArtist.add(titleArtistKey);
          return true;
        });

        if (nonDuplicates.length === 0) {
          return { inserted: [], skippedCount: tracks.length };
        }

        const isTargetedInsert = typeof targetIndex === 'number' && targetIndex >= 0 && targetIndex < existingTracks.length;
        const baseSeq = isTargetedInsert 
          ? targetIndex 
          : (existingTracks.length > 0 ? (existingTracks[existingTracks.length - 1].sequence ?? (existingTracks.length - 1)) + 1 : 0);

        const insertPayloads = nonDuplicates.map((t, idx) => ({
          playlist_id: playlistId,
          youtube_video_id: toYoutubeId(t.youtube_video_id, t.videoId),
          custom_title: t.custom_title || t.title || '알 수 없는 곡',
          custom_artist: t.custom_artist || t.artist || '알 수 없는 아티스트',
          sequence: baseSeq + idx,
        }));

        const insertedList = [];
        let skippedInInsert = 0;

        // 속도를 위해 먼저 일괄 삽입 시도
        const { data: batchData, error: batchErr } = await supabase
          .from('tracks')
          .insert(insertPayloads)
          .select();

        if (!batchErr && batchData) {
          insertedList.push(...batchData);
        } else {
          // 일괄 삽입 중 일부 충돌 발생 시 개별 삽입으로 fallback 하여 중복이 아닌 나머지 곡들은 정상 추가
          for (let i = 0; i < insertPayloads.length; i++) {
            const item = { ...insertPayloads[i], sequence: baseSeq + insertedList.length };
            const { data: singleData, error: singleErr } = await supabase
              .from('tracks')
              .insert(item)
              .select()
              .single();

            if (!singleErr && singleData) {
              insertedList.push(singleData);
            } else {
              skippedInInsert++;
            }
          }
        }

        // 중간 위치 삽입인 경우, 전체 순서 sequence 재정렬 동기화
        if (isTargetedInsert && insertedList.length > 0) {
          const combined = [...existingTracks];
          combined.splice(targetIndex, 0, ...insertedList);
          
          const updatePromises = combined.map((track, idx) => {
            if (track.sequence !== idx && UUID_REGEX.test(track.id)) {
              return supabase
                .from('tracks')
                .update({ sequence: idx })
                .eq('id', track.id);
            }
            return null;
          }).filter(Boolean);

          if (updatePromises.length > 0) {
            await Promise.all(updatePromises);
          }
        }

        return { 
          inserted: insertedList, 
          skippedCount: (tracks.length - nonDuplicates.length) + skippedInInsert 
        };
      } else {
        // 게스트 모드 (LocalStorage)
        const localTr = localStorage.getItem('sofar_tracks');
        const allTracks = localTr ? JSON.parse(localTr) : [];

        const existingPlaylistTracks = allTracks
          .filter(t => t.playlist_id === playlistId)
          .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

        const existingVideoSet = new Set(
          existingPlaylistTracks.map(t => t.youtube_video_id).filter(Boolean)
        );
        const existingTitleArtistSet = new Set(
          existingPlaylistTracks.map(t => `${(t.custom_title || '').trim().toLowerCase()}::${(t.custom_artist || '').trim().toLowerCase()}`)
        );

        const seenInBatchVideo = new Set();
        const seenInBatchTitleArtist = new Set();

        const nonDuplicates = resolvedTracks.filter(t => {
          const vId = t.youtube_video_id || t.videoId;
          const title = (t.custom_title || t.title || '').trim().toLowerCase();
          const artist = (t.custom_artist || t.artist || '').trim().toLowerCase();
          const titleArtistKey = `${title}::${artist}`;

          if (vId && existingVideoSet.has(vId)) return false;
          if (title && artist && existingTitleArtistSet.has(titleArtistKey)) return false;

          if (vId && seenInBatchVideo.has(vId)) return false;
          if (title && artist && seenInBatchTitleArtist.has(titleArtistKey)) return false;

          if (vId) seenInBatchVideo.add(vId);
          if (title && artist) seenInBatchTitleArtist.add(titleArtistKey);
          return true;
        });

        if (nonDuplicates.length === 0) {
          return { inserted: [], skippedCount: tracks.length };
        }

        const newInserted = nonDuplicates.map((t, idx) => ({
          id: `tr-${Date.now()}-${idx}-${Math.random()}`,
          playlist_id: playlistId,
          youtube_video_id: toYoutubeId(t.youtube_video_id, t.videoId),
          custom_title: t.custom_title || t.title || '알 수 없는 곡',
          custom_artist: t.custom_artist || t.artist || '알 수 없는 아티스트',
          durationSec: t.durationSec || t.duration || 0,
          duration: t.durationSec || t.duration || 0,
          sequence: 0,
          created_at: new Date().toISOString()
        }));

        const otherTracks = allTracks.filter(t => t.playlist_id !== playlistId);
        let updatedPlaylistTracks;

        if (typeof targetIndex === 'number' && targetIndex >= 0 && targetIndex < existingPlaylistTracks.length) {
          updatedPlaylistTracks = [...existingPlaylistTracks];
          updatedPlaylistTracks.splice(targetIndex, 0, ...newInserted);
        } else {
          updatedPlaylistTracks = [...existingPlaylistTracks, ...newInserted];
        }

        const sequencedTracks = updatedPlaylistTracks.map((t, idx) => ({
          ...t,
          sequence: idx
        }));

        localStorage.setItem('sofar_tracks', JSON.stringify([...otherTracks, ...sequencedTracks]));
        return { inserted: newInserted, skippedCount: tracks.length - nonDuplicates.length };
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tracks'] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

/**
 * 전역 어디서든 단일 곡을 플레이리스트에 안전하게 추가하는 통합 비즈니스 액션 훅
 */
export function useAddTrackToPlaylist() {
  const addTrackMutation = useAddTrackMutation();
  const { showToast } = useAudio();

  const addTrackToPlaylist = useCallback(async (track, targetPlaylist, options = {}) => {
    const { silent = false } = options;
    if (!track || !targetPlaylist) return { success: false, reason: 'INVALID_INPUT' };

    // 1. 현재 트랙이 이미 해당 플레이리스트에 속해있는 경우 사전 차단
    if (track.playlist_id && String(track.playlist_id) === String(targetPlaylist.id)) {
      if (!silent) {
        showToast(`'${targetPlaylist.title}' 플레이리스트에 이미 추가된 곡입니다.`);
      }
      return { success: false, reason: 'ALREADY_EXISTS' };
    }

    try {
      let videoId = (typeof track.youtube_video_id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(track.youtube_video_id) ? track.youtube_video_id : '')
        || (typeof track.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(track.videoId) ? track.videoId : '')
        || (typeof track.id === 'string' && !track.id.startsWith('tr-') && /^[a-zA-Z0-9_-]{11}$/.test(track.id) ? track.id : '');
      const title = track.custom_title || track.title || track.name || track.trackName || '유튜브 동영상';
      const artist = track.custom_artist || track.artist || track.artistName || track.singer || '알 수 없는 아티스트';
      const durationSec = track.durationSec || track.duration || 0;

      if (!videoId) {
        const query = track.searchQuery || `${title} ${artist}`.trim();
        try {
          const results = await searchYoutube(query, durationSec);
          if (results && results.length > 0) {
            const candidateId = results[0].youtube_video_id || results[0].id || '';
            if (typeof candidateId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(candidateId)) {
              videoId = candidateId;
            }
          }
        } catch (searchErr) {
          console.warn('YouTube search failed during playlist add:', searchErr);
        }
      }

      const insertedTrack = await addTrackMutation.mutateAsync({
        playlistId: targetPlaylist.id,
        videoId: videoId || '',
        title,
        artist,
        durationSec,
      });

      if (!silent) {
        showToast(`'${targetPlaylist.title}' 플레이리스트에 추가되었습니다.`);
      }
      window.dispatchEvent(new Event('tracks-updated'));
      return { success: true, data: insertedTrack };
    } catch (err) {
      if (err?.code === 'ALREADY_EXISTS' || err?.code === '23505' || err?.message === 'ALREADY_EXISTS') {
        if (!silent) {
          showToast(`'${targetPlaylist.title}' 플레이리스트에 이미 추가된 곡입니다.`);
        }
        return { success: false, reason: 'ALREADY_EXISTS' };
      }
      console.error('Failed to add track to playlist:', err);
      if (!silent) {
        showToast('플레이리스트 추가에 실패했습니다.');
      }
      return { success: false, reason: 'ERROR', error: err };
    }
  }, [addTrackMutation, showToast]);

  return {
    addTrackToPlaylist,
    isPending: addTrackMutation.isPending,
  };
}

export function useDeleteTrackMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ trackId, playlistId }) => {
      if (user && !user.isGuest && supabase && UUID_REGEX.test(trackId)) {
        const { error } = await supabase
          .from('tracks')
          .delete()
          .eq('id', trackId);
        if (error) throw error;
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        const tracks = localTr ? JSON.parse(localTr) : [];
        const updated = tracks.filter(t => t.id !== trackId);
        localStorage.setItem('sofar_tracks', JSON.stringify(updated));
      }
      return { trackId, playlistId };
    },
    onSuccess: ({ playlistId }) => {
      queryClient.invalidateQueries({ queryKey: ['tracks', playlistId] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

export function useClearPlaylistTracksMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ playlistId }) => {
      if (user && !user.isGuest && supabase && UUID_REGEX.test(playlistId)) {
        const { error } = await supabase
          .from('tracks')
          .delete()
          .eq('playlist_id', playlistId);
        if (error) throw error;
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        const tracks = localTr ? JSON.parse(localTr) : [];
        const updated = tracks.filter(t => t.playlist_id !== playlistId);
        localStorage.setItem('sofar_tracks', JSON.stringify(updated));
      }
      return { playlistId };
    },
    onSuccess: ({ playlistId }) => {
      queryClient.invalidateQueries({ queryKey: ['tracks', playlistId] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

export function useReorderTracksMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ playlistId, reorderedTracks }) => {
      if (user && !user.isGuest && supabase && UUID_REGEX.test(playlistId)) {
        for (let idx = 0; idx < reorderedTracks.length; idx++) {
          const t = reorderedTracks[idx];
          if (UUID_REGEX.test(t.id)) {
            await supabase
              .from('tracks')
              .update({ sequence: idx })
              .eq('id', t.id);
          }
        }
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        if (localTr) {
          const tracks = JSON.parse(localTr);
          const otherTracks = tracks.filter(t => t.playlist_id !== playlistId);
          const updatedPlaylistTracks = reorderedTracks.map((t, idx) => ({
            ...t,
            sequence: idx
          }));
          localStorage.setItem('sofar_tracks', JSON.stringify([...otherTracks, ...updatedPlaylistTracks]));
        }
      }
      return playlistId;
    },
    onSuccess: (playlistId) => {
      queryClient.invalidateQueries({ queryKey: ['tracks', playlistId] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

