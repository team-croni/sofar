-- 앨범아트 고화질 일괄 치환 (1회성)
-- 수집기 자동화로 들어온 곡 이미지가 iTunes 100x100 주소(…/100x100bb.jpg)로 저장되어 흐리게 보이던 문제를 고칩니다.
-- 같은 주소에서 크기 부분만 600x600으로 바꾸면 고화질 이미지가 나옵니다. (이후 새로 들어오는 곡은 API에서 600x600으로 저장)
-- 대상: curated_playlists.tracks(JSONB) 안의 artwork, 그리고 cover.
-- 여러 번 실행해도 결과는 같습니다.
-- (2026-12-22: 곡이 tracks 표로 옮겨 가면서 더 실행할 필요가 없습니다. tracks에는 앨범아트를 저장하지 않습니다.)

-- 1) 미리보기: 바뀔 플레이리스트 수
SELECT count(*) AS playlists_to_fix
FROM public.curated_playlists
WHERE tracks::text LIKE '%/100x100bb.%'
   OR cover LIKE '%/100x100bb.%';

-- 2) 치환
BEGIN;

UPDATE public.curated_playlists
SET tracks = regexp_replace(tracks::text, '/100x100bb\.', '/600x600bb.', 'g')::jsonb
WHERE tracks::text LIKE '%/100x100bb.%';

UPDATE public.curated_playlists
SET cover = regexp_replace(cover, '/100x100bb\.', '/600x600bb.', 'g')
WHERE cover LIKE '%/100x100bb.%';

COMMIT;

-- 3) 확인: 0이어야 합니다
SELECT count(*) AS remaining
FROM public.curated_playlists
WHERE tracks::text LIKE '%/100x100bb.%'
   OR cover LIKE '%/100x100bb.%';
