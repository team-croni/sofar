import {
  nicknamePattern,
  parseListenerQuery,
  rankByNickname,
} from './listener-search';

const matches = (query: string, name: string) => {
  const parsed = parseListenerQuery(query);
  if (parsed?.kind !== 'nickname') return false;
  return new RegExp(nicknamePattern(parsed.nickname), 'i').test(name);
};

describe('parseListenerQuery', () => {
  it("'@'로 시작하면 핸들로 본다 (대소문자 · 앞뒤 공백 무시)", () => {
    expect(parseListenerQuery(' @Night.Owl ')).toEqual({
      kind: 'handle',
      handle: 'night.owl',
    });
  });

  it('핸들이 될 수 없는 말은 찾지 않는다', () => {
    for (const q of ['@', '@ab', '@밤산책', '@night owl', '@1234'])
      expect(parseListenerQuery(q)).toBeNull();
  });

  it('그 밖에는 닉네임으로 본다 (띄어쓰기 · 대소문자 정리)', () => {
    expect(parseListenerQuery('  Night  Owl ')).toEqual({
      kind: 'nickname',
      nickname: 'nightowl',
    });
  });

  it('비었거나 한 글자, 기호뿐, 닉네임보다 긴 말, 문자열이 아닌 값은 찾지 않는다', () => {
    for (const q of [
      '',
      ' ',
      '밤',
      '--',
      '가'.repeat(21),
      undefined,
      ['밤산책'],
    ])
      expect(parseListenerQuery(q)).toBeNull();
    expect(parseListenerQuery('가'.repeat(20))).not.toBeNull();
  });
});

describe('nicknamePattern', () => {
  it('띄어쓰기와 대소문자를 가리지 않고, 한글은 가운데도 맞는다', () => {
    expect(matches('밤산책', '밤 산책')).toBe(true);
    expect(matches('밤 산책', '늦은밤산책러')).toBe(true);
    expect(matches('OWL', 'night owl')).toBe(true);
  });

  it('영어는 낱말 첫머리에서만 맞는다', () => {
    expect(matches('iu', 'Genius')).toBe(false);
    expect(matches('iu', 'IU팬')).toBe(true);
    expect(matches('iu', '나는iu')).toBe(true);
  });

  it('정규식 기호는 글자 그대로 찾는다', () => {
    expect(matches('a.b', 'axb')).toBe(false);
    expect(matches('a.b', 'a.b')).toBe(true);
    expect(matches('.*밤', '산책')).toBe(false);
  });
});

describe('rankByNickname', () => {
  it('똑같은 것 → 앞부분 → 가운데, 같은 단계는 받은 순서', () => {
    const rows = ['늦은 산책', '산책러', '산책가', '산 책'].map((username) => ({
      username,
    }));
    expect(rankByNickname(rows, '산책').map((row) => row.username)).toEqual([
      '산 책',
      '산책러',
      '산책가',
      '늦은 산책',
    ]);
  });
});
