import { getPlaylistAuthorName, getCachedAccountPreferences } from './useSettings';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../contexts/AuthContext';
import { useAuth } from '../contexts/AuthContext';
import { normalizeTheme, saveLocalPlaylistTheme } from '../utils/nowPlayingTheme';

/** 사용자가 끌어서 정한 플레이리스트 순서를 DB에 저장하지 못했을 때(열 추가 전) 쓰는 기기 저장 키 */
const playlistOrderKey = (userId) => `sofar_playlist_order_${userId}`;

/**
 * 내 플레이리스트 순서: 끌어서 정한 순서(sort_order)가 있으면 그 순서, 없는 것은 뒤에 만든 순서대로.
 * DB에 순서 열이 없으면 이 기기에 저장해 둔 순서를 쓴다.
 */
function applyPlaylistOrder(list, userId) {
  if (!Array.isArray(list) || list.length < 2) return list || [];
  const hasDbOrder = list.some((pl) => Number.isFinite(pl?.sort_order));
  let rankOf = (pl) => (Number.isFinite(pl?.sort_order) ? pl.sort_order : Infinity);
  if (!hasDbOrder && userId) {
    try {
      const saved = JSON.parse(localStorage.getItem(playlistOrderKey(userId)) || '[]');
      if (Array.isArray(saved) && saved.length > 0) {
        const index = new Map(saved.map((id, i) => [String(id), i]));
        rankOf = (pl) => index.get(String(pl.id)) ?? Infinity;
      }
    } catch (e) {}
  }
  return list
    .map((pl, i) => ({ pl, i }))
    .sort((a, b) => {
      const ra = rankOf(a.pl);
      const rb = rankOf(b.pl);
      return ra === rb ? a.i - b.i : ra - rb;
    })
    .map(({ pl }) => pl);
}

export function usePlaylistsQuery() {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['playlists', user?.id || 'guest'],
    initialData: () => {
      if (user && !user.isGuest) return undefined;
      try {
        const localPl = localStorage.getItem('sofar_playlists');
        return localPl ? JSON.parse(localPl) : undefined;
      } catch (e) {
        return undefined;
      }
    },
    queryFn: async () => {
      if (user && !user.isGuest && supabase) {
        const { data, error } = await supabase
          .from('playlists')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true });
        if (error) throw error;

        // 로그인 유저의 플레이리스트가 비어있다면 '내 플레이리스트' 자동 생성
        if (!data || data.length === 0) {
          const authorName = getPlaylistAuthorName(user, '나의 플레이리스트');
          const { data: newPl, error: createErr } = await supabase
            .from('playlists')
            .insert({
              user_id: user.id,
              title: '내 플레이리스트',
              author: authorName
            })
            .select()
            .single();

          if (!createErr && newPl) {
            return [newPl];
          }
        }
        return applyPlaylistOrder(data || [], user.id);
      } else {
        const localPl = localStorage.getItem('sofar_playlists');
        if (localPl) {
          return JSON.parse(localPl);
        } else {
          const samplePlaylist = { id: 'sample-pl', title: '내 플레이리스트', created_at: new Date().toISOString() };
          localStorage.setItem('sofar_playlists', JSON.stringify([samplePlaylist]));
          localStorage.setItem('sofar_tracks', JSON.stringify([]));
          return [samplePlaylist];
        }
      }
    },
    staleTime: 1000 * 60 * 5,
  });
}

export function usePlaylistPreviewsQuery() {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['playlist-previews', user?.id || 'guest'],
    initialData: () => {
      if (user && !user.isGuest) return undefined;
      try {
        const localTr = localStorage.getItem('sofar_tracks');
        if (!localTr) return undefined;
        const parsedTr = JSON.parse(localTr);
        const previews = {};
        parsedTr.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).forEach(t => {
          if (!previews[t.playlist_id]) previews[t.playlist_id] = [];
          previews[t.playlist_id].push(t);
        });
        return previews;
      } catch (e) {
        return undefined;
      }
    },
    queryFn: async () => {
      if (user && !user.isGuest && supabase) {
        const { data, error } = await supabase
          .from('tracks')
          .select('id, playlist_id, custom_title, custom_artist, youtube_video_id, sequence, created_at')
          .order('sequence', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });
        if (error) throw error;
        
        const previews = {};
        (data || []).forEach(t => {
          if (!previews[t.playlist_id]) previews[t.playlist_id] = [];
          previews[t.playlist_id].push(t);
        });
        return previews;
      } else {
        const localTr = localStorage.getItem('sofar_tracks');
        const previews = {};
        if (localTr) {
          const parsedTr = JSON.parse(localTr);
          parsedTr.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).forEach(t => {
            if (!previews[t.playlist_id]) previews[t.playlist_id] = [];
            previews[t.playlist_id].push(t);
          });
        }
        return previews;
      }
    },
    staleTime: 1000 * 60 * 5,
  });
}

