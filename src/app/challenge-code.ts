// 挑战码：把关卡、关卡版本和订单编号写成 8 位的「XXXX-XXXX」，别人输入后能打开同一关的同一套订单。
//
// 字符表去掉了 0、O、1、I、L 这些写法相近的字符，也去掉元音字母，所以码里不会拼出单词。剩下 28 个字符：数字 2 到 9 和 20 个辅音字母。
// 8 位字符是 28 进制的数。前 7 位是载荷：关卡的序号、关卡版本和订单编号先排成一个整数，再乘一个与 28 互质的常数加上偏移，对 28 的 7 次方取余，
// 相邻的编号写出来的码看不出规律。第 8 位是校验位，按 ISO 7064 的 MOD 29,28 混合系统算：
// 输错任何一位字符，或者把相邻两位写反，都能查出来。
import {
  DOUBLE_PEAK_CHALLENGE, EAST_TRAINS_CHALLENGE, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_GROUND_CHALLENGE, PLAZA_RELAY_CHALLENGE,
  RAIN_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, VALLEY_NIGHT_CHALLENGE, WATER_MARKET_CHALLENGE,
} from './challenge.ts';
import { MAX_ORDER_NUMBER, isOrderNumber } from './challenge-orders.ts';

/** 码里关卡的序号就是它在这张表里的位置。只在末尾追加，已经发出去的码才不会变。 */
const CODE_STAGES = [
  FIRST_SHIFT_CHALLENGE, DOUBLE_PEAK_CHALLENGE, WATER_MARKET_CHALLENGE, RAIN_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE,
  PLAZA_RELAY_CHALLENGE, EAST_TRAINS_CHALLENGE, TWIN_FERRIES_CHALLENGE, PLAZA_GROUND_CHALLENGE, VALLEY_NIGHT_CHALLENGE,
] as const;
export type ChallengeCodeStage = (typeof CODE_STAGES)[number]['id'];

/** 28 个字符：数字 2 到 9，加上去掉 A E I L O U 的 20 个字母。 */
export const CODE_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';
const RADIX = CODE_ALPHABET.length;
const PAYLOAD_DIGITS = 7;
export const CODE_LENGTH = PAYLOAD_DIGITS + 1;

const STAGE_SLOTS = 16;
const VERSION_SLOTS = 64;
const ORDER_SLOTS = MAX_ORDER_NUMBER + 1;
const SPACE = BigInt(RADIX) ** BigInt(PAYLOAD_DIGITS);
const MULTIPLIER = 2_654_435_761n;
const OFFSET = 1_234_567_891n;

function inverse(a: bigint, modulus: bigint): bigint {
  let [r0, r1] = [modulus, a % modulus];
  let [t0, t1] = [0n, 1n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  if (r0 !== 1n) throw new Error('the code multiplier has no inverse');
  return ((t0 % modulus) + modulus) % modulus;
}
const MULTIPLIER_INVERSE = inverse(MULTIPLIER, SPACE);

/** ISO 7064 MOD 29,28 混合系统的校验位。 */
function checkDigit(digits: readonly number[]): number {
  let product = RADIX;
  for (const digit of digits) {
    let sum = (product + digit) % RADIX;
    if (sum === 0) sum = RADIX;
    product = (sum * 2) % (RADIX + 1);
  }
  return (RADIX + 1 - product) % RADIX;
}

function toDigits(value: bigint): number[] {
  const digits: number[] = [];
  let rest = value;
  for (let i = 0; i < PAYLOAD_DIGITS; i++) {
    digits.unshift(Number(rest % BigInt(RADIX)));
    rest /= BigInt(RADIX);
  }
  return digits;
}

/** 这一关的码用哪个版本：取自关卡定义。 */
export function challengeCodeVersion(id: ChallengeCodeStage): number {
  return CODE_STAGES.find((stage) => stage.id === id)!.version;
}

/** 关卡的序号、关卡版本和订单编号写成挑战码「XXXX-XXXX」。序号是关卡在 CODE_STAGES 里的位置。 */
export function encodeChallengeFields(stage: number, version: number, orders: number): string {
  if (!Number.isInteger(stage) || stage < 0 || stage >= STAGE_SLOTS) throw new RangeError(`challenge stage ${String(stage)} does not fit in a code`);
  if (!Number.isInteger(version) || version < 0 || version >= VERSION_SLOTS) throw new RangeError(`challenge version ${String(version)} does not fit in a code`);
  if (!isOrderNumber(orders)) throw new RangeError(`order number ${String(orders)} is out of range`);
  const packed = BigInt((stage * VERSION_SLOTS + version) * ORDER_SLOTS + orders);
  const payload = toDigits((packed * MULTIPLIER + OFFSET) % SPACE);
  const symbols = [...payload, checkDigit(payload)].map((digit) => CODE_ALPHABET[digit]!).join('');
  return `${symbols.slice(0, 4)}-${symbols.slice(4)}`;
}

/** 关卡和订单编号写成挑战码，关卡版本取现在的。编号 0 是关卡原来的订单。 */
export function encodeChallengeCode(id: ChallengeCodeStage, orders: number): string {
  const stage = CODE_STAGES.findIndex((candidate) => candidate.id === id);
  if (stage < 0) throw new RangeError(`challenge ${id} has no code`);
  return encodeChallengeFields(stage, CODE_STAGES[stage]!.version, orders);
}

export type ChallengeCodeFailure = 'format' | 'invalid' | 'version';

export type ChallengeCodeResult =
  | { readonly ok: true; readonly id: ChallengeCodeStage; readonly orders: number }
  | { readonly ok: false; readonly reason: ChallengeCodeFailure };

/**
 * 玩家输入的文字读成挑战码：全角字符按半角算，不分大小写，空格和连字符都忽略。
 * format 是长度或字符不对，invalid 是校验位对不上，或者码里的关卡不存在，version 是码里的关卡版本和现在的版本不同。
 */
export function decodeChallengeCode(text: string): ChallengeCodeResult {
  const symbols = text.normalize('NFKC').toUpperCase().replace(/[\s\-‐-―−]/g, '');
  if (symbols.length !== CODE_LENGTH) return { ok: false, reason: 'format' };
  const digits = [...symbols].map((symbol) => CODE_ALPHABET.indexOf(symbol));
  if (digits.includes(-1)) return { ok: false, reason: 'format' };
  const payload = digits.slice(0, PAYLOAD_DIGITS);
  if (checkDigit(payload) !== digits[PAYLOAD_DIGITS]) return { ok: false, reason: 'invalid' };
  const value = payload.reduce((total, digit) => total * BigInt(RADIX) + BigInt(digit), 0n);
  const packed = (((value - OFFSET) % SPACE + SPACE) * MULTIPLIER_INVERSE) % SPACE;
  if (packed >= BigInt(STAGE_SLOTS * VERSION_SLOTS * ORDER_SLOTS)) return { ok: false, reason: 'invalid' };
  const orders = Number(packed % BigInt(ORDER_SLOTS));
  const stage = CODE_STAGES[Math.floor(Number(packed) / ORDER_SLOTS / VERSION_SLOTS)];
  if (stage === undefined) return { ok: false, reason: 'invalid' };
  if (Math.floor(Number(packed) / ORDER_SLOTS) % VERSION_SLOTS !== stage.version) return { ok: false, reason: 'version' };
  return { ok: true, id: stage.id, orders };
}
