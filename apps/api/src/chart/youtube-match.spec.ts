import {
  channelBadgeOf,
  consensusDuration,
  hasKeyword,
  isNonOriginalVersion,
  parsePlayability,
  scoreAudioCandidate,
} from './youtube-match';

describe('youtube-match', () => {
  describe('hasKeyword', () => {
    it('영문 키워드는 단어 단위로만 찾는다', () => {
      expect(hasKeyword('i am alive', 'live')).toBe(false);
      expect(hasKeyword('deliver me', 'live')).toBe(false);
      expect(hasKeyword('mrs green apple', 'mr')).toBe(false);
      expect(hasKeyword('song (live ver.)', 'live')).toBe(true);
      expect(hasKeyword('good day (inst)', 'inst')).toBe(true);
    });
    it('기호 키워드는 바로 붙어 있어도 찾는다', () => {
      expect(hasKeyword('좋은 날 @iu concert', '@')).toBe(true);
    });
    it('한글 키워드는 포함 여부로 찾는다', () => {
      expect(hasKeyword('[라이브]좋은날', '라이브')).toBe(true);
    });
  });

  describe('isNonOriginalVersion', () => {
    it.each([
      '예뻤어 (You Were Beautiful) (Short Ver.2)-DAY6',
      '모든 날, 모든 순간 (Every Day, Every Moment (Winter Ver.))',
      '헤어지자 말해요 - 박재정 & 설윤 (JAYKEEOUT Ver.)',
      'DAY6 2ND WORLD TOUR GRAVITY',
      '아이유와 판듀가 되기 위한 좋은 날 《Fantastic Duo 2》',
      'WOODZ - Drowning (Empty Arena)',
      'Hype Boy (sped up)',
    ])('다른 버전으로 본다: %s', (title) => {
      expect(isNonOriginalVersion(title, 'someone', '')).toBe(true);
    });

    it('라디오 방송국 채널 영상은 제목에 live가 없어도 다른 버전으로 본다', () => {
      expect(
        isNonOriginalVersion(
          `정승환 "비가 온다(It's Raining)" [온주완의 뮤직쇼]`,
          'KBS KONG',
          '',
        ),
      ).toBe(true);
      expect(isNonOriginalVersion('아이유 - 좋은 날', 'MBC kpop', '')).toBe(
        true,
      );
      expect(
        isNonOriginalVersion('Radio - 노래', 'someone', 'radio 노래'),
      ).toBe(false);
    });

    it.each([
      "After You've Gone (넘쳐흘러) (By M.C The Max(엠씨더맥스))",
      'Lemon (Originally Performed by 米津玄師)',
      '좋은 날 (원곡: 아이유)',
      'Shape of You (In the Style of Ed Sheeran)',
    ])('원곡 가수를 따로 적은 커버·노래방 음원: %s', (title) => {
      expect(isNonOriginalVersion(title, 'Release - Topic', '')).toBe(true);
    });

    it('붙여 쓴 방송국 채널명도 방송 영상으로 본다', () => {
      expect(
        isNonOriginalVersion(
          '장윤정 - 어머나, Music Camp 20050212',
          'MBCkpop',
          '',
        ),
      ).toBe(true);
    });

    it('feat·prod 표기는 커버로 보지 않는다', () => {
      expect(isNonOriginalVersion('너의 의미 (feat. 김창완)', 'x', '')).toBe(
        false,
      );
      expect(isNonOriginalVersion('Song (Prod. by Someone)', 'x', '')).toBe(
        false,
      );
    });

    it('원곡 제목은 다른 버전으로 보지 않는다', () => {
      expect(
        isNonOriginalVersion('NewJeans (뉴진스) - Hype Boy', 'K MUSIC', ''),
      ).toBe(false);
      expect(isNonOriginalVersion('I Am Alive', 'Artist', '')).toBe(false);
    });

    it('검색어에 같은 표기가 있으면 감점하지 않는다', () => {
      expect(
        isNonOriginalVersion(
          '봄날 (Acoustic Ver.)',
          'x',
          '봄날 acoustic ver 방탄소년단',
        ),
      ).toBe(false);
    });
  });

  describe('scoreAudioCandidate', () => {
    const q = '좋은 날 아이유';
    it('공식 아티스트 채널 음원이 팬 업로드 가사 영상보다 앞선다', () => {
      const artist = scoreAudioCandidate({
        title: '좋은 날',
        channel: '이지금 [IU Official]',
        badge: 'artist',
        targetDurationSec: 234,
        candidateDurationSec: 234,
        searchQuery: q,
      });
      const fanLyrics = scoreAudioCandidate({
        title: '아이유(IU) - 좋은 날 [가사/Lyrics]',
        channel: '웅키',
        badge: 'verified',
        targetDurationSec: 234,
        candidateDurationSec: 236,
        searchQuery: q,
      });
      expect(artist).toBeGreaterThan(fanLyrics);
    });

    it('공식 채널이 올린 연주곡(inst)은 원곡보다 뒤로 간다', () => {
      const base = {
        channel: '이지금 [IU Official]',
        badge: 'artist' as const,
        targetDurationSec: 234,
        candidateDurationSec: 234,
        searchQuery: q,
      };
      expect(
        scoreAudioCandidate({ ...base, title: '좋은 날' }),
      ).toBeGreaterThan(
        scoreAudioCandidate({
          ...base,
          title: 'Good day (inst) (좋은 날 (inst))',
        }),
      );
    });

    it('일반 채널이 제목에 Official Audio라고 써도 공식 채널만큼 우대하지 않는다', () => {
      const fake = scoreAudioCandidate({
        title: 'NewJeans - Hype Boy (Official Audio)',
        channel: 'Rubik Music',
        searchQuery: 'Hype Boy NewJeans',
      });
      const real = scoreAudioCandidate({
        title: 'Hype Boy',
        channel: 'NewJeans',
        badge: 'artist',
        searchQuery: 'Hype Boy NewJeans',
      });
      expect(real).toBeGreaterThan(fake);
    });

    it('공식 채널의 안무·라이브·리믹스 영상은 일반 음원 업로드보다 뒤로 간다', () => {
      const q = 'Hype Boy NewJeans';
      const fanAudio = scoreAudioCandidate({
        title: 'NewJeans (뉴진스) - Hype Boy (Audio)',
        channel: 'Rubik Music',
        targetDurationSec: 179,
        candidateDurationSec: 180,
        searchQuery: q,
      });
      for (const title of [
        "NewJeans (뉴진스) 'Hype Boy' Dance Practice",
        "NewJeans 'Hype Boy' Live Clip",
        "NewJeans 'Hype Boy' Stage Cam @ Festival",
        "NewJeans 'Hype Boy - Island Mix' Visualizer",
      ]) {
        expect(
          scoreAudioCandidate({
            title,
            channel: 'NewJeans',
            badge: 'artist',
            targetDurationSec: 179,
            candidateDurationSec: 179,
            searchQuery: q,
          }),
        ).toBeLessThan(fanAudio);
      }
    });

    it('다른 가수 채널의 커버(제목에 원곡 가수명 포함)는 크게 우대하지 않는다', () => {
      const q = '헤어지자 말해요 박재정';
      const cover = scoreAudioCandidate({
        title: '헤어지자 말해요 - 박재정 / 이보람 [보람씨야]',
        channel: '보람씨야',
        badge: 'artist',
        targetDurationSec: 260,
        candidateDurationSec: 236,
        searchQuery: q,
      });
      const mv = scoreAudioCandidate({
        title: "박재정(Parc Jae Jung) _ 헤어지자 말해요(Let's Say Goodbye)",
        channel: '1theK (원더케이)',
        badge: 'verified',
        targetDurationSec: 260,
        candidateDurationSec: 253,
        searchQuery: q,
      });
      expect(mv).toBeGreaterThan(cover);
    });

    it('기대 길이를 모를 때 10분 넘는 영상은 감점한다', () => {
      const long = scoreAudioCandidate({
        title: 'DAY6 - 예뻤어',
        channel: 'x',
        candidateDurationSec: 900,
        searchQuery: '예뻤어 DAY6',
      });
      const normal = scoreAudioCandidate({
        title: 'DAY6 - 예뻤어',
        channel: 'x',
        candidateDurationSec: 284,
        searchQuery: '예뻤어 DAY6',
      });
      expect(normal).toBeGreaterThan(long);
    });

    it('공식 아티스트 채널 MV는 원곡 길이가 같은 음원 업로드보다 뒤로 간다 (가사 싱크)', () => {
      const mv = scoreAudioCandidate({
        title: "AKMU - '손님 (The Guest)' M/V",
        channel: 'AKMU',
        badge: 'artist',
        targetDurationSec: 215,
        candidateDurationSec: 216,
        searchQuery: '손님 악뮤',
      });
      const audio = scoreAudioCandidate({
        title: 'AKMU (악뮤) - "손님 (The Guest)" Audio | K.A.C',
        channel: 'K A C',
        targetDurationSec: 215,
        candidateDurationSec: 215,
        searchQuery: '손님 악뮤',
      });
      expect(audio).toBeGreaterThan(mv);
    });

    it('소속사 채널의 가사 영상은 팬 업로드 가사 영상보다 앞선다', () => {
      const label = scoreAudioCandidate({
        title:
          "정승환  '비가 온다' Lyrics Video ｜Jung Seung Hwan 'It's Raining'",
        channel: '안테나 Antenna',
        targetDurationSec: 213,
        candidateDurationSec: 214,
        searchQuery: '비가 온다 정승환',
      });
      const fan = scoreAudioCandidate({
        title: '정승환 - 비가 온다 [가사]',
        channel: '예쁜곰탱이^^',
        targetDurationSec: 213,
        candidateDurationSec: 213,
        searchQuery: '비가 온다 정승환',
      });
      expect(label).toBeGreaterThan(fan);
    });

    it('다른 가수의 Topic 채널은 우대하지 않고, 같은 가수의 Topic 채널은 우대한다', () => {
      const base = {
        title: '비가 온다',
        targetDurationSec: 213,
        candidateDurationSec: 213,
        searchQuery: '비가 온다 정승환',
      };
      const other = scoreAudioCandidate({ ...base, channel: '김대훈 - Topic' });
      const same = scoreAudioCandidate({ ...base, channel: '정승환 - Topic' });
      const fan = scoreAudioCandidate({
        ...base,
        title: '정승환 - 비가 온다 [가사]',
        channel: '예쁜곰탱이^^',
      });
      expect(same).toBeGreaterThan(fan);
      expect(fan).toBeGreaterThan(other);
    });

    it('원곡 가수를 (By …)로 적은 Topic 노래방 음원은 원곡 음원보다 뒤로 간다', () => {
      const q = "After You've Gone M.C the MAX";
      const karaoke = scoreAudioCandidate({
        title: "After You've Gone (넘쳐흘러) (By M.C The Max(엠씨더맥스))",
        channel: 'Release - Topic',
        targetDurationSec: 247,
        candidateDurationSec: 246,
        searchQuery: q,
      });
      const audio = scoreAudioCandidate({
        title:
          "엠씨더맥스 (MC the MAX) - 넘쳐흘러 (After You've Gone) [MP3 Audio] [9th Album Circular]",
        channel: 'Pineapple K-Music For You',
        targetDurationSec: 247,
        candidateDurationSec: 248,
        searchQuery: q,
      });
      expect(audio).toBeGreaterThan(karaoke);
    });

    it('방송국 채널의 라디오 라이브는 일반 가사 영상보다 뒤로 간다', () => {
      const radio = scoreAudioCandidate({
        title: `정승환(Jung Seung Hwan) "비가 온다(It's Raining)"  [온주완의 뮤직쇼]`,
        channel: 'KBS KONG',
        badge: 'verified',
        targetDurationSec: 213,
        candidateDurationSec: 210,
        searchQuery: '비가 온다 정승환',
      });
      const lyric = scoreAudioCandidate({
        title: '정승환 - 비가 온다 [가사]',
        channel: '예쁜곰탱이^^',
        targetDurationSec: 213,
        candidateDurationSec: 213,
        searchQuery: '비가 온다 정승환',
      });
      expect(lyric).toBeGreaterThan(radio);
    });
  });

  describe('consensusDuration', () => {
    it('곡명이 맞는 결과들이 모이는 길이를 원곡 길이로 본다', () => {
      const d = consensusDuration(
        [
          {
            title: '임창정 소주 한 잔 MV',
            channel: '임창정',
            durationSec: 418,
          },
          {
            title: '임창정 - 소주 한 잔 [가사]',
            channel: 'a',
            durationSec: 292,
          },
          { title: '02 임창정 - 소주 한 잔', channel: 'b', durationSec: 292 },
          { title: '임창정 - 소주 한 잔', channel: 'c', durationSec: 293 },
        ],
        '소주 한 잔 임창정',
      );
      expect(d).toBe(292);
    });
    it('모이는 길이가 없으면 0', () => {
      expect(
        consensusDuration(
          [{ title: '소주 한 잔', channel: 'a', durationSec: 292 }],
          '소주 한 잔',
        ),
      ).toBe(0);
    });
  });

  describe('channelBadgeOf', () => {
    it('공식 아티스트 배지와 일반 인증 배지를 구분한다', () => {
      const badge = (style: string) => ({
        ownerBadges: [{ metadataBadgeRenderer: { style } }],
      });
      expect(channelBadgeOf(badge('BADGE_STYLE_TYPE_VERIFIED_ARTIST'))).toBe(
        'artist',
      );
      expect(channelBadgeOf(badge('BADGE_STYLE_TYPE_VERIFIED'))).toBe(
        'verified',
      );
      expect(channelBadgeOf({})).toBe('');
    });
  });

  describe('parsePlayability', () => {
    const page = (inner: string) =>
      `<script>var ytInitialPlayerResponse = {"playabilityStatus":{${inner}}};</script>`;
    it('임베드 허용 영상', () => {
      expect(
        parsePlayability(page('"status":"OK","playableInEmbed":true')),
      ).toBe('ok');
    });
    it('임베드 차단 영상', () => {
      expect(
        parsePlayability(page('"status":"OK","playableInEmbed":false')),
      ).toBe('blocked');
    });
    it('없어진 영상', () => {
      expect(
        parsePlayability(
          page('"status":"ERROR","reason":"동영상을 재생할 수 없음"'),
        ),
      ).toBe('blocked');
    });
    it('로그인 요구(봇 확인 등)는 판단하지 않는다', () => {
      expect(parsePlayability(page('"status":"LOGIN_REQUIRED"'))).toBe(
        'unknown',
      );
      expect(parsePlayability('<html></html>')).toBe('unknown');
    });
  });
});
