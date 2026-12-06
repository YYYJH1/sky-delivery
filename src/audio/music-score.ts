// 背景音乐的乐谱：每小节的和弦，旋律的音，低音的音。
// 和弦进行是写定的。旋律和低音由固定种子的伪随机数在五声音阶和当前和弦的范围内生成，再按几条简单的规则修整：
//   相邻两个音最多差 MAX_LEAP 个半音，不出现大跳。
//   强拍（每小节的第一拍和第三拍）上的音是和弦音。
//   每个乐句（4 个小节，正好是一遍和弦进行）的最后一个音是和弦音，后面留出空拍。
//   每遍和弦进行里都有空拍，疏密随各段的密度变化，开头和结尾的段落最疏。
// 同一段里的第二遍重复第一遍的前两个小节，后两个小节另写，听起来有问有答，不是随机的碎音。
// 这个文件只给出音高和时间，不出声音，合成见 music.ts。纯函数：同一个种子总给出同一份乐谱，不用 Math.random。
import { makeRandom } from './dsp.ts';

export type MusicKind = 'day' | 'night';

/** 一个小节分成 8 步，每步是一个八分音符，4/4 拍。 */
export const STEPS_PER_BAR = 8;

/** 一个乐句占 4 个小节，正好是一遍和弦进行。 */
export const PHRASE_BARS = 4;

/** 一段有两遍和弦进行，段内的和弦进行相同。 */
export const SECTION_BARS = PHRASE_BARS * 2;

/** 旋律里相邻两个音最多差这么多半音，也就是纯五度。 */
export const MAX_LEAP = 7;

/** 五声音阶的音高类（0 是 C）。C 大调五声音阶和 A 小调五声音阶是同一组音：C、D、E、G、A。 */
export const PENTATONIC: readonly number[] = [0, 2, 4, 7, 9];

export type ChordName = 'C' | 'Am' | 'F' | 'G' | 'Dm' | 'Em';

export interface Chord {
  readonly name: ChordName;
  /** 低音的 MIDI 音号，在 C2 到 B2 之间。 */
  readonly bass: number;
  /** 铺底的四个音（MIDI 音号），由低到高。相邻和弦之间每个声部只动一两个半音，铺底换和弦时听起来是连着的。 */
  readonly pad: readonly number[];
  /** 强拍上旋律可以用的音高类：和弦音和五声音阶的交集。 */
  readonly tones: readonly number[];
}

/**
 * 六个和弦。C 是 Cmaj9 的省略根音写法（低音给出 C），Am 是 Am7，F 是 Fmaj7，G 是 G6，Dm 是 Dm7，Em 是 Em7。
 * 和弦音里不在五声音阶里的（B 和 F）只出现在铺底里，旋律不用。
 */
export const CHORDS: Readonly<Record<ChordName, Chord>> = {
  C: { name: 'C', bass: 36, pad: [52, 55, 59, 62], tones: [0, 4, 7] },
  Am: { name: 'Am', bass: 45, pad: [52, 55, 57, 60], tones: [9, 0, 4, 7] },
  F: { name: 'F', bass: 41, pad: [53, 57, 60, 64], tones: [9, 0, 4] },
  G: { name: 'G', bass: 43, pad: [55, 59, 62, 64], tones: [7, 2, 4] },
  Dm: { name: 'Dm', bass: 38, pad: [53, 57, 60, 62], tones: [2, 9, 0] },
  Em: { name: 'Em', bass: 40, pad: [52, 55, 59, 62], tones: [4, 7, 2] },
};

export interface ScoreNote {
  /** 起点，从乐谱开头算起的步数（八分音符），整数。 */
  readonly step: number;
  /** MIDI 音号，69 是 440 赫兹的 A。 */
  readonly midi: number;
  /** 力度，0 到 1。 */
  readonly velocity: number;
}

export interface Score {
  readonly kind: MusicKind;
  /** 每分钟的拍数，一拍是一个四分音符。 */
  readonly bpm: number;
  /** 小节数。 */
  readonly bars: number;
  /** 每个小节的和弦。 */
  readonly chords: readonly ChordName[];
  /** 旋律的音，按起点先后。 */
  readonly melody: readonly ScoreNote[];
  /** 低音的音，按起点先后。 */
  readonly bass: readonly ScoreNote[];
}