export function useCreatePlaylistMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (payload) => {
      const title = typeof payload === 'string' ? payload : (payload?.title || '');
      const coverUrl = typeof payload === 'object' && payload?.cover_url ? payload.cover_url : undefined;

      const authorName = getPlaylistAuthorName(user, '나의 공유곡');

      if (user && !user.isGuest && supabase) {
        const insertObj = {
          user_id: user.id,
          title,
          author: authorName,
          is_public: Boolean(getCachedAccountPreferences().playlistDefaultPublic),
        };
        if (coverUrl) insertObj.cover_url = coverUrl;

        let { data, error } = await supabase
          .from('playlists')
          .insert(insertObj)
          .select()
          .single();

        if (error) {
          const fallbackObj = { user_id: user.id, title, is_public: insertObj.is_public };
          if (coverUrl) fallbackObj.cover_url = coverUrl;

          const fallback = await supabase
            .from('playlists')
            .insert(fallbackObj)
            .select()
            .single();
          data = fallback.data;
          if (fallback.error) throw fallback.error;
        }
        if (data?.id) {
          try {
            const localAuthors = localStorage.getItem('sofar_playlist_authors');
            const authorsMap = localAuthors ? JSON.parse(localAuthors) : {};
            authorsMap[data.id] = authorName;
            localStorage.setItem('sofar_playlist_authors', JSON.stringify(authorsMap));
          } catch (e) {}
        }
        return { ...data, author: authorName };
      } else {
        const localPl = localStorage.getItem('sofar_playlists');
        const playlists = localPl ? JSON.parse(localPl) : [];
        const newPl = {
          id: `pl-${Date.now()}`,
          title,
          author: authorName,
          cover_url: coverUrl || '',
          created_at: new Date().toISOString()
        };
        try {
          const localAuthors = localStorage.getItem('sofar_playlist_authors');
          const authorsMap = localAuthors ? JSON.parse(localAuthors) : {};
          authorsMap[newPl.id] = authorName;
          localStorage.setItem('sofar_playlist_authors', JSON.stringify(authorsMap));
        } catch (e) {}
        const updated = [...playlists, newPl];
        localStorage.setItem('sofar_playlists', JSON.stringify(updated));
        return newPl;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['playlists'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

/**
 * 내 플레이리스트 순서 바꾸기 (사이드바에서 끌어 놓기).
 * 화면은 바로 바꾸고, 로그인 상태면 각 플레이리스트의 sort_order를 저장한다.
 * DB에 sort_order 열이 아직 없으면 이 기기에만 순서를 저장한다. 게스트는 기기 저장 목록의 순서를 바꾼다.
 */
export function useReorderPlaylistsMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const queryKey = ['playlists', user?.id || 'guest'];
  const isMember = Boolean(user && !user.isGuest && supabase);

  return useMutation({
    mutationFn: async (orderedIds) => {
      if (isMember) {
        const results = await Promise.all(
          orderedIds.map((id, index) =>
            supabase.from('playlists').update({ sort_order: index }).eq('id', id).eq('user_id', user.id),
          ),
        );
        if (results.some((r) => r.error)) {
          localStorage.setItem(playlistOrderKey(user.id), JSON.stringify(orderedIds));
        } else {
          localStorage.removeItem(playlistOrderKey(user.id));
        }
        return;
      }
      const localPl = localStorage.getItem('sofar_playlists');
      const list = localPl ? JSON.parse(localPl) : [];
      const index = new Map(orderedIds.map((id, i) => [String(id), i]));
      const reordered = [...list].sort(
        (a, b) => (index.get(String(a.id)) ?? Infinity) - (index.get(String(b.id)) ?? Infinity),
      );
      localStorage.setItem('sofar_playlists', JSON.stringify(reordered));
    },
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData(queryKey);
      if (Array.isArray(previous)) {
        const byId = new Map(previous.map((pl) => [String(pl.id), pl]));
        const next = orderedIds
          .map((id, index) => {
            const pl = byId.get(String(id));
            return pl ? { ...pl, sort_order: index } : null;
          })
          .filter(Boolean);
        // 목록에 없는 id가 섞였으면 원래 목록을 유지한다
        if (next.length === previous.length) queryClient.setQueryData(queryKey, next);
      }
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
  });
}

export function useUpdatePlaylistMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ playlistId, title, cover_url, is_public, now_playing_theme }) => {
      const authorName = getPlaylistAuthorName(user, '나의 공유곡');

      const updatePayload = {};
      if (title !== undefined) updatePayload.title = title;
      if (cover_url !== undefined) updatePayload.cover_url = cover_url;
      if (is_public !== undefined) updatePayload.is_public = is_public;
      if (now_playing_theme !== undefined) {
        updatePayload.now_playing_theme = now_playing_theme ? normalizeTheme(now_playing_theme) : null;
        // DB 컬럼이 아직 없는 환경을 위해 로컬 사본도 항상 저장
        saveLocalPlaylistTheme(playlistId, updatePayload.now_playing_theme);
      }

      const localPl = localStorage.getItem('sofar_playlists');
      const playlists = localPl ? JSON.parse(localPl) : [];
      const updated = playlists.map(pl => pl.id === playlistId ? { ...pl, ...updatePayload, author: pl.author || authorName } : pl);
      localStorage.setItem('sofar_playlists', JSON.stringify(updated));

      try {
        const localAuthors = localStorage.getItem('sofar_playlist_authors');
        const authorsMap = localAuthors ? JSON.parse(localAuthors) : {};
        if (!authorsMap[playlistId]) {
          authorsMap[playlistId] = authorName;
          localStorage.setItem('sofar_playlist_authors', JSON.stringify(authorsMap));
        }
      } catch (e) {}

      if (cover_url !== undefined) {
        try {
          const localCovers = localStorage.getItem('sofar_playlist_covers');
          const coversMap = localCovers ? JSON.parse(localCovers) : {};
          coversMap[playlistId] = cover_url;
          localStorage.setItem('sofar_playlist_covers', JSON.stringify(coversMap));
        } catch (e) {}
      }

      if (is_public !== undefined) {
        try {
          const localShared = localStorage.getItem('sofar_shared_playlist_ids');
          let sharedIds = localShared ? JSON.parse(localShared) : [];
          if (is_public) {
            if (!sharedIds.includes(playlistId)) sharedIds.push(playlistId);
          } else {
            sharedIds = sharedIds.filter(id => id !== playlistId);
          }
          localStorage.setItem('sofar_shared_playlist_ids', JSON.stringify(sharedIds));
        } catch (e) {}
      }

      if (user && !user.isGuest && supabase) {
        try {
          const { data, error } = await supabase
            .from('playlists')
            .update(updatePayload)
            .eq('id', playlistId)
            .select()
            .single();

          if (error && (error.code === 'PGRST204' || error.status === 400)) {
            // now_playing_theme 컬럼이 없는 경우: 테마를 제외하고 나머지 필드만 다시 저장 (테마는 로컬 사본 사용)
            if (updatePayload.now_playing_theme !== undefined) {
              const { now_playing_theme: _theme, ...restPayload } = updatePayload;
              if (Object.keys(restPayload).length === 0) {
                return { id: playlistId, ...updatePayload };
              }
              const { data: restData, error: restError } = await supabase
                .from('playlists')
                .update(restPayload)
                .eq('id', playlistId)
                .select()
                .single();
              if (!restError && restData) return restData;
            }
            if (title !== undefined) {
              const { data: titleData } = await supabase
                .from('playlists')
                .update({ title })
                .eq('id', playlistId)
                .select()
                .single();
              if (titleData) return titleData;
            }
          } else if (data) {
            return data;
          }
        } catch (dbErr) {
          console.warn('Supabase update fallback:', dbErr);
        }
      }

      return { id: playlistId, ...updatePayload };
    },
    onSuccess: (_data, { playlistId, now_playing_theme }) => {
      // 테마는 refetch를 기다리지 않고 캐시에 즉시 반영
      if (now_playing_theme !== undefined) {
        const theme = now_playing_theme ? normalizeTheme(now_playing_theme) : null;
        queryClient.setQueriesData({ queryKey: ['playlists'] }, (old) =>
          Array.isArray(old)
            ? old.map((pl) => (pl.id === playlistId ? { ...pl, now_playing_theme: theme } : pl))
            : old
        );
      }
      queryClient.invalidateQueries({ queryKey: ['playlists'] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}

export function useDeletePlaylistMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (playlistId) => {
      if (user && !user.isGuest && supabase) {
        const { error } = await supabase
          .from('playlists')
          .delete()
          .eq('id', playlistId);
        if (error) throw error;
      } else {
        const localPl = localStorage.getItem('sofar_playlists');
        const playlists = localPl ? JSON.parse(localPl) : [];
        const updatedPl = playlists.filter(pl => pl.id !== playlistId);
        localStorage.setItem('sofar_playlists', JSON.stringify(updatedPl));

        const localTr = localStorage.getItem('sofar_tracks');
        if (localTr) {
          const tracks = JSON.parse(localTr);
          const updatedTr = tracks.filter(t => t.playlist_id !== playlistId);
          localStorage.setItem('sofar_tracks', JSON.stringify(updatedTr));
        }
      }
      return playlistId;
    },
    onSuccess: (playlistId) => {
      queryClient.invalidateQueries({ queryKey: ['playlists'] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
      queryClient.invalidateQueries({ queryKey: ['tracks', playlistId] });
      queryClient.invalidateQueries({ queryKey: ['home-top-feed'] });
    },
  });
}
