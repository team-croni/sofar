-- 외부 큐레이션 피드(curation feed) 연동
-- 피드로 받은 플레이리스트는 sofar 공식 계정의 공유 플레이리스트(playlists)가 되고,
-- curated_playlists에는 무엇을 받았는지(구분·외부 id·리비전)만 장부로 남깁니다.
-- 자동화 설정은 관리자 페이지 "자동화 설정"에서 편집하며 curation_feed_settings 단일 행에 저장합니다.
-- 선행: supabase_curated_playlists.sql

-- 1) curated_playlists: 구분(source)과 외부 식별자
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'admin';            -- 'admin' | 'curation_feed'
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS external_id TEXT;                                -- 피드 externalId (카테고리마다 고정)
ALTER TABLE public.curated_playlists
  ADD COLUMN IF NOT EXISTS external_revision TEXT;                          -- 곡 목록이 바뀔 때만 바뀌는 값
-- 만든 플레이리스트(playlistId)와 피드가 마지막으로 보낸 제목·표지, 빠진 곡, 추천 제목.
-- 제목·표지는 관리자가 바꿨는지 판단해 갱신 때 관리자 수정을 지키는 데 쓴다.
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

-- 3) 발신자가 보내는 카테고리별 상태 목록 (2026-11-27 추가)
--    자동화 설정의 카테고리 목록에 "만들 수 있음 · N곡" 같은 상태를 보여 주는 데 쓴다.
-- 단일 행: 발신자가 전송할 때마다 통째로 바꾼다
CREATE TABLE IF NOT EXISTS public.curation_feed_catalog (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  entries JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ key, label, title, category, support, sendableTracks, ready, reason, taggedTracks }]
  basis JSONB NOT NULL DEFAULT '{}'::jsonb,         -- 발신자가 평가에 쓴 기준 (trackCount, minTracks …)
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT curation_feed_catalog_entries_array CHECK (jsonb_typeof(entries) = 'array')
);

ALTER TABLE public.curation_feed_catalog ENABLE ROW LEVEL SECURITY;

-- 4) 정리 (2026-11-27): 잠시 쓰다 뺀 "추천 조합 모두 받기"·"거절" 열을 지운다. 열이 없으면 아무 일도 하지 않는다.
ALTER TABLE public.curation_feed_settings DROP COLUMN IF EXISTS auto_categories;
ALTER TABLE public.curated_playlists DROP COLUMN IF EXISTS external_dismissed_at;

-- 5) 바로 만들기 요청 + 자동 발행 설정 (2026-11-27 추가)
--    · 관리자가 태그(또는 조합)를 골라 "만들기"를 누르면 요청이 쌓이고, 피드 발신자가 1분 안팎으로 가져가
--      새 플레이리스트 한 편을 만들어 보낸다 (검토 대기로 들어온다).
--    · 자동 발행: 매일 정해진 시각에 발신자가 후보(categories) 중에서 골라 새 플레이리스트를 만든다.
ALTER TABLE public.curation_feed_settings
  ADD COLUMN IF NOT EXISTS publish_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.curation_feed_settings
  ADD COLUMN IF NOT EXISTS publish_per_day INTEGER NOT NULL DEFAULT 2;
ALTER TABLE public.curation_feed_settings
  ADD COLUMN IF NOT EXISTS publish_explore BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'curation_feed_settings_publish_per_day_range'
  ) THEN
    ALTER TABLE public.curation_feed_settings
      ADD CONSTRAINT curation_feed_settings_publish_per_day_range CHECK (publish_per_day BETWEEN 1 AND 10);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.curation_feed_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_key TEXT NOT NULL,                                               -- 태그 하나 또는 조합 (genre:hiphop+era:2000s)
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'claimed', 'done', 'failed')),            -- 대기 → 발신자가 가져감 → 완료/실패
  playlist_id TEXT,                                                         -- 완료되면 만들어진 playlists.id
  reason TEXT,                                                              -- 실패·미룸 이유
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

-- 세부 조건 (발매 연도 범위, 국내/해외, 잘 알려진/덜 알려진 곡, 제외 태그, 아티스트, 곡 수). 비어 있으면 태그만으로 만든다
ALTER TABLE public.curation_feed_requests
  ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS curation_feed_requests_status_idx
  ON public.curation_feed_requests (status, created_at);

ALTER TABLE public.curation_feed_requests ENABLE ROW LEVEL SECURITY;
