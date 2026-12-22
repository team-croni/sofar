# [개발 문서] 'sofar' 시스템 설계 및 개발 기술 가이드 (v2.4)

**마지막 수정일:** 2026-12-22  
**버전:** v2.4 (sofar 플레이리스트를 `playlists`로 통합, `curated_playlists`는 외부 피드 장부로만 사용)

본 문서는 `sofar` 프로젝트의 아키텍처, 데이터베이스 스키마, 모노레포 구조, 핵심 음악 연동 로직 및 상태 관리 엔진을 구체적으로 기술합니다.

---

## 1. 시스템 아키텍처 개요 (System Architecture)

`sofar`는 Turborepo 기반 모노레포로 구축되어 있으며, 메인 사용자 웹 클라이언트(`@sofar/web`), 관리자 스튜디오(`@sofar/admin`), 전용 백엔드 API(`@sofar/api`), 그리고 공유 패키지(`@sofar/ui`, `@sofar/assets`, `@sofar/types`)로 구성됩니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        sofar Monorepo (Turborepo)                      │
│                                                                        │
│   ┌─────────────────────┐   ┌─────────────────────┐   ┌────────────┐   │
│   │     @sofar/web      │   │    @sofar/admin     │   │ @sofar/ui  │   │
│   │   (User Web App)    │   │   (Admin Studio)    │   │  (Shared)  │   │
│   └──────────┬──────────┘   └──────────┬──────────┘   └────────────┘   │
│              │                         │                               │
│              └────────────┬────────────┘                               │
│                           ▼                                            │
│              ┌─────────────────────────┐                               │
│              │       @sofar/api        │                               │
│              │    (NestJS Backend)     │                               │
│              └────────────┬────────────┘                               │
└───────────────────────────┼────────────────────────────────────────────┘
                            │
              ┌─────────────┴─────────────┐
              ▼                           ▼
