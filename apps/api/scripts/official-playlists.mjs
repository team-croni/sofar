#!/usr/bin/env node
/**
 * sofar 공식 계정을 만들고, 예전에 curated_playlists에 있던 sofar 플레이리스트를
 * 평범한 공유 플레이리스트(playlists · tracks)로 옮긴다. (Node 20 이상)
 *
 *   node apps/api/scripts/official-playlists.mjs <단계> [--apply]
 *
 * --apply가 없으면 무엇을 할지만 보여 주고 아무것도 바꾸지 않는다. 여러 번 실행해도 두 번 만들지 않는다.
 *
 * 단계
 *   account  공식 계정(@sofar)을 만들고 로고를 프로필 이미지로 올린다. 새 환경에서는 이 단계만 하면 된다
 *   copy     옛 플레이리스트를 비공개로 복사한다. 새 API를 배포하기 전에 해도 앱에 보이는 것은 그대로다
 *   switch   새 API를 배포한 뒤 실행한다. 노출 중이던 것을 공개하고 옛 행을 내린다
 *            (노출 기간이 있던 계절 플레이리스트는 비공개로 두어 '검토 대기'에서 정하게 한다)
 *
 * 환경 변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (apps/api/.env와 같은 값)
 * copy · switch는 바꾸기 전에 관련 표를 BACKUP_DIR(기본: 임시 폴더)에 저장한다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HANDLE = 'sofar';
const NAME = 'sofar';
const EMAIL = 'official@managed.sofar.invalid';
const LOGO = new URL('../../web/public/web-app-manifest-512x512.png', import.meta.url);

const step = process.argv[2];
const apply = process.argv.includes('--apply');
const { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: KEY } = process.env;
if (!['account', 'copy', 'switch'].includes(step) || !URL_ || !KEY) {
  console.error('사용법: official-playlists.mjs <account|copy|switch> [--apply] (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 필요)');
  process.exit(1);
}

async function call(path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path.split('?')[0]} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const rest = (path, init) => call(`/rest/v1/${path}`, init);
const enc = encodeURIComponent;

function backup(name, rows) {
  const dir = process.env.BACKUP_DIR || join(tmpdir(), 'sofar-backup');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${name}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(rows, null, 1), { mode: 0o600 });
  console.log(`백업: ${file} (${rows.length}행)`);
}

const officialProfile = async () =>
  (await rest(`profiles?handle=eq.${HANDLE}&select=id,avatar_url`))[0] ?? null;
const officialId = async () => (await officialProfile())?.id ?? null;

/** 채널과 목록에 보이는 프로필 이미지. 앱은 avatars 버킷에 있는 이미지만 보여 준다 */
async function ensureAvatar(profile) {
  if (profile?.avatar_url) return;
  console.log('로고를 프로필 이미지로 올립니다.');
  if (!apply) return;
  const path = `avatars/${profile.id}/avatar-${Date.now()}.png`;
  const res = await fetch(`${URL_}/storage/v1/object/${path}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'image/png' },
    body: readFileSync(LOGO),
  });
  if (!res.ok) throw new Error(`프로필 이미지 올리기 실패 (${res.status}) ${(await res.text()).slice(0, 200)}`);
  await rest(`profiles?id=eq.${profile.id}`, {
    method: 'PATCH',
    prefer: 'return=minimal',
    body: { avatar_url: `${URL_}/storage/v1/object/public/${path}` },
  });
}

async function ensureAccount() {
  const found = await officialProfile();
  if (found) {
    console.log(`공식 계정이 이미 있습니다: ${found.id}`);
    await ensureAvatar(found);
    return;
  }
  console.log(`공식 계정을 만듭니다: @${HANDLE} (${EMAIL}, 비밀번호 없음 · 로그인하지 않는 계정)`);
  if (!apply) return ensureAvatar(null);
  const user = await call('/auth/v1/admin/users', {
    method: 'POST',
    body: {
      email: EMAIL,
      email_confirm: true,
      user_metadata: { display_name: NAME },
      // 관리자 화면에서 운영 계정으로 다룬다 (본인이 바꿀 수 없는 값)
      app_metadata: { managed: true },
    },
  });
  // 예약 핸들은 service_role만 정할 수 있다 (docs/supabase_profile_handles.sql)
  await rest('profiles?on_conflict=id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: { id: user.id, email: EMAIL, username: NAME, handle: HANDLE },
  });
  const created = await officialProfile();
  if (created?.id !== user.id) throw new Error('핸들이 저장되지 않았습니다. profiles를 확인해 주세요.');
  console.log(`만들었습니다: ${user.id}`);
  await ensureAvatar(created);
}

const loadRows = () => rest('curated_playlists?select=*&order=created_at.asc');
/** 옮긴 플레이리스트 id. 옛 행의 external_meta에 적어 두어 다시 실행해도 두 번 만들지 않는다 */
const movedId = (row) => row.external_meta?.playlistId ?? null;

async function copy() {
  const rows = await loadRows();
  const todo = rows.filter((r) => !movedId(r) && (r.tracks || []).length > 0);
  console.log(`옮길 플레이리스트 ${todo.length}개 (전체 ${rows.length}개)`);
  const userId = await officialId();
  if (!userId) {
    console.log('공식 계정이 없습니다. account 단계를 먼저 실행하세요.');
    if (apply) process.exit(1);
  }
  if (apply && todo.length) backup('curated_playlists', rows);

  for (const row of todo) {
    const tracks = row.tracks.filter((t) => t.youtube_video_id);
    const dropped = row.tracks.length - tracks.length;
    console.log(`- ${row.title} (${tracks.length}곡${dropped ? `, 영상 없는 ${dropped}곡은 빠짐` : ''})`);
    if (!apply) continue;
    const [created] = await rest('playlists', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        user_id: userId,
        author: NAME,
        title: row.title,
        cover_url: row.cover || null,
        is_public: false,
        created_at: row.created_at,
        now_playing_theme: row.now_playing_theme ?? null,
      },
    });
    try {
      await rest('tracks', {
        method: 'POST',
        prefer: 'return=minimal',
        body: tracks.map((t, sequence) => ({
          playlist_id: created.id,
          youtube_video_id: t.youtube_video_id,
          custom_title: t.custom_title || '',
          custom_artist: t.custom_artist || '',
          sequence,
        })),
      });
      await rest(`curated_playlists?id=eq.${enc(row.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { external_meta: { ...(row.external_meta || {}), playlistId: created.id } },
      });
    } catch (e) {
      await rest(`tracks?playlist_id=eq.${created.id}`, { method: 'DELETE' });
      await rest(`playlists?id=eq.${created.id}`, { method: 'DELETE' });
      throw e;
    }
  }
}