interface Section {
  /** 一遍和弦进行，4 个和弦，每个一小节。 */
  readonly chords: readonly ChordName[];
  /** 旋律的疏密，0 到 1，越大音越多。 */
  readonly density: number;
}

interface Spec {
  readonly bpm: number;
  readonly seed: number;
  readonly sections: readonly Section[];
  /** 旋律的音域（MIDI 音号）和重心。 */
  readonly low: number;
  readonly high: number;
  readonly center: number;
  /** 一个乐句里旋律抬高的半音数，乐句的中间最高。 */
  readonly arch: number;
  /** 每小节旋律的节奏：起点所在的步，0 到 7。 */
  readonly cells: readonly (readonly number[])[];
  /** 乐句最后一个小节的节奏，音少，后面留空。 */
  readonly cadences: readonly (readonly number[])[];
  /** 每小节音数的目标：基数加上密度乘系数。 */
  readonly countBase: number;
  readonly countGain: number;
  /** 第二个小节整小节留空的最大概率，乘上 (1 - 密度)。 */
  readonly restChance: number;
}

/** 两段音乐的速度，每分钟的拍数。白天明快一些，夜间更慢。 */
export const MUSIC_BPM = { day: 88, night: 72 } as const;

const SPECS: Readonly<Record<MusicKind, Spec>> = {
  day: {
    bpm: MUSIC_BPM.day,
    seed: 0x6d75_6401,
    sections: [
      { chords: ['C', 'Am', 'F', 'G'], density: 0.45 },
      { chords: ['C', 'G', 'Am', 'F'], density: 0.75 },
      { chords: ['Am', 'F', 'C', 'G'], density: 0.85 },
      { chords: ['C', 'Am', 'F', 'G'], density: 0.5 },
    ],
    low: 64,
    high: 84,
    center: 74,
    arch: 3,
    cells: [
      [0], [0, 4], [0, 3], [0, 5], [2, 6], [4],
      [0, 2, 4], [0, 3, 6], [0, 2, 5], [0, 4, 6], [2, 4, 7],
      [0, 2, 4, 6], [0, 1, 4, 6], [0, 3, 4, 6], [0, 2, 3, 6],
    ],
    cadences: [[0, 3], [0, 4], [0, 2], [0]],
    countBase: 1,
    countGain: 3.6,
    restChance: 0.3,
  },
  night: {
    bpm: MUSIC_BPM.night,
    seed: 0x6d75_6e01,
    sections: [
      { chords: ['Am', 'Dm', 'F', 'Em'], density: 0.4 },
      { chords: ['F', 'C', 'Dm', 'Em'], density: 0.55 },
      { chords: ['Am', 'F', 'C', 'Em'], density: 0.35 },
    ],
    low: 67,
    high: 84,
    center: 76,
    arch: 2,
    cells: [[0], [0, 4], [0, 6], [2, 6], [0, 3], [4], [0, 2, 5], [0, 4, 6], [2, 4, 7]],
    cadences: [[0], [0, 4], [2]],
    countBase: 0.6,
    countGain: 2.4,
    restChance: 0.4,
  },
};

/** 两段音乐的小节数：段数乘每段的小节数。 */
export const MUSIC_BARS = { day: SPECS.day.sections.length * SECTION_BARS, night: SPECS.night.sections.length * SECTION_BARS } as const;

/** 一个小节里的音：起点所在的步，音高，力度。 */
interface BarNote {
  readonly slot: number;
  readonly midi: number;
  readonly velocity: number;
}

/** 按权重在候选里抽一个。 */
function weightedPick<T>(items: readonly T[], weights: readonly number[], random: () => number): T {
  let total = 0;
  for (const w of weights) total += w;
  let r = random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i] as number;
    if (r < 0) return items[i] as T;
  }
  return items[items.length - 1] as T;
}

/** 音域内五声音阶的全部音，由低到高。 */
function scaleNotes(low: number, high: number): number[] {
  const out: number[] = [];
  for (let m = low; m <= high; m++) if (PENTATONIC.includes(m % 12)) out.push(m);
  return out;
}

/** 两个音相差 semitones 个半音时的代价，越小越容易被抽中。重复同一个音有一点代价，级进最容易，跳得越大越难。 */
function leapCost(semitones: number): number {
  if (semitones === 0) return 2;
  if (semitones <= 2) return 0;
  if (semitones === 3) return 0.35;
  if (semitones === 4) return 0.7;
  if (semitones <= 5) return 1.2;
  return 2;
}

