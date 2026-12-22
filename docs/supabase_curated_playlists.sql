-- 외부 큐레이션 피드로 받은 플레이리스트의 장부
--
-- 이름은 예전 용도(sofar가 만든 플레이리스트 저장)에서 왔습니다. 2026-12-22부터 sofar 플레이리스트도
-- 공식 계정(@sofar)이 가진 공유 플레이리스트(playlists · tracks)에 저장하고, 이 표에는 외부 피드에서
-- 무엇을 어떤 리비전으로 받았는지만 남깁니다 (source = 'curation_feed', tracks는 빈 배열).
-- 다음에 supabase_curation_feed.sql을 실행합니다. 이미 만든 표에는 다시 실행할 필요가 없습니다.
-- 예전에 쓰던 열과 표 정리: supabase_unify_sofar_playlists.sql

CREATE TABLE IF NOT EXISTS public.curated_playlists (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('theme', 'genre', 'recommend')),  -- 피드가 보낸 분류. 화면에서는 쓰지 않는다
  category_label TEXT NOT NULL DEFAULT '외부 피드',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT 'sofar',
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- API 서버의 service role만 읽기 때문에 공개 클라이언트에는 권한을 주지 않습니다.
ALTER TABLE public.curated_playlists ENABLE ROW LEVEL SECURITY;

-- 공유 플레이리스트의 공개 여부. 앱에 보이는지는 is_public 하나로 정합니다.
ALTER TABLE public.playlists ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT TRUE;
