import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, useAuth } from '../contexts/AuthContext';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

/** 로그인 상태면 Authorization 헤더, 아니면 빈 객체 */
async function optionalAuthHeaders() {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function readJson(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
    const err = new Error(message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

function useViewerKey() {
  const { user } = useAuth() || {};
  const isMember = Boolean(user && !user.isGuest);
  return { isMember, viewerKey: isMember ? user.id : 'guest' };
}

/**
 * 채널(공개 프로필) 데이터. 없는 핸들이면 { notFound: true }
 * 로그인 상태면 viewer: { following, isSelf }가 함께 온다.
 */
export function useChannel(handle) {
  const { viewerKey } = useViewerKey();
  return useQuery({
    queryKey: ['channel', handle, viewerKey],
    enabled: Boolean(handle),
    staleTime: 1000 * 60,
    retry: (count, err) => err?.status !== 404 && count < 2,
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/api/channels/${encodeURIComponent(handle)}`, {
        headers: await optionalAuthHeaders(),
      });
      if (res.status === 404) return { notFound: true };
      return readJson(res);
    },
  });
}

/** 내 채널의 팔로워(kind='followers') 또는 팔로잉(kind='following') 목록 (본인만 볼 수 있음) */
export function useChannelUsers(handle, kind, enabled = true) {
  return useQuery({
    queryKey: ['channel-users', handle, kind],
    enabled: Boolean(handle) && enabled,
    staleTime: 1000 * 30,
    queryFn: async () => {
      const body = await readJson(
        await fetch(`${API_BASE}/api/channels/${encodeURIComponent(handle)}/${kind}`, {
          headers: await optionalAuthHeaders(),
        }),
      );
      return body.users || [];
    },
  });
}

/** 팔로우 상태를 바꾼 채널. 상태가 실제로 바뀔 때만 팔로워 수도 하나 더하거나 뺀다 */
function withFollowing(channel, following) {
  const change = Number(following) - Number(Boolean(channel.viewer?.following));
  return {
    ...channel,
    viewer: { ...(channel.viewer || {}), following },
    stats: { ...channel.stats, followers: Math.max(0, (channel.stats?.followers || 0) + change) },
  };
}

/**
 * 팔로우/언팔로우. 버튼과 팔로워 수가 바로 바뀌도록 채널 캐시를 먼저 고치고, 실패하면 되돌린다.
 * 추천(팔로우한 채널의 플레이리스트를 앞쪽에)도 다음 홈 진입 때 다시 받는다.
 */
export function useFollowChannel(handle) {
  const queryClient = useQueryClient();
  const { isMember, viewerKey } = useViewerKey();
  const queryKey = ['channel', handle, viewerKey];

  const mutation = useMutation({
    mutationFn: async (follow) =>
      readJson(
        await fetch(`${API_BASE}/api/channels/${encodeURIComponent(handle)}/follow`, {
          method: follow ? 'PUT' : 'DELETE',
          headers: await optionalAuthHeaders(),
        }),
      ),
    onMutate: async (follow) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData(queryKey);
      if (previous && !previous.notFound) {
        queryClient.setQueryData(queryKey, withFollowing(previous, follow));
      }
      return { previous };
    },
    onError: (_err, _follow, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
    onSuccess: (body) => {
      const current = queryClient.getQueryData(queryKey);
      if (current && !current.notFound) {
        queryClient.setQueryData(queryKey, withFollowing(current, body.following));
      }
      // 내 채널의 팔로잉 수·목록이 바뀌었다
      queryClient.invalidateQueries({ queryKey: ['channel'], predicate: (q) => q.queryKey[1] !== handle });
      queryClient.invalidateQueries({ queryKey: ['channel-users'], predicate: (q) => q.queryKey[1] !== handle });
      queryClient.invalidateQueries({ queryKey: ['home-recommendations'], refetchType: 'none' });
    },
  });

  return {
    isMember,
    setFollow: mutation.mutateAsync,
    isPending: mutation.isPending,
  };
}

/** 채널 주소 (/@handle) */
export function channelPath(handle) {
  return `/@${handle}`;
}

export function channelUrl(handle) {
  return `${window.location.origin}${channelPath(handle)}`;
}
