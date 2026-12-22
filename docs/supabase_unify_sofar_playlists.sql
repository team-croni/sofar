-- sofar 플레이리스트 통합 뒤 정리 (선택, 2026-12-22)
--
-- sofar 플레이리스트를 공유 플레이리스트(playlists)로 옮긴 뒤 더는 쓰지 않는 것을 지웁니다.
-- 실행하지 않아도 앱은 그대로 동작합니다. 지우면 되돌릴 수 없으니 다음을 모두 확인한 뒤에 실행하세요.
--   1. 새 API가 배포되어 있다 (예전 API는 아래 열을 읽습니다)
--   2. apps/api/scripts/official-playlists.mjs switch --apply 를 실행했다
--   3. 앱에서 sofar 플레이리스트가 잘 보인다

-- 0) 확인: 아직 옮기지 않은 행. 0이어야 합니다 (곡이 없는 행은 옮길 것이 없어 세지 않습니다)
SELECT count(*) AS not_moved
FROM public.curated_playlists c
WHERE jsonb_array_length(c.tracks) > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.playlists p WHERE p.id::text = c.external_meta ->> 'playlistId'
  );

-- 1) 옮긴 뒤 남은 옛 행 (외부 피드 장부는 남깁니다)
DELETE FROM public.curated_playlists c
WHERE c.source = 'admin'
  AND EXISTS (
    SELECT 1 FROM public.playlists p WHERE p.id::text = c.external_meta ->> 'playlistId'
  );

-- 2) sofar 플레이리스트 전용 좋아요 (이제 playlist_likes 하나만 씁니다)
DROP FUNCTION IF EXISTS public.get_curated_playlist_like_counts(TEXT[]);
DROP TABLE IF EXISTS public.curated_playlist_likes;

-- 3) 테마 노출 기간, 추천 탭 노출, Now Playing 테마 열 (테마는 playlists.now_playing_theme을 씁니다)
DROP INDEX IF EXISTS public.curated_playlists_active_order_idx;
ALTER TABLE public.curated_playlists DROP CONSTRAINT IF EXISTS curated_playlists_season_format;
ALTER TABLE public.curated_playlists
  DROP COLUMN IF EXISTS season_start,
  DROP COLUMN IF EXISTS season_end,
  DROP COLUMN IF EXISTS show_in_recommend,
  DROP COLUMN IF EXISTS now_playing_theme;
