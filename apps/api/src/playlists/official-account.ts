import { supabaseRest } from '../listening/supabase-rest';

/**
 * sofar 공식 계정. sofar가 만든 플레이리스트도 이 계정이 가진 평범한 공유 플레이리스트(playlists)로 둔다.
 * 그래서 좋아요·조회·공유 링크·채널·추천이 리스너의 것과 똑같이 동작한다.
 *
 * 계정은 핸들로 찾는다. 'sofar'로 시작하는 핸들은 예약어라 일반 사용자는 가질 수 없다
 * (docs/supabase_profile_handles.sql의 handle_problem). 만드는 방법: docs/production-deployment-guide.md
 */
export const OFFICIAL_HANDLE = 'sofar';
/** 공식 계정 플레이리스트에 보이는 작성자 이름 */
export const OFFICIAL_AUTHOR = 'sofar';

export class OfficialAccountMissingError extends Error {
  constructor() {
    super(
      `sofar 공식 계정(@${OFFICIAL_HANDLE})을 찾지 못했습니다. 배포 가이드의 '공식 계정 만들기'를 확인해 주세요.`,
    );
  }
}

let cachedId: string | null = null;

/** 공식 계정의 사용자 ID. 한 번 찾으면 바뀌지 않으므로 계속 쓴다 */
export async function officialAccountId(): Promise<string> {
  if (cachedId) return cachedId;
  const res = await supabaseRest<Array<{ id: string }>>(
    `profiles?handle=eq.${OFFICIAL_HANDLE}&select=id&limit=1`,
  );
  const id = res.data?.[0]?.id;
  if (!id) throw new OfficialAccountMissingError();
  cachedId = id;
  return id;
}

/** 테스트용: 찾아 둔 계정을 잊는다 */
export function forgetOfficialAccount() {
  cachedId = null;
}