interface PickInput {
  /** 前一个音，没有时为 null。 */
  readonly previous: number | null;
  /** 再前一个音。前两个音相同时，这个音不能再重复，不连着出现三个同样的音。 */
  readonly before: number | null;
  readonly chord: Chord;
  /** 强拍或乐句的最后一个音，必须是和弦音。 */
  readonly strong: boolean;
  /** 这个位置旋律大致的高度。 */
  readonly target: number;
  /**
   * 第一遍的后半段要往这个音靠拢，最后一个音离它不超过 MAX_LEAP，才能接上第二遍重复的开头。
   * 它是第一遍的第一个音。最后一个音办不到时不管。没有时为 null。
   */
  readonly reach: number | null;
  /** 是不是乐句的最后一个音。 */
  readonly last: boolean;
}

/** 前两个音相同时，不能再来同样的音。 */
function repeatsThrice(previous: number | null, before: number | null, m: number): boolean {
  return previous !== null && before === previous && m === previous;
}

/** 在音阶里按规则抽一个音：强拍取和弦音，离前一个音不超过 MAX_LEAP，不连着三个同样的音，偏好级进，靠近目标高度。 */
function pickPitch(spec: Spec, input: PickInput, random: () => number): number {
  const all = scaleNotes(spec.low, spec.high);
  const allowed = (m: number): boolean => !input.strong || input.chord.tones.includes(m % 12);
  let pool = all.filter((m) => allowed(m) && !repeatsThrice(input.previous, input.before, m) && (input.previous === null || Math.abs(m - input.previous) <= MAX_LEAP));
  const reach = input.reach;
  if (reach !== null && input.last) {
    const near = pool.filter((m) => Math.abs(m - reach) <= MAX_LEAP);
    if (near.length > 0) pool = near;
  }
  if (pool.length === 0) {
    // 音域边缘上可能没有合格的音：取离前一个音最近的和弦音
    const from = input.previous ?? spec.center;
    const nearest = all.filter(allowed).sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0];
    pool = [nearest ?? from];
  }
  const weights = pool.map((m) => {
    const lead = input.previous === null ? 0 : leapCost(Math.abs(m - input.previous));
    // 离开头的音超过 5 个半音之后，每远一个半音再加 0.25 的代价
    const homeward = reach === null ? 0 : 0.25 * Math.max(0, Math.abs(m - reach) - 5);
    return Math.exp(-(lead + 0.1 * Math.abs(m - input.target) + homeward));
  });
  return weightedPick(pool, weights, random);
}

/** 力度：强拍重，弱拍轻，乐句的第一个音略重，最后一个音略轻，各加一点随机的起伏。 */
function velocityOf(slot: number, first: boolean, last: boolean, random: () => number): number {
  const base = first ? 0.95 : last ? 0.72 : slot % 4 === 0 ? 0.88 : slot % 2 === 0 ? 0.76 : 0.64;
  return Math.round((base + (random() - 0.5) * 0.12) * 100) / 100;
}

/** 按目标音数从候选节奏里抽一个，音数越接近目标权重越大。 */
function pickCell(cells: readonly (readonly number[])[], target: number, random: () => number): readonly number[] {
  return weightedPick(cells, cells.map((c) => Math.exp(-((c.length - target) ** 2) / 1.2)), random);
}

