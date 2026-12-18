-- =============================================================
-- sofar 플레이리스트(curated_playlists) 좋아요
-- Supabase SQL Editor에서 한 번 실행하세요. (여러 번 실행해도 안전)
-- supabase_curated_playlists.sql, supabase_playlist_signals.sql 다음에 실행합니다.
--
-- 리스너 플레이리스트 좋아요(playlist_likes)는 playlists(id) UUID를 가리켜서
-- TEXT id인 sofar 플레이리스트를 담을 수 없다. 같은 규칙으로 따로 저장한다.
-- - 쓰기는 API 서버(service_role)만 한다. 공개 정책이 없다.
-- - 로그인 계정당 플레이리스트별 1개 (기본키).
-- - 집계에는 가입 3일 이상 계정만 센다 (playlist_likes와 같다).
-- =============================================================

CREATE TABLE IF NOT EXISTS public.curated_playlist_likes (
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  playlist_id TEXT NOT NULL REFERENCES public.curated_playlists(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, playlist_id)
);
CREATE INDEX IF NOT EXISTS curated_playlist_likes_playlist_idx ON public.curated_playlist_likes (playlist_id);
ALTER TABLE public.curated_playlist_likes ENABLE ROW LEVEL SECURITY;

DROP FUNCTION IF EXISTS public.get_curated_playlist_like_counts(TEXT[]);
CREATE FUNCTION public.get_curated_playlist_like_counts(playlist_ids TEXT[])
RETURNS TABLE (playlist_id TEXT, likes INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id,
    (SELECT count(*)::int FROM curated_playlist_likes l
       JOIN auth.users u ON u.id = l.user_id
      WHERE l.playlist_id = c.id
        AND u.created_at < now() - interval '3 days')
  FROM curated_playlists c
  WHERE c.is_active = true
    AND c.id = ANY(playlist_ids);
$$;

REVOKE ALL ON FUNCTION public.get_curated_playlist_like_counts(TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_curated_playlist_like_counts(TEXT[]) TO service_role;
