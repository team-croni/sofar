-- 외부(임베드) 재생이 막혔거나 없어진 YouTube 영상 목록
-- 재생 중 플레이어 오류(101/150 임베드 차단, 100 영상 없음)가 신고되면 API 서버가 YouTube watch 페이지로
-- 직접 확인한 뒤에만 이 표에 올립니다. 올라간 영상은 검색 결과·저장된 매칭·플레이리스트 응답에서 빠지고,
-- 같은 곡은 서버가 찾아 둔 대체 영상(youtube_resolution_cache)으로 처음부터 재생됩니다.
-- 이 표가 없어도 서버는 동작합니다 (차단 목록을 서버 디스크 data/blocked_videos.json에만 저장).

CREATE TABLE IF NOT EXISTS public.youtube_blocked_videos (
  video_id TEXT PRIMARY KEY CHECK (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  reason TEXT NOT NULL DEFAULT 'embed_disabled',   -- 'embed_disabled' | 'player_error_100' | 'embed_precheck' ...
  search_query TEXT,                                -- 처음 신고된 곡의 검색어 (확인용)
  blocked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 서버(service role)만 읽고 씁니다.
ALTER TABLE public.youtube_blocked_videos ENABLE ROW LEVEL SECURITY;