/** 乐谱：和弦进行写定，旋律和低音按种子生成。同一个种类每次给出同一份。 */
export function composeScore(kind: MusicKind): Score {
  const spec = SPECS[kind];
  const random = makeRandom(spec.seed);
  const chords: ChordName[] = [];
  const barNotes: (readonly BarNote[])[] = [];
  // 最近的两个音，选下一个音时要看
  let previous: number | null = null;
  let before: number | null = null;
  const advance = (midi: number): void => {
    before = previous;
    previous = midi;
  };
  for (const section of spec.sections) {
    const target = spec.countBase + section.density * spec.countGain;
    const openers = spec.cells.filter((c) => c[0] === 0);
    let firstCycle: (readonly BarNote[])[] = [];
    for (let cycle = 0; cycle < 2; cycle++) {
      const made: (readonly BarNote[])[] = [];
      for (let bar = 0; bar < PHRASE_BARS; bar++) {
        const chord = CHORDS[section.chords[bar] as ChordName];
        chords.push(chord.name);
        // 第二遍重复第一遍的前两个小节
        if (cycle === 1 && bar < 2) {
          const copy = firstCycle[bar] as readonly BarNote[];
          made.push(copy);
          for (const note of copy) advance(note.midi);
          continue;
        }
        let slots: readonly number[];
        if (bar === PHRASE_BARS - 1) slots = weightedPick(spec.cadences, spec.cadences.map(() => 1), random);
        else if (bar === 0) slots = pickCell(openers, target, random);
        else if (bar === 1 && random() < spec.restChance * (1 - section.density)) slots = [];
        else slots = pickCell(spec.cells, target, random);
        const notes: BarNote[] = [];
        slots.forEach((slot, k) => {
          const last = bar === PHRASE_BARS - 1 && k === slots.length - 1;
          const first = bar === 0 && k === 0;
          const arch = Math.sin((Math.PI * (bar + slot / STEPS_PER_BAR)) / PHRASE_BARS);
          // 第一遍的后半段往开头的音靠拢，最后一个音要能接上第二遍重复的开头
          const reach = cycle === 0 && bar >= 2 ? (made[0]?.[0]?.midi ?? null) : null;
          const midi = pickPitch(spec, { previous, before, chord, strong: slot % 4 === 0 || last, target: spec.center + spec.arch * arch, reach, last }, random);
          advance(midi);
          notes.push({ slot, midi, velocity: velocityOf(slot, first, last, random) });
        });
        made.push(notes);
      }
      if (cycle === 0) firstCycle = made;
      barNotes.push(...made);
    }
  }
  const melody = tidyMelody(spec, chords, barNotes);
  return { kind, bpm: spec.bpm, bars: chords.length, chords, melody, bass: composeBass(kind, chords) };
}

/**
 * 修整：把各小节的音按时间排好，再从头到尾检查一遍，保证乐谱守住上面的规则。
 * 音域之外的音挪回音域，离前一个音超过 MAX_LEAP 的音换成附近合格的音，强拍和乐句最后一个音不是和弦音时换成最近的和弦音，
 * 连着三个同样的音时，第三个换成附近的另一个音。生成时已经照这些规则选音，这里只会改动个别边缘的情况，
 * 比如第二遍重复的开头离第一遍的结尾太远。
 */
function tidyMelody(spec: Spec, chords: readonly ChordName[], bars: readonly (readonly BarNote[])[]): ScoreNote[] {
  const all = scaleNotes(spec.low, spec.high);
  const out: ScoreNote[] = [];
  let previous: number | null = null;
  let before: number | null = null;
  bars.forEach((notes, bar) => {
    const chord = CHORDS[chords[bar] as ChordName];
    notes.forEach((note, k) => {
      const phraseEnd = bar % PHRASE_BARS === PHRASE_BARS - 1 && k === notes.length - 1;
      const strong = note.slot % 4 === 0 || phraseEnd;
      let midi = Math.min(spec.high, Math.max(spec.low, note.midi));
      const fine = (m: number): boolean =>
        (!strong || chord.tones.includes(m % 12)) && PENTATONIC.includes(m % 12) && !repeatsThrice(previous, before, m) && (previous === null || Math.abs(m - previous) <= MAX_LEAP);
      if (!fine(midi)) {
        const pool = all.filter(fine);
        const from = midi;
        midi = pool.sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0] ?? midi;
      }
      before = previous;
      previous = midi;
      out.push({ step: bar * STEPS_PER_BAR + note.slot, midi, velocity: note.velocity });
    });
  });
  return out;
}

/** 低音：每个小节第一拍一个根音。白天在每个乐句的第一个和第三个小节的第三拍再轻轻补一下，夜间只有第一拍。 */
function composeBass(kind: MusicKind, chords: readonly ChordName[]): ScoreNote[] {
  const out: ScoreNote[] = [];
  chords.forEach((name, bar) => {
    const root = (CHORDS[name] as Chord).bass;
    const start = bar * STEPS_PER_BAR;
    out.push({ step: start, midi: root, velocity: kind === 'day' ? 0.9 : 0.85 });
    if (kind === 'day' && bar % 2 === 0) out.push({ step: start + 4, midi: root, velocity: 0.5 });
  });
  return out;
}

/** 一个音符的起点是多少秒。 */
export function stepSeconds(score: Pick<Score, 'bpm'>, step: number): number {
  return (step * 30) / score.bpm;
}
