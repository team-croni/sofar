-- 관리자 확정 테마 플레이리스트 저장소
-- 수익화 이후에는 CURATION_DISCOVERY_ENABLED=false로 설정하고 이 테이블만 사용합니다.

CREATE TABLE IF NOT EXISTS public.curated_playlists (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('theme', 'genre', 'recommend')),
  category_label TEXT NOT NULL DEFAULT 'sofar 큐레이션',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT 'sofar 큐레이션',
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS curated_playlists_active_order_idx
  ON public.curated_playlists (is_active, display_order);

-- 2026-12-02: '상황'(situation) 분류를 '테마'(theme)로 합침.
-- 이미 만든 테이블에 한 번 실행합니다 (여러 번 실행해도 결과는 같습니다).
-- API는 실행 전에도 예전 'situation' 행을 테마로 읽습니다.
UPDATE public.curated_playlists
SET category = 'theme',
    category_label = CASE WHEN category_label IN ('상황별', '상황') THEN '테마별' ELSE category_label END,
    updated_at = now()
WHERE category = 'situation';

ALTER TABLE public.curated_playlists DROP CONSTRAINT IF EXISTS curated_playlists_category_check;
ALTER TABLE public.curated_playlists
  ADD CONSTRAINT curated_playlists_category_check CHECK (category IN ('theme', 'genre'));

-- 2026-12-02: 계절·기념일 노출 기간 (매년 반복, 'MM-DD'. 예: 12-01 ~ 12-26)
-- 둘 다 비어 있으면 항상 노출. 시작이 끝보다 늦으면 해를 넘기는 기간 (예: 12-20 ~ 01-05).
-- 기간 밖에는 홈 테마 탭과 추천에서 빠지고, 기간 중에는 홈 추천에 별도 곡 목록으로도 보입니다.
-- API는 이 열이 없어도 동작합니다 (기간 기능만 꺼진 상태).
ALTER TABLE public.curated_playlists ADD COLUMN IF NOT EXISTS season_start TEXT;
ALTER TABLE public.curated_playlists ADD COLUMN IF NOT EXISTS season_end TEXT;
ALTER TABLE public.curated_playlists DROP CONSTRAINT IF EXISTS curated_playlists_season_format;
ALTER TABLE public.curated_playlists
  ADD CONSTRAINT curated_playlists_season_format CHECK (
    (season_start IS NULL AND season_end IS NULL)
    OR (season_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
        AND season_end ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
  );

-- 2026-12-04: 홈 플레이리스트 '추천' 탭에 보낼 sofar 플레이리스트
--   category = 'recommend' : 추천 탭에만 보입니다 (장르·테마 탭에는 나오지 않음)
--   show_in_recommend      : 장르·테마 플레이리스트를 추천 탭에도 함께 보여 줍니다
-- 여러 번 실행해도 결과는 같습니다. API는 이 열이 없어도 동작합니다 (추천 탭 노출 기능만 꺼진 상태).
ALTER TABLE public.curated_playlists DROP CONSTRAINT IF EXISTS curated_playlists_category_check;
ALTER TABLE public.curated_playlists
  ADD CONSTRAINT curated_playlists_category_check CHECK (category IN ('theme', 'genre', 'recommend'));
ALTER TABLE public.curated_playlists ADD COLUMN IF NOT EXISTS show_in_recommend BOOLEAN NOT NULL DEFAULT FALSE;

-- API 서버의 service role만 읽기 때문에 공개 클라이언트에는 권한을 주지 않습니다.
ALTER TABLE public.curated_playlists ENABLE ROW LEVEL SECURITY;

-- 유저 공개 플레이리스트(playlists) 테이블 상태 컬럼 정렬 (선택적 동기화)
ALTER TABLE public.playlists ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT TRUE;
ALTER TABLE public.playlists ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