┌───────────────────────────┐   ┌───────────────────────────┐
│     Supabase Platform     │   │      External APIs        │
│  - Google OAuth 2.0 Auth  │   │  - YouTube IFrame API     │
│  - PostgreSQL with RLS    │   │  - LRCLIB (Synced Lyrics) │
│  - Curated Playlists Data │   │  - iTunes Search API      │
└───────────────────────────┘   └───────────────────────────┘
```

---

## 2. 데이터베이스 스키마 설계 (Database Schema & RLS)

Supabase PostgreSQL 데이터베이스 내 핵심 테이블 및 행 단위 보안(Row Level Security, RLS) 규칙입니다.

### 2.1. 사용자 프로필 테이블 (`profiles`)
```sql
CREATE TABLE public.profiles (
    id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    username TEXT,
    avatar_url TEXT,
    email TEXT UNIQUE NOT NULL
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "사용자는 본인의 프로필만 읽고 수정할 수 있음" 
ON public.profiles FOR ALL 
USING (auth.uid() = id);
```

### 2.2. 플레이리스트 테이블 (`playlists`)
```sql
CREATE TABLE public.playlists (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    cover TEXT,
    is_public BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;

CREATE POLICY "누구나 공개 플레이리스트 읽기 가능"
ON public.playlists FOR SELECT
USING (is_public = true OR auth.uid() = user_id);

CREATE POLICY "본인 플레이리스트만 CRUD 가능" 
ON public.playlists FOR ALL 
USING (auth.uid() = user_id);
```

#### sofar 공식 계정
sofar가 만든 플레이리스트도 리스너의 것과 똑같이 `playlists` · `tracks`에 저장합니다. 소유자는 핸들이 `sofar`인 공식 계정입니다. 그래서 좋아요·조회·공유 링크·채널(`/@sofar`)·추천이 따로 만들 것 없이 똑같이 동작합니다.

- 계정은 핸들로 찾습니다(`apps/api/src/playlists/official-account.ts`). `sofar`로 시작하는 핸들은 예약어라 일반 사용자가 가질 수 없으므로, 화면에서도 `authorHandle === 'sofar'`이면 공식으로 봅니다.
- auth 사용자의 `app_metadata.managed = true`로 운영 계정 표시를 합니다. 비밀번호가 없는, 로그인하지 않는 계정입니다.
- 만드는 방법: [`docs/production-deployment-guide.md`](docs/production-deployment-guide.md) 4.1절
- 노출은 `is_public` 하나로 정합니다. 분류(테마·추천)나 추천 탭 노출 여부를 따로 두지 않습니다.

### 2.3. 트랙 테이블 (`tracks`)
```sql
CREATE TABLE public.tracks (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    playlist_id UUID REFERENCES public.playlists(id) ON DELETE CASCADE NOT NULL,
    youtube_video_id TEXT NOT NULL,
    custom_title TEXT NOT NULL,
    custom_artist TEXT NOT NULL,
    artwork TEXT,
    durationSec INTEGER DEFAULT 0 NOT NULL,
    lyric_offset NUMERIC DEFAULT 0.0 NOT NULL,
    custom_lyrics TEXT,
    sequence INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT unique_playlist_track UNIQUE (playlist_id, youtube_video_id)
);

ALTER TABLE public.tracks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "플레이리스트 접근 권한에 따른 트랙 조회"
ON public.tracks FOR SELECT
USING (
    EXISTS (
        SELECT 1 FROM public.playlists 
        WHERE playlists.id = tracks.playlist_id 
          AND (playlists.is_public = true OR playlists.user_id = auth.uid())
    )
);

CREATE POLICY "소유자만 트랙 조작 가능" 
ON public.tracks FOR ALL 
USING (
    EXISTS (
        SELECT 1 FROM public.playlists 
        WHERE playlists.id = tracks.playlist_id AND playlists.user_id = auth.uid()
    )
);
```

### 2.4. 외부 큐레이션 피드 테이블
전체 스키마는 [`docs/supabase_curated_playlists.sql`](docs/supabase_curated_playlists.sql)과 [`docs/supabase_curation_feed.sql`](docs/supabase_curation_feed.sql)에 있습니다 (뒤 파일은 블록 1·2·3·5를 차례로 실행, 4는 정리용).

- **`curated_playlists`** (`source = 'curation_feed'` 행만 사용): 피드로 받은 플레이리스트의 **장부**입니다. 플레이리스트와 곡은 받는 즉시 공식 계정의 `playlists` · `tracks`가 되고, 여기에는 `external_id`(피드 플레이리스트 id, 유니크), `external_revision`(곡 목록 지문), `external_meta`(만든 플레이리스트 `playlistId`, 피드가 보낸 제목·표지, 매칭에서 빠진 곡, 들어온 경로 `origin`, 컨셉 이름, 추천 제목 `titleSuggestions`)만 남깁니다. `tracks`는 빈 배열, `is_active`는 `false`입니다. 예전에 sofar 플레이리스트를 담던 표라 이름과 쓰지 않는 열이 남아 있습니다 (정리: [`docs/supabase_unify_sofar_playlists.sql`](docs/supabase_unify_sofar_playlists.sql)).
- **`curation_feed_settings`** (단일 행): 받기 규칙(피드 받기, 받자마자 공개, 확인된 곡만, 곡 수·최소 곡 수·아티스트당 최대), 자동 발행(켜기, 하루 편 수, 후보 밖 조합 섞기), 자동 발행 후보 목록.
- **`curation_feed_catalog`** (단일 행): 피드가 보낸 태그 목록과 태그·조합별로 지금 만들 수 있는지 여부. 관리자 태그 선택지로 쓴다.
- **`curation_feed_requests`**: 관리자 "만들기" 요청. `pending` → `claimed`(피드가 가져감) → `done`(만든 `playlists.id`) / `failed`(이유).
- **RLS**: 모두 켜 두고 정책 없음 (API 서버 service role만 접근).

### 2.5. 감상 기록 테이블 (`play_events`) · 추천 이벤트 테이블 (`recommendation_events`)
전체 스키마는 [`docs/supabase_listening_events.sql`](docs/supabase_listening_events.sql)에 있습니다.

- **`play_events`**: 재생 1회 = 1행. 실제 재생 시간, 완주율, 끝난 이유, 스킵 여부, 재생한 목록(`source_type`), 시작 방식(`trigger`), 기기 기준 시간대·시각·요일, 기기 종류를 저장합니다.
- **`recommendation_events`**: 추천 노출(`impression`)·클릭(`click`)과 알고리즘 버전·응답 ID를 저장합니다.
- **RLS**: 쓰기는 API 서버(service_role)만. `play_events`는 본인 기록만 조회 가능, `recommendation_events`는 정책 없음(서버 전용).
- **보관**: 2년이 지난 기록은 pg_cron 작업이 매일 삭제. 회원 탈퇴 시 API가 즉시 삭제.

---

## 3. 모노레포 구조 및 패키지 정의 (Monorepo Layout)

```text
sofar/
├── apps/
│   ├── web/               # 사용자용 메인 웹 앱 (Vite + React 18)
│   ├── admin/             # 관리자 스튜디오 (Vite + React 18)
│   └── api/               # 백엔드 API 서버 (NestJS 11 + TypeScript)
├── packages/
│   ├── ui/                # 아토믹 디자인 시스템 컴포넌트 라이브러리 (KpiCard, SectionCard 등 관리 화면 공통 포함)
│   ├── assets/            # 브랜드 로고 및 SVG 에셋
│   └── types/             # 공통 TypeScript 타입 정의
├── docs/                  # 기술 명세서 및 가이드라인
├── PRD.md                 # 제품 요구사항 정의서
├── TDD.md                 # 시스템 설계 문서
└── turbo.json             # Turborepo 빌드 캐시 파이프라인
```

---

## 4. 핵심 음악 연동 및 재생 엔진 (Core Music Engine)

### 4.1. 하이브리드 음원 매칭 및 스코어링 (`apps/web/src/utils/youtube.js`)
음원 검색 시 다음 가중치 알고리즘을 적용하여 공식 원곡 음원을 자동 선별합니다:

1. **오피셜 채널/음원 가산점**:
   - `*- Topic` 채널: `+2500점` (YouTube Music Official 오디오 보장)
   - `Official Audio` / `음원`: `+1200점`
   - `Official MV` / `M/V`: `+500점`
2. **재생길이(Duration Delta) 오차 검증**:
   - `|targetSec - candidateSec| <= 3s`: `+1500점` (정밀 원곡)
   - `|targetSec - candidateSec| <= 7s`: `+800점` (MV 전/후주 포함)
   - `|targetSec - candidateSec| > 45s`: `-1500점` (라이브/풀앨범/교차편집 배제)
3. **비선호 키워드 감점 (`-2500점`)**:
   - `비긴어게인`, `킬링보이스`, `복면가왕`, `직캠`, `fancam`, `cover`, `노래방`, `1hour`, `mr`, `inst` 등

### 4.2. 비파괴적 재생 컨텍스트 & 대기열 분리 (`AudioContext.jsx`)
- **Queue (우선 대기열)**: 사용자가 `+` 또는 `대기열 추가`로 명시적 등록한 곡 목록.
- **Playback Context (재생 맥락)**: 차트, 플레이리스트, 앨범 등 현재 재생 중인 배경 목록.
- **연속 재생 우선순위**: `Queue` 소비 ➔ 비어있을 시 `Playback Context` 다음 곡 ➔ `User Playlist` 순환.

### 4.3. LRC 싱크 가사 파서 & 오프셋 보정 루프 (`lrcParser.js`, `LyricsViewer.jsx`)
- `[mm:ss.xx]` 형태의 LRC 타임스탬프를 초 단위(`totalSeconds`) 배열로 파싱.
- 오프셋 값(`offset`)을 실시간 더하여 현재 재생 시간과 대조, 활성 행(`activeIndex`)을 도출하고 부드러운 스크롤(`scrollIntoView({ block: 'center' })`)을 수행.

### 4.4. 감상 기록 수집 및 추천 엔진 (`listeningTelemetry.js`, `apps/api/src/listening/`)
- **수집**: `listeningTelemetry.js`가 곡 하나의 재생 세션을 추적하고(재생 중인 시간만 누적), 끝날 때 `POST /api/events/play`로 보냅니다. 재생 시작 방식은 `markNextPlayTrigger`로 표시합니다.
- **추천**: `GET /api/recommend/home`이 감상 기록·즐겨찾기·플레이리스트로 취향 프로필을 만들고, `recommend.engine.ts`(순수 함수, `hybrid-v1`)가 함께 담긴 곡·비슷한 곡(Deezer 아티스트 라디오)·아티스트 취향·인기도로 점수를 매깁니다.
- 상세: [`docs/recommendation-spec.md`](docs/recommendation-spec.md)

### 4.5. 외부 큐레이션 피드 (`apps/api/src/integrations/curation-feed/`)
- **인증**: `CurationFeedGuard`가 API 키(sha256 비교), 타임스탬프(±300초), HMAC 서명을 검사합니다. 관리자 API는 기존 `AdminGuard`.
- **피드용 엔드포인트** (`/api/integrations/curation-feed`): `GET /config`(설정), `GET /requests`(만들기 요청 가져가기), `POST /requests/:id/fail`, `POST /catalog`(태그 목록), `POST /playlists`(플레이리스트 받기 → 바로 `202`).
- **관리자 엔드포인트** (`/api/admin/curation-feed`): 설정 조회·저장(태그 목록과 처리 상태 포함), 만들기 요청 생성·조회, 일괄 공개·삭제(`playlists/publish` · `playlists/remove`). 제목을 정해 공개하는 것은 일반 플레이리스트 수정(`PATCH /api/admin/user-playlists/:id`)을 씁니다.
- **저장**: 새 플레이리스트는 공식 계정의 비공개 플레이리스트로 만들고(설정에서 "받자마자 공개"를 켜면 공개), 장부(2.4절)에 무엇을 받았는지 남깁니다. 다시 받으면 곡을 바꾸되, 관리자가 고친 제목·표지와 공개 여부는 그대로 둡니다.
- **뒤에서 처리**: 받은 묶음은 한 번에 하나씩 처리합니다(같은 `Idempotency-Key`는 다시 넣지 않음). 새 플레이리스트는 한 번에 8개까지만 만들고 나머지는 미룹니다. 요청으로 만든 편은 결과를 요청 상태에 남깁니다.
- **원곡 매칭** (`ChartService.matchOriginalTrack`): 저장된 매칭 → 검색어 → 대체 표기 순으로 찾고, 재생시간이 15초 넘게 다르면 받지 않습니다. 키 없는 YouTube 검색은 피드용으로 1.5초 간격·하나씩 보내고, 0건이면 확인 검색 후 기다렸다 다시 하며, 끝까지 막히면 5분 쉬고 `SearchUnavailableError`를 던져 그 플레이리스트를 미룹니다.

### 4.6. 플레이리스트 관리 API (`apps/api/src/admin/`, `apps/api/src/playlists/`)
- `GET /api/admin/user-playlists`: 공개된 공유 플레이리스트 전부와 운영 계정의 비공개 플레이리스트. 만든 사람(`owner_official` · `owner_managed` · 핸들)과 외부 피드 정보(`feed`)를 붙입니다. 리스너의 비공개 플레이리스트는 내려보내지 않습니다.
- `POST` · `GET/PATCH/DELETE /api/admin/user-playlists/:id`: 새로 만들면 공식 계정의 플레이리스트가 됩니다. 수록곡은 운영 계정 것만 바꿀 수 있고, 유튜브 영상이 없는 곡은 저장하지 않습니다.
- `POST /api/admin/user-playlists/:id/rematch-videos/{preview,apply}`: 운영 계정 플레이리스트의 곡 정보·영상 다시 매칭.
- `GET /api/admin/genre-playlists`: 음원 차트로 만드는 장르별 인기곡 목록(보기 전용).
- 저장은 `playlist-store.ts`가 맡습니다. 곡 목록을 바꿀 때 남는 곡의 행은 유지해 가사·싱크 보정이 사라지지 않습니다.

---

## 5. 빌드 및 배포 파이프라인 (Build & Deployment)

```bash
# 루트에서 전체 빌드
npm run build

# 정적 분석 린트 검증
npm run lint

# 독립 앱 개발 모드 실행
npm run dev:web    # 포트 5173
npm run dev:admin  # 포트 5174
npm run dev:api    # 포트 3001
```