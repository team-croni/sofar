/**
 * 기본 아바타 색: 계정 ID로 정해 계정마다 고정한다 (닉네임을 바꿔도 그대로).
 * API(apps/api/src/account/avatar-color.ts)와 같은 계산이어야 한다. 색 수는 Avatar.jsx의 그라디언트 수.
 *
 * 익명으로 공유한 플레이리스트에는 쓰지 않는다 (색으로 작성자 계정을 짐작할 수 없게).
 */
export const AVATAR_COLOR_COUNT = 4;

export function avatarColorIndex(userId) {
  if (!userId) return null;
  let h = 0x811c9dc5;
  const s = String(userId).toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % AVATAR_COLOR_COUNT;
}
