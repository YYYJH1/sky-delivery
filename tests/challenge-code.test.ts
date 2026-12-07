// 挑战码：字符表，编码和读回，输错和版本不符的提示，校验位的检错能力，以及每一关可用编号写出的码互不重复。
import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET, CODE_LENGTH, challengeCodeVersion, decodeChallengeCode, encodeChallengeCode, encodeChallengeFields,
} from '../src/app/challenge-code.ts';
import type { ChallengeCodeStage } from '../src/app/challenge-code.ts';
import { CHALLENGE_ORDER_NUMBERS } from '../src/app/challenge-order-numbers.ts';
import { DOUBLE_PEAK_CHALLENGE, MEAL_RUSH_CHALLENGE } from '../src/app/challenge.ts';
import { MAX_ORDER_NUMBER } from '../src/app/challenge-orders.ts';

const STAGES: readonly ChallengeCodeStage[] = [
  'first-shift', 'double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains', 'twin-ferries', 'plaza-ground', 'valley-night',
];
const SHAPE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

describe('字符表', () => {
  it('不含 0、O、1、I、L，也不含元音字母，28 个字符各不相同', () => {
    expect(CODE_ALPHABET).toHaveLength(28);
    expect(new Set(CODE_ALPHABET).size).toBe(28);
    for (const symbol of '01OIL') expect(CODE_ALPHABET).not.toContain(symbol);
    for (const symbol of 'AEIOU') expect(CODE_ALPHABET).not.toContain(symbol);
    expect(CODE_ALPHABET).toMatch(/^[A-Z2-9]+$/);
  });
});

describe('编码和读回', () => {
  it('写成 XXXX-XXXX，只含字符表里的字符', () => {
    for (const id of STAGES) {
      for (const orders of [0, 1, 1000, 4821, MAX_ORDER_NUMBER]) {
        const code = encodeChallengeCode(id, orders);
        expect(code, `${id} ${orders}`).toMatch(SHAPE);
        expect(code.replace('-', '')).toHaveLength(CODE_LENGTH);
      }
    }
  });

  it('每一关、每个编号写出的码都能读回同一关和同一个编号，包括编号 0', () => {
    for (const id of STAGES) {
      for (const orders of [0, 1, 2, 999, 1000, 4821, 9998, MAX_ORDER_NUMBER]) {
        expect(decodeChallengeCode(encodeChallengeCode(id, orders)), `${id} ${orders}`).toEqual({ ok: true, id, orders });
      }
    }
  });

  it('同样的关卡和编号总是写出同样的码，不同的关卡或编号写出不同的码', () => {
    expect(encodeChallengeCode('double-peak', 4821)).toBe(encodeChallengeCode('double-peak', 4821));
    expect(encodeChallengeCode('double-peak', 4821)).not.toBe(encodeChallengeCode('double-peak', 4822));
    expect(encodeChallengeCode('double-peak', 4821)).not.toBe(encodeChallengeCode('rain-shift', 4821));
  });

  it('相邻的编号写出的码看不出规律：前四位几乎都不同', () => {
    const heads = new Set(Array.from({ length: 50 }, (_, i) => encodeChallengeCode('double-peak', 1000 + i).slice(0, 4)));
    expect(heads.size).toBeGreaterThan(45);
  });

  it('关卡不认识或编号超出范围时拒绝写码', () => {
    expect(() => encodeChallengeCode('no-such-stage' as ChallengeCodeStage, 1)).toThrow(RangeError);
    expect(() => encodeChallengeCode('double-peak', -1)).toThrow(RangeError);
    expect(() => encodeChallengeCode('double-peak', MAX_ORDER_NUMBER + 1)).toThrow(RangeError);
    expect(() => encodeChallengeCode('double-peak', 1.5)).toThrow(RangeError);
  });

  it('码里的关卡版本取自关卡定义', () => {
    expect(challengeCodeVersion('double-peak')).toBe(DOUBLE_PEAK_CHALLENGE.version);
    expect(challengeCodeVersion('meal-rush')).toBe(MEAL_RUSH_CHALLENGE.version);
  });
});

