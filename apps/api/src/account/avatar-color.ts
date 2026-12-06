/**
 * 기본 아바타 색 번호: 계정 ID로 정해 계정마다 고정한다 (닉네임을 바꿔도 그대로).
 * 웹(apps/web/src/utils/avatarColor.js)과 같은 계산이어야 한다. 색 수는 웹 Avatar.jsx의 그라디언트 수.
 * 익명으로 공유한 플레이리스트에는 내보내지 않는다 (색으로 작성자 계정을 짐작할 수 없게).
 */
export const AVATAR_COLOR_COUNT = 4;

export function avatarColorIndex(userId?: string | null): number | null {
  if (!userId) return null;
  let h = 0x811c9dc5;
  const s = String(userId).toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % AVATAR_COLOR_COUNT;
}
