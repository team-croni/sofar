# sofar Documents Index

이 디렉토리는 `sofar` 프로젝트의 주요 설계 정의서, 기획서, 환경 설정 가이드 등의 문서를 모아둔 곳입니다.

| 문서 파일명 | 최종 수정일 | 수정 요약 | 버전 |
| :--- | :--- | :--- | :--- |
| [admin-dashboard-spec.md](./admin-dashboard-spec.md) | 2026-12-03 | 만들기 요청의 세부 조건(발매 연도·최근 발표곡·국내/해외·알려진 정도·빼는 태그·아티스트·곡 수) · 자동화 설정(`/automation`: 바로 만들기·자동 발행·받기 규칙), 외부 피드 탭(제목 정하고 게시, 일괄 처리) 추가 | v1.7.1 |
| [design-system.md](./design-system.md) | 2026-12-01 | 공통 컴포넌트 위치(`@sofar/ui`), `KpiCard`·`SectionCard`, 한글 줄바꿈·관리 화면 배치·상태 색 규칙, `--warning`과 `*-rgb` 토큰, 포커스는 `--border-active` | v1.2.0 |
| [supabase_curation_feed.sql](./supabase_curation_feed.sql) | 2026-12-02 | 외부 큐레이션 피드: 만들기 요청 세부 조건 열(`curation_feed_requests.options`) · 블록 3 태그 목록(`curation_feed_catalog`), 4 사용하지 않는 열 정리, 5 만들기 요청(`curation_feed_requests`)·자동 발행 설정 열 | v1.4.0 |
| [channel-spec.md](./channel-spec.md) | 2026-11-24 | 채널(공개 프로필, /@handle): 보여 주는 항목, 익명·정지 처리, API | v1.0.0 |
| [supabase_profile_handles.sql](./supabase_profile_handles.sql) | 2026-11-24 | 핸들(@아이디) 컬럼·규칙·자동 생성·30일 변경 제한, 브라우저 직접 변경 차단, 표시 이름 정리·사칭 방지, 관리자 핸들 초기화 | v1.1.0 |
| [supabase_profile_demographics.sql](./supabase_profile_demographics.sql) | 2026-11-24 | 출생 연도·성별(선택) 별도 테이블, API만 접근, profiles의 미사용 컬럼 제거 | v1.0.0 |
| [recommendation-spec.md](./recommendation-spec.md) | 2026-12-02 | 홈 추천을 곡 목록(자주 듣는 아티스트, 비슷한 곡, 인기 등)으로 나누고, 플레이리스트 추천은 추천 탭으로 이동, 계절·기념일 목록과 곡 목록 최대 5줄 | v1.7.0 |
| [supabase_rec_dashboard.sql](./supabase_rec_dashboard.sql) | 2026-11-24 | 관리자 추천 성과 대시보드 집계 함수 (버전별·일별·팔별·학습·이웃) | v1.0.0 |
| [supabase_rec_cf.sql](./supabase_rec_cf.sql) | 2026-11-23 | 곡별 '함께 들은 곡' 이웃 테이블, 매일 다시 계산하는 함수, cf 팔 허용 | v1.0.0 |
| [supabase_rec_ltr.sql](./supabase_rec_ltr.sql) | 2026-11-23 | 서버 추천 기록(점수 재료), 학습 가중치 버전, 학습 데이터 함수, 2년 자동 파기 | v1.0.0 |
| [supabase_rec_bandit.sql](./supabase_rec_bandit.sql) | 2026-11-23 | 추천 이벤트 arm 컬럼, 팔별 노출·보상 집계 함수, 버전별 성과 비교 쿼리 | v1.0.0 |
| [supabase_playlist_signals.sql](./supabase_playlist_signals.sql) | 2026-11-20 | 플레이리스트 반응·조회·공유 유입·관심 없음 테이블, 사람 수 기준 집계 함수, 2년 자동 파기 | v1.0.0 |
| [supabase_listening_events.sql](./supabase_listening_events.sql) | 2026-11-20 | 감상 기록·추천 이벤트 테이블, 2년 자동 파기 예약 작업, 연령·성별 선택 컬럼 | v1.0.0 |
| [legal-privacy-policy-guide.md](./legal-privacy-policy-guide.md) | 2026-11-23 | 다른 이용자 감상 기록의 비식별 집계('함께 들은 곡')를 추천에 활용함을 명시 | v2.4.0 |
| [manual-youtube-matching-sidebar.md](./manual-youtube-matching-sidebar.md) | 2026-08-13 | 관리자 수동 매칭 오른쪽 사이드바 (노래/유튜브 검색 패널, Drag&Drop 기능) 규격 작성 | v1.1.0 |
| [youtube-curated-spec.md](./youtube-curated-spec.md) | 2026-08-11 | Last.fm 기반 한국 테마 후보 생성 및 수익화 전환용 관리자 확정본 운영 | v3.0.0 |
| [supabase_curated_playlists.sql](./supabase_curated_playlists.sql) | 2026-08-12 | 관리자 큐레이션 플레이리스트 저장 테이블 (장르 카테고리 추가) | v1.1.0 |
| [category-playlists-spec.md](./category-playlists-spec.md) | 2026-12-02 | 섹션명 '플레이리스트', 탭을 추천·장르·테마로 개편(상황은 테마로 합침), 인기 순위와 위치·너비 교체, 테마 노출 기간 | v1.3.0 |
| [supabase_profile_settings.sql](./supabase_profile_settings.sql) | 2026-11-19 | 내 정보·설정 페이지용 프로필 설정값, 가입일, 프로필 이미지 버킷 | v1.0.0 |
| [supabase_now_playing_theme.sql](./supabase_now_playing_theme.sql) | 2026-11-29 | 플레이리스트별 Now Playing 테마(배경·파티클·어둡기·워터마크) 컬럼, 관리자 큐레이션에도 같은 열 추가 | v1.1.0 |
| [supabase_trending_tracks_optimization.sql](./supabase_trending_tracks_optimization.sql) | 2026-08-21 | 가사 조회 인덱스 및 뜨고 있는 음악 랭킹 집계 함수 | v1.0.0 |
| [playback-system-spec.md](./playback-system-spec.md) | 2026-08-07 | 오디오 플레이어 재생 컨텍스트 & 대기열(Queue) 아키텍처 및 작동 규격 문서 신규 작성 | v1.0.0 |
| [production-deployment-guide.md](./production-deployment-guide.md) | 2026-08-20 | Supabase Auth Hook / OAuth / Email Templates 규격 및 관리자 CORS 인프라 점검 가이드 최신화 | v1.3.0 |
| [PRD.md](../PRD.md) | 2026-12-01 | 외부 큐레이션 피드(F-ADMN-05~08: 받기, 바로 만들기, 자동 발행, 제목 정하고 게시) 반영 | v2.4.0 |
| [TDD.md](../TDD.md) | 2026-12-01 | 외부 큐레이션 피드 스키마, `integrations/curation-feed` 모듈(4.5), 공통 `SectionCard` 반영 | v2.3.0 |
| [README.md](../README.md) | 2026-12-01 | 관리자 스튜디오에 외부 큐레이션 피드·자동화 설정 추가 | v2.3.0 |

