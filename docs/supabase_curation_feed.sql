-- 외부 큐레이션 피드(curation feed) 연동
-- 피드로 받은 플레이리스트는 기존 curated_playlists에 함께 저장하고, 구분(source)·외부 id·리비전을 기록합니다.
-- 자동화 설정은 관리자 페이지 "자동화 설정"에서 편집하며 curation_feed_settings 단일 행에 저장합니다.
-- 선행: supabase_curated_playlists.sql

-- 1) curated_playlists: 구분(source)과 외부 식별자
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'admin';            -- 'admin' | 'curation_feed'
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS external_id TEXT;                                -- 피드 externalId (카테고리마다 고정)
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS external_revision TEXT;                          -- 곡 목록이 바뀔 때만 바뀌는 값
-- 피드가 마지막으로 보낸 제목·표지. 관리자가 바꿨는지 판단해 갱신 때 관리자 수정을 지키는 데 쓴다.
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS external_meta JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'curated_playlists_source_check'
  ) THEN
    ALTER TABLE public.curated_playlists
      ADD CONSTRAINT curated_playlists_source_check
      CHECK (source IN ('admin', 'curation_feed'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS curated_playlists_external_id_uidx
  ON public.curated_playlists (external_id)
  WHERE external_id IS NOT NULL;

-- 2) 자동화 설정 (단일 행: id는 항상 TRUE)
CREATE TABLE IF NOT EXISTS public.curation_feed_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_publish BOOLEAN NOT NULL DEFAULT FALSE,
  track_count INTEGER NOT NULL DEFAULT 20 CHECK (track_count BETWEEN 5 AND 50),
  min_tracks INTEGER NOT NULL DEFAULT 10 CHECK (min_tracks BETWEEN 5 AND 50),
  max_per_artist INTEGER NOT NULL DEFAULT 2 CHECK (max_per_artist BETWEEN 1 AND 5),
  require_verified BOOLEAN NOT NULL DEFAULT TRUE,
  categories JSONB NOT NULL DEFAULT '[]'::jsonb,                            -- [{ "key": "genre:hiphop", "title": "..." }]
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT curation_feed_settings_min_le_count CHECK (min_tracks <= track_count),
  CONSTRAINT curation_feed_settings_categories_array CHECK (
    jsonb_typeof(categories) = 'array' AND jsonb_array_length(categories) <= 40
  )
);

-- API 서버의 service role만 읽고 쓴다. 공개 클라이언트에는 권한을 주지 않는다.
ALTER TABLE public.curation_feed_settings ENABLE ROW LEVEL SECURITY;
