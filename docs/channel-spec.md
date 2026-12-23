# 채널(공개 프로필) 명세서

- **Date**: 2026-12-22
- **Version**: v1.2.0 (2026-12-22 sofar 공식 채널)
- **관련 코드**: `apps/api/src/channel/`, `apps/web/src/pages/ChannelPage.jsx`, `apps/web/src/hooks/useChannel.js`, `apps/web/src/components/home/PlaylistAuthor.jsx`
- **관련 스키마**: [supabase_profile_handles.sql](./supabase_profile_handles.sql) (핸들), [supabase_channel_follows.sql](./supabase_channel_follows.sql) (팔로우)

리스너마다 핸들 주소(`/@handle`)로 들어가는 공개 페이지가 있습니다. 앞으로 피드·팔로우 같은 기능을 얹을 기반입니다.

## 1. 주소
- `/@handle` (대소문자 구분 없음). 앱 라우트 `/:channelPath`에서 `@`로 시작하는 경로만 채널로 보고, 나머지 한 단계 경로는 전처럼 홈으로 보냅니다.
- 핸들을 바꾸면 이전 주소는 더 이상 열리지 않습니다 (이전 핸들은 30일 동안 다른 사람이 가져갈 수 없음).

## 2. 보여 주는 것
| 항목 | 비고 |
| :--- | :--- |
| 닉네임, 핸들 | |
| 프로필 이미지 | 직접 올린 이미지만 (Google 사진은 쓰지 않음) |
| 가입 연월 | |
| 공개 플레이리스트 | 익명('익명의 리스너')으로 공유한 것과 곡이 없는 것은 제외 |
| 플레이리스트·곡·받은 좋아요 수 | 좋아요는 `get_playlist_signal_stats`와 같은 기준 (가입 3일 이상 계정만) |
| 팔로워 수 | API가 누구에게나 줍니다. 모바일 앱은 모든 채널에 보여 주고, 웹은 아직 내 채널에서만 보여 줍니다 |
| 팔로잉 수, 팔로워·팔로잉 목록 | **내 채널에서만** 보입니다. 목록은 최근 순 100명까지, 핸들이 있는 계정만 |

머리 배경: 프로필 이미지의 대표 색 한 가지를 어두운 톤(OKLCH 밝기 0.36, 채도 최대 0.075)으로 깔고 아래로 페이지 배경에 녹입니다. 이미지가 없으면 기본 아바타의 대표 색(기본 아바타 색은 계정 ID로 정해 계정마다 고정, API `avatarColor`·`authorColor`, 익명 공유에는 보내지 않음), 이미지를 읽지 못하면(CORS) 무채색입니다. 밝기를 고정해 어떤 이미지여도 이름·핸들이 잘 읽힙니다 (`utils/channelTone.js`).

보여 주지 않는 것: 이메일, 출생 연도·성별, 감상 기록, 비공개 플레이리스트.

## 3. 익명·정지
- 설정의 '공유 플레이리스트에 닉네임 표시'를 끄면 채널에 플레이리스트를 하나도 보여 주지 않습니다 (익명 플레이리스트가 채널과 연결되지 않게).
- 익명으로 공유한 플레이리스트에는 서버가 작성자 핸들(`authorHandle`)을 내보내지 않아 채널 링크가 생기지 않습니다.
- 정지된 계정의 채널은 없는 채널(404)로 다룹니다.

## 4. 팔로우
- 로그인한 리스너는 다른 채널을 팔로우할 수 있습니다. 내 채널은 팔로우할 수 없습니다 (API와 DB CHECK 둘 다).
- 다른 사람 채널 머리의 `팔로우` 버튼. 팔로우 중이면 `팔로우 취소` 버튼으로 바뀌고, 누르면 바로 취소됩니다. 비회원이 누르면 로그인 안내 토스트.
- 팔로잉 수와 팔로워·팔로잉 목록은 채널 주인만 봅니다. 내 채널 프로필 줄의 `팔로워 N`·`팔로잉 N`을 누르면 목록 모달이 열리고, 사람을 누르면 그 채널로 이동합니다. (채널 탭은 `플레이리스트`·`정보`만)
- 저장은 `channel_follows (follower_id, followee_id)` 한 줄. 쓰기·읽기는 API 서버(service_role)만 합니다.
- 어뷰징 방지: 계정당 분당 30회(팔로우·취소 합산), 한 계정이 팔로우할 수 있는 채널은 2,000개까지.
- 탈퇴하면 그 사람의 팔로우·팔로워 관계가 함께 지워집니다 (`account.service` + ON DELETE CASCADE).
- 추천: 팔로우한 채널의 공유 플레이리스트를 홈 추천 탭 앞쪽에 둡니다 ([recommendation-spec.md](./recommendation-spec.md) 5.3).

## 5. sofar 공식 채널 (`/@sofar`)
- sofar가 만든 플레이리스트도 공식 계정이 가진 공유 플레이리스트라, 채널·팔로우·좋아요가 리스너와 똑같이 동작합니다.
- `sofar`로 시작하는 핸들은 예약어라 일반 사용자가 가질 수 없습니다. 화면은 `authorHandle === 'sofar'`이면 로고를 아바타로 씁니다.
- 계정을 만드는 방법은 [production-deployment-guide.md](./production-deployment-guide.md) 4.1절.

## 6. API
- `GET /api/channels/:handle` (로그인 불필요): `{ handle, nickname, avatarUrl, joinedAt, stats: { playlists, tracks, likes, followers }, playlists[], viewer }`
  - 채널 주인이 보면 `stats`에 `following`이 더 들어갑니다
  - `viewer`: 로그인 상태면 `{ following, isSelf }`, 아니면 `null`
- `GET /api/channels/:handle/followers`, `GET /api/channels/:handle/following` (채널 주인만, 아니면 404): `{ users: [{ handle, nickname, avatarUrl }] }`
- `PUT /api/channels/:handle/follow`, `DELETE /api/channels/:handle/follow` (로그인 필요): `{ following }`
- `channel_follows` 테이블이 없는 DB(SQL 실행 전)에서는 수가 0, 목록이 비어 있고, 팔로우는 '저장하지 못했습니다'로 실패합니다.
- 서버 캐시 60초, IP당 분당 120회 제한 (핸들 수집 방지)
- 없는 핸들·예약어·정지 계정은 404

## 7. 채널로 가는 길
- 플레이리스트 카드의 작성자(아바타·이름)를 누르면 그 사람의 채널로 이동합니다 (카드 재생·열기와 분리).
- 내 정보의 '내 채널' 버튼

## 8. 다음 단계
- 플레이리스트 작성자를 `playlists.author` 문자열이 아니라 프로필(닉네임·핸들)에서 읽도록 바꾸기
- 팔로우한 채널의 새 플레이리스트 피드·알림, 채널 소개 글, 대표 플레이리스트 고정
