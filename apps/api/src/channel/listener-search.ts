/**
 * 리스너(채널) 검색의 검색어 해석 · 맞추기 규칙. 네트워크와 무관한 순수 함수만 둔다.
 *
 * - '@핸들': 핸들이 정확히 같은 채널 하나. 주소(/@handle)로 이미 열 수 있는 범위와 같다
 * - 그 밖: 닉네임. 공개 플레이리스트에 닉네임을 표시한 사람만 (거르기는 ChannelService가 한다)
 */
import { handleFormatProblem, normalizeHandle } from '../account/handle';

/** 닉네임 길이 (DB display_name_problem과 같음) */
const NICKNAME_MIN = 2;
const NICKNAME_MAX = 20;

export type ListenerQuery =
  { kind: 'handle'; handle: string } | { kind: 'nickname'; nickname: string };

/** 띄어쓰기 · 대소문자를 가리지 않고 비교할 값 */
const compact = (value: string) =>
  value.normalize('NFC').replace(/\s+/g, '').toLowerCase();

/** 검색어를 해석한다. 맞는 사람이 있을 수 없는 검색어면 null (DB에 묻지 않는다) */
export function parseListenerQuery(input: unknown): ListenerQuery | null {
  const text = typeof input === 'string' ? input.normalize('NFC').trim() : '';
  if (text.startsWith('@')) {
    const handle = normalizeHandle(text);
    return handleFormatProblem(handle) ? null : { kind: 'handle', handle };
  }
  const nickname = compact(text);
  const length = [...nickname].length;
  // 기호뿐인 검색어는 뺀다. 한 글자는 너무 많은 사람이 맞는다
  if (length < NICKNAME_MIN || length > NICKNAME_MAX) return null;
  return /[\p{L}\p{N}]/u.test(nickname) ? { kind: 'nickname', nickname } : null;
}

/**
 * 닉네임을 찾는 정규식 (PostgREST imatch, 대소문자 무시). 모바일 앱의 플레이리스트 검색(playlistMatch.ts)과 같은 규칙.
 * - 글자 사이의 띄어쓰기는 있어도 없어도 맞는다: 밤산책 = 밤 산책
 * - 영어 · 숫자로 시작하면 낱말 첫머리에서만 맞는다: IU가 Genius에 걸리지 않게
 */
export function nicknamePattern(nickname: string): string {
  const body = [...nickname]
    .map((char) => char.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
    .join('\\s*');
  return /^[0-9a-z]/i.test(nickname) ? `(^|[^0-9A-Za-z])${body}` : body;
}

/** 똑같은 닉네임 → 앞부분이 같은 것 → 가운데에 든 것. 같은 단계에서는 받은 순서를 지킨다 */
export function rankByNickname<T extends { username?: string | null }>(
  rows: T[],
  nickname: string,
): T[] {
  const score = (row: T) => {
    const name = compact(row.username ?? '');
    if (name === nickname) return 0;
    return name.startsWith(nickname) ? 1 : 2;
  };
  return rows
    .map((row) => ({ row, score: score(row) }))
    .sort((a, b) => a.score - b.score)
    .map(({ row }) => row);
}