describe('输入的写法', () => {
  const code = encodeChallengeCode('rain-shift', 4821);
  const plain = code.replace('-', '');

  it('小写字母、前后和中间的空格、没有连字符、全角字符和别的连字符都按同一个码读', () => {
    const expected = { ok: true, id: 'rain-shift', orders: 4821 };
    expect(decodeChallengeCode(code.toLowerCase())).toEqual(expected);
    expect(decodeChallengeCode(`  ${code}  `)).toEqual(expected);
    expect(decodeChallengeCode(plain)).toEqual(expected);
    expect(decodeChallengeCode(`${plain.slice(0, 4)} ${plain.slice(4)}`)).toEqual(expected);
    expect(decodeChallengeCode(code.replace('-', '－'))).toEqual(expected);
    expect(decodeChallengeCode(code.replace('-', '‐'))).toEqual(expected);
    const fullWidth = [...code].map((ch) => (ch === '-' ? ch : String.fromCharCode(ch.charCodeAt(0) + 0xfee0))).join('');
    expect(decodeChallengeCode(fullWidth)).toEqual(expected);
  });

  it('长度不是 8 位，或者含字符表之外的字符：格式不对', () => {
    for (const text of ['', ' ', 'ABC', `${plain}2`, plain.slice(0, 7), `${plain.slice(0, 7)}0`, `${plain.slice(0, 7)}O`, `${plain.slice(0, 7)}I`, '挑战码挑战码挑战', 'XXXX-XXXX-XXXX']) {
      expect(decodeChallengeCode(text), text).toEqual({ ok: false, reason: 'format' });
    }
  });

  it('界面上的占位写法「XXXX-XXXX」不是一个有效的码', () => {
    expect(decodeChallengeCode('XXXX-XXXX')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('输错的提示', () => {
  const stages = STAGES.map((id, index) => ({ id, index }));

  it('输错任何一位字符，都读不出码', () => {
    for (const { id } of stages) {
      for (const orders of [0, 4821, MAX_ORDER_NUMBER]) {
        const plain = encodeChallengeCode(id, orders).replace('-', '');
        for (let at = 0; at < plain.length; at++) {
          for (const symbol of CODE_ALPHABET) {
            if (symbol === plain[at]) continue;
            const typed = plain.slice(0, at) + symbol + plain.slice(at + 1);
            expect(decodeChallengeCode(typed), `${id} ${orders} ${typed}`).toEqual({ ok: false, reason: 'invalid' });
          }
        }
      }
    }
  });

  it('把相邻两位写反，都读不出码', () => {
    for (const { id } of stages) {
      for (const orders of [0, 4821, MAX_ORDER_NUMBER]) {
        const plain = encodeChallengeCode(id, orders).replace('-', '');
        for (let at = 0; at + 1 < plain.length; at++) {
          if (plain[at] === plain[at + 1]) continue;
          const typed = plain.slice(0, at) + plain[at + 1] + plain[at] + plain.slice(at + 2);
          expect(decodeChallengeCode(typed), `${id} ${orders} ${typed}`).toEqual({ ok: false, reason: 'invalid' });
        }
      }
    }
  });

  it('随机写出的 8 位字符串几乎都读不出码', () => {
    let accepted = 0;
    let state = 20261206;
    for (let i = 0; i < 20000; i++) {
      let text = '';
      for (let k = 0; k < CODE_LENGTH; k++) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        text += CODE_ALPHABET[(state >>> 8) % CODE_ALPHABET.length];
      }
      if (decodeChallengeCode(text).ok) accepted += 1;
    }
    expect(accepted).toBe(0);
  });

  it('校验位对得上，但码里的关卡序号不存在：读不出码', () => {
    expect(decodeChallengeCode(encodeChallengeFields(STAGES.length, 1, 1234))).toEqual({ ok: false, reason: 'invalid' });
    expect(decodeChallengeCode(encodeChallengeFields(15, 1, 1234))).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('关卡版本对不上', () => {
  it('码里的版本比现在的低或者高，都提示来自另一个版本，而不是读出关卡', () => {
    const version = challengeCodeVersion('double-peak');
    const stage = STAGES.indexOf('double-peak');
    expect(decodeChallengeCode(encodeChallengeFields(stage, version, 4821))).toEqual({ ok: true, id: 'double-peak', orders: 4821 });
    expect(decodeChallengeCode(encodeChallengeFields(stage, version + 1, 4821))).toEqual({ ok: false, reason: 'version' });
    expect(decodeChallengeCode(encodeChallengeFields(stage, version - 1, 4821))).toEqual({ ok: false, reason: 'version' });
    expect(decodeChallengeCode(encodeChallengeFields(stage, 0, 4821))).toEqual({ ok: false, reason: 'version' });
  });

  it('版本写不进码时拒绝写码', () => {
    expect(() => encodeChallengeFields(0, 64, 1)).toThrow(RangeError);
    expect(() => encodeChallengeFields(0, -1, 1)).toThrow(RangeError);
    expect(() => encodeChallengeFields(16, 1, 1)).toThrow(RangeError);
  });
});

describe('每一关可用编号写出的码', () => {
  it('原订单和全部可用编号写出的码互不相同，而且都读得回来', () => {
    const seen = new Set<string>();
    for (const id of STAGES) {
      for (const orders of [0, ...CHALLENGE_ORDER_NUMBERS[id]!]) {
        const code = encodeChallengeCode(id, orders);
        expect(seen.has(code), `${id} ${orders}`).toBe(false);
        seen.add(code);
        expect(decodeChallengeCode(code)).toEqual({ ok: true, id, orders });
      }
    }
    expect(seen.size).toBe(STAGES.length * (1 + CHALLENGE_ORDER_NUMBERS['double-peak']!.length));
  });
});
