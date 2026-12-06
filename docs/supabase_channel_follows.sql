-- =============================================================
-- 채널 팔로우 스키마
-- Supabase SQL Editor에서 한 번 실행하세요. (여러 번 실행해도 안전)
--
-- - follower_id가 followee_id의 채널을 팔로우한다. 같은 쌍은 기본키로 한 번만 저장된다.
-- - 쓰기·읽기는 API 서버(service_role)만 한다. 브라우저(anon·authenticated)에는 권한이 없다.
-- - 자기 자신은 팔로우할 수 없다 (CHECK).
-- - 계정이 지워지면 그 사람의 팔로우·팔로워 관계도 함께 지워진다 (ON DELETE CASCADE).
-- - 추천: 팔로우한 채널의 공개 플레이리스트를 추천 탭에서 앞쪽에 둔다 (apps/api/src/listening).
-- =============================================================

CREATE TABLE IF NOT EXISTS public.channel_follows (
  follower_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  followee_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CONSTRAINT channel_follows_not_self CHECK (follower_id <> followee_id)
);
-- 팔로워 목록·수 (기본키가 follower_id 쪽이므로 반대 방향 인덱스가 따로 필요하다)
CREATE INDEX IF NOT EXISTS channel_follows_followee_idx
  ON public.channel_follows (followee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS channel_follows_follower_created_idx
  ON public.channel_follows (follower_id, created_at DESC);

ALTER TABLE public.channel_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_follows FROM anon, authenticated;

-- 팔로워·팔로잉 수 ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_channel_follow_stats(target UUID)
RETURNS TABLE (followers BIGINT, following BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (SELECT count(*) FROM public.channel_follows WHERE followee_id = target),
    (SELECT count(*) FROM public.channel_follows WHERE follower_id = target)
$$;
REVOKE ALL ON FUNCTION public.get_channel_follow_stats(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_channel_follow_stats(UUID) TO service_role;
