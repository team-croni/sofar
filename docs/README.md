# sofar Documents Index

이 디렉토리는 `sofar` 프로젝트의 주요 설계 정의서, 기획서, 환경 설정 가이드 등의 문서를 모아둔 곳입니다.

| 문서 파일명 | 최종 수정일 | 수정 요약 | 버전 |
| :--- | :--- | :--- | :--- |
| [admin-dashboard-spec.md](./admin-dashboard-spec.md) | 2026-12-22 | 플레이리스트 관리를 공유 플레이리스트·검토 대기·장르 차트 세 탭으로 정리(테마·추천 분류, 노출 기간 제거), 대시보드 지표 변경 | v1.9.0 |
| [design-system.md](./design-system.md) | 2026-12-01 | 공통 컴포넌트 위치(`@sofar/ui`), `KpiCard`·`SectionCard`, 한글 줄바꿈·관리 화면 배치·상태 색 규칙, `--warning`과 `*-rgb` 토큰, 포커스는 `--border-active` | v1.2.0 |
| [supabase_curation_feed.sql](./supabase_curation_feed.sql) | 2026-12-22 | 외부 큐레이션 피드: 만들기 요청·자동 발행 설정·태그 목록. 받은 플레이리스트는 playlists에 저장 | v1.5.0 |
| [channel-spec.md](./channel-spec.md) | 2026-12-22 | sofar 공식 채널(/@sofar) | v1.2.0 |
| [supabase_profile_handles.sql](./supabase_profile_handles.sql) | 2026-11-24 | 핸들(@아이디) 컬럼·규칙·자동 생성·30일 변경 제한, 브라우저 직접 변경 차단, 표시 이름 정리·사칭 방지, 관리자 핸들 초기화 | v1.1.0 |
| [supabase_profile_demographics.sql](./supabase_profile_demographics.sql) | 2026-11-24 | 출생 연도·성별(선택) 별도 테이블, API만 접근, profiles의 미사용 컬럼 제거 | v1.0.0 |
| [recommendation-spec.md](./recommendation-spec.md) | 2026-12-23 | 추천 탭에서 sofar와 리스너 플레이리스트를 똑같이 다룸, 최대 50개, 관리자 노출 기간 제거 | v1.8.1 |
| [supabase_rec_dashboard.sql](./supabase_rec_dashboard.sql) | 2026-11-24 | 관리자 추천 성과 대시보드 집계 함수 (버전별·일별·팔별·학습·이웃) | v1.0.0 |
| [supabase_rec_cf.sql](./supabase_rec_cf.sql) | 2026-11-23 | 곡별 '함께 들은 곡' 이웃 테이블, 매일 다시 계산하는 함수, cf 팔 허용 | v1.0.0 |
| [supabase_rec_ltr.sql](./supabase_rec_ltr.sql) | 2026-11-23 | 서버 추천 기록(점수 재료), 학습 가중치 버전, 학습 데이터 함수, 2년 자동 파기 | v1.0.0 |
| [supabase_rec_bandit.sql](./supabase_rec_bandit.sql) | 2026-11-23 | 추천 이벤트 arm 컬럼, 팔별 노출·보상 집계 함수, 버전별 성과 비교 쿼리 | v1.0.0 |
| [supabase_playlist_signals.sql](./supabase_playlist_signals.sql) | 2026-11-20 | 플레이리스트 반응·조회·공유 유입·관심 없음 테이블, 사람 수 기준 집계 함수, 2년 자동 파기 | v1.0.0 |
| [supabase_listening_events.sql](./supabase_listening_events.sql) | 2026-11-20 | 감상 기록·추천 이벤트 테이블, 2년 자동 파기 예약 작업, 연령·성별 선택 컬럼 | v1.0.0 |
| [legal-privacy-policy-guide.md](./legal-privacy-policy-guide.md) | 2026-11-23 | 다른 이용자 감상 기록의 비식별 집계('함께 들은 곡')를 추천에 활용함을 명시 | v2.4.0 |
| [manual-youtube-matching-sidebar.md](./manual-youtube-matching-sidebar.md) | 2026-08-13 | 관리자 수동 매칭 오른쪽 사이드바 (노래/유튜브 검색 패널, Drag&Drop 기능) 규격 작성 | v1.1.0 |
| [supabase_curated_playlists.sql](./supabase_curated_playlists.sql) | 2026-12-22 | 외부 큐레이션 피드 장부 테이블 (sofar 플레이리스트 저장은 playlists로 옮김) | v2.0.0 |
| [supabase_unify_sofar_playlists.sql](./supabase_unify_sofar_playlists.sql) | 2026-12-22 | (선택) sofar 플레이리스트 통합 뒤 쓰지 않는 표와 열 정리 | v1.0.0 |
| [category-playlists-spec.md](./category-playlists-spec.md) | 2026-12-22 | 홈 플레이리스트 섹션을 추천·장르 두 탭으로, sofar 플레이리스트를 공유 플레이리스트로 통합 | v2.0.0 |
| [supabase_profile_settings.sql](./supabase_profile_settings.sql) | 2026-11-19 | 내 정보·설정 페이지용 프로필 설정값, 가입일, 프로필 이미지 버킷 | v1.0.0 |
| [supabase_now_playing_theme.sql](./supabase_now_playing_theme.sql) | 2026-12-22 | 플레이리스트별 Now Playing 테마(배경·파티클·어둡기·워터마크) 컬럼 | v1.2.0 |
| [supabase_trending_tracks_optimization.sql](./supabase_trending_tracks_optimization.sql) | 2026-08-21 | 가사 조회 인덱스 및 뜨고 있는 음악 랭킹 집계 함수 | v1.0.0 |
| [playback-system-spec.md](./playback-system-spec.md) | 2026-08-07 | 오디오 플레이어 재생 컨텍스트 & 대기열(Queue) 아키텍처 및 작동 규격 문서 신규 작성 | v1.0.0 |
| [production-deployment-guide.md](./production-deployment-guide.md) | 2026-12-22 | sofar 공식 계정 만들기, 예전 sofar 플레이리스트 옮기기 | v1.4.0 |
| [PRD.md](../PRD.md) | 2026-12-22 | sofar 플레이리스트 통합, 테마 분류 제거, 공유 플레이리스트 관리(F-ADMN-09) | v2.5.0 |
| [TDD.md](../TDD.md) | 2026-12-22 | sofar 공식 계정, 외부 피드 장부, 플레이리스트 관리 API(4.6) | v2.4.0 |
| [README.md](../README.md) | 2026-12-22 | 관리자 스튜디오에 공유 플레이리스트 관리 반영 | v2.4.0 |