async function switchOver() {
  const rows = await loadRows();
  const missing = rows.filter((r) => !movedId(r) && (r.tracks || []).length > 0);
  if (missing.length) {
    console.log(`아직 복사하지 않은 플레이리스트가 ${missing.length}개 있습니다. copy 단계를 먼저 실행하세요.`);
    process.exit(1);
  }
  const active = rows.filter((r) => r.is_active && movedId(r));
  const seasonal = (r) => Boolean(r.season_start && r.season_end);
  const requests = await rest('curation_feed_requests?select=*&playlist_id=not.is.null');
  if (apply && active.length) {
    backup('curated_playlists', rows);
    backup('curation_feed_requests', requests);
  }

  for (const row of active) {
    const makePublic = !seasonal(row);
    console.log(`- ${row.title}: ${makePublic ? '공개' : '비공개로 둠 (노출 기간이 있던 플레이리스트)'}`);
    if (!apply) continue;
    if (makePublic) {
      await rest(`playlists?id=eq.${movedId(row)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { is_public: true },
      });
    }
    // 외부 피드 행은 장부로 남기고(곡은 비움), 나머지는 내려 두기만 한다
    await rest(`curated_playlists?id=eq.${enc(row.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { is_active: false, ...(row.source === 'curation_feed' ? { tracks: [] } : {}) },
    });
  }

  // 만들기 요청이 가리키는 곳도 새 플레이리스트로 바꾼다
  const byOld = new Map(rows.map((r) => [r.id, movedId(r)]));
  for (const req of requests) {
    const next = byOld.get(req.playlist_id);
    if (!next) continue;
    console.log(`- 만들기 요청 ${req.id}: 새 플레이리스트로 연결`);
    if (apply)
      await rest(`curation_feed_requests?id=eq.${enc(req.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { playlist_id: next },
      });
  }
}

await { account: ensureAccount, copy, switch: switchOver }[step]();
console.log(apply ? '끝났습니다.' : '\n확인만 했습니다. 실제로 바꾸려면 --apply를 붙이세요.');
