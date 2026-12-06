// 背景音乐：乐谱的规则、合成的确定性和时长、循环接缝、电平，以及和音效、环境声的关系。
// 乐谱和合成都是纯函数，同一个版本每次给出同样的结果，所以这里既核对两遍合成逐位相同，也核对固定的 SHA-256。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AMBIENT_RMS } from '../src/audio/ambient.ts';
import { MUSIC_IDS, MUSIC_PEAK_LIMIT, SOUND_IDS, renderMusic, renderSound } from '../src/audio/catalog.ts';
import { activeRms, peakOf, rmsOf, toDecibels } from '../src/audio/dsp.ts';
import { EFFECT_PEAKS } from '../src/audio/effects.ts';
import { MUSIC_RATE, MUSIC_RMS, musicLength, musicSeconds, renderMusicDay, renderMusicNight } from '../src/audio/music.ts';
import { CHORDS, MAX_LEAP, MUSIC_BARS, MUSIC_BPM, PENTATONIC, PHRASE_BARS, SECTION_BARS, STEPS_PER_BAR, composeScore } from '../src/audio/music-score.ts';
import type { MusicKind, Score } from '../src/audio/music-score.ts';
import { DEFAULT_SETTINGS, groupGain } from '../src/audio/settings.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KINDS: readonly MusicKind[] = ['day', 'night'];
const ID_OF: Readonly<Record<MusicKind, 'musicDay' | 'musicNight'>> = { day: 'musicDay', night: 'musicNight' };

/**
 * 两段音乐在 MUSIC_RATE 下的 SHA-256（逐个采样的 32 位浮点，小端）。改了乐谱、音色或混音的任何地方，这两个值都会变，
 * 这时先用 tools/measure-music.ts 打印新的值，听过之后再更新这里。
 */
const GOLDEN = {
  day: '178f54453196b8d4dedd00b3261e1cebc20bd1dda4aab7a377a097c51b25a9a6',
  night: 'f616979da0f0a3a7a0fb838ef3c8d3e98687545984cf7dd7b21bb2c513f169b0',
} as const;

const cache = new Map<string, Float32Array>();
function music(kind: MusicKind, rate = MUSIC_RATE): Float32Array {
  const key = `${kind}@${rate}`;
  let samples = cache.get(key);
  if (samples === undefined) {
    samples = renderMusic(ID_OF[kind], rate);
    cache.set(key, samples);
  }
  return samples;
}

function sha256(samples: Float32Array): string {
  return createHash('sha256').update(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)).digest('hex');
}

function sameBits(a: Float32Array, b: Float32Array): boolean {
  return a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
}

function stepRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 1; i < samples.length; i++) sum += ((samples[i] as number) - (samples[i - 1] as number)) ** 2;
  return Math.sqrt(sum / (samples.length - 1));
}

/** 从 0 起算的第 bar 个小节里的旋律音。 */
function notesIn(score: Score, bar: number) {
  return score.melody.filter((n) => Math.floor(n.step / STEPS_PER_BAR) === bar);
}

describe('目录', () => {
  it('两段背景音乐：白天一段，夜间一段', () => {
    expect([...MUSIC_IDS]).toEqual(['musicDay', 'musicNight']);
  });

  it('renderMusic 按名字取对应的那一段，不给采样率时用 MUSIC_RATE', () => {
    expect(sameBits(renderMusic('musicDay'), renderMusicDay(MUSIC_RATE))).toBe(true);
    expect(sameBits(renderMusic('musicNight'), renderMusicNight(MUSIC_RATE))).toBe(true);
    expect(sameBits(renderMusic('musicDay'), music('day'))).toBe(true);
  });
});

describe('速度和长度', () => {
  it('白天 88 拍每分钟，夜间 72 拍每分钟，夜间更慢', () => {
    expect(MUSIC_BPM.day).toBe(88);
    expect(MUSIC_BPM.night).toBe(72);
    expect(composeScore('day').bpm).toBe(88);
    expect(composeScore('night').bpm).toBe(72);
  });

  it('一遍循环的小节数是整段数乘 8，长度是小节数乘每小节的时长，都在 60 到 90 秒之间，两段长度不同', () => {
    expect(MUSIC_BARS.day % SECTION_BARS).toBe(0);
    expect(MUSIC_BARS.night % SECTION_BARS).toBe(0);
    for (const kind of KINDS) {
      const seconds = musicSeconds(kind);
      expect(seconds).toBeCloseTo((MUSIC_BARS[kind] * 4 * 60) / MUSIC_BPM[kind], 9);
      expect(seconds).toBeGreaterThanOrEqual(60);
      expect(seconds).toBeLessThanOrEqual(90);
      expect(music(kind).length).toBe(Math.round(seconds * MUSIC_RATE));
      expect(music(kind).length).toBe(musicLength(kind, MUSIC_RATE));
    }
    expect(musicSeconds('day')).not.toBe(musicSeconds('night'));
    expect(music('day').length).not.toBe(music('night').length);
  });

  it('白天约 87.3 秒，夜间 80 秒', () => {
    expect(musicSeconds('day')).toBeCloseTo(87.27, 2);
    expect(musicSeconds('night')).toBeCloseTo(80, 6);
  });
});

describe.each(KINDS)('乐谱 %s', (kind) => {
  const score = composeScore(kind);

  it('是确定性的：两次给出同一份乐谱', () => {
    expect(composeScore(kind)).toEqual(score);
  });

  it('小节数、每小节一个和弦，和弦都在 CHORDS 里', () => {
    expect(score.bars).toBe(MUSIC_BARS[kind]);
    expect(score.chords).toHaveLength(score.bars);
    for (const name of score.chords) expect(CHORDS[name], name).toBeDefined();
  });

  it('旋律的音都在五声音阶里：C、D、E、G、A（C 大调五声音阶，也就是 A 小调五声音阶）', () => {
    expect([...PENTATONIC]).toEqual([0, 2, 4, 7, 9]);
    for (const n of score.melody) expect(PENTATONIC.includes(n.midi % 12), `${n.step}: ${n.midi}`).toBe(true);
  });

  it('强拍（每小节的第一拍和第三拍）上的旋律音是当时和弦的和弦音', () => {
    for (const n of score.melody) {
      if (n.step % 4 !== 0) continue;
      const chord = CHORDS[score.chords[Math.floor(n.step / STEPS_PER_BAR)] as keyof typeof CHORDS];
      expect(chord.tones.includes(n.midi % 12), `${n.step}: ${n.midi} 在 ${chord.name} 上`).toBe(true);
    }
  });

  it('相邻两个音最多差 MAX_LEAP 个半音，没有大跳', () => {
    expect(MAX_LEAP).toBe(7);
    for (let i = 1; i < score.melody.length; i++) {
      const jump = Math.abs((score.melody[i] as { midi: number }).midi - (score.melody[i - 1] as { midi: number }).midi);
      expect(jump, `第 ${i} 个音`).toBeLessThanOrEqual(MAX_LEAP);
    }
  });

  it('每个乐句（4 个小节）的最后一个音是和弦音，落在最后一个小节的前半，后面至少留出三步（一拍半）的空拍', () => {
    for (let phrase = 0; phrase < score.bars / PHRASE_BARS; phrase++) {
      const from = phrase * PHRASE_BARS * STEPS_PER_BAR;
      const inPhrase = score.melody.filter((n) => n.step >= from && n.step < from + PHRASE_BARS * STEPS_PER_BAR);
      const last = inPhrase[inPhrase.length - 1];
      expect(last, `乐句 ${phrase}`).toBeDefined();
      if (last === undefined) continue;
      const bar = Math.floor(last.step / STEPS_PER_BAR);
      expect(bar, `乐句 ${phrase} 的最后一个音在最后一个小节里`).toBe(phrase * PHRASE_BARS + PHRASE_BARS - 1);
      expect(CHORDS[score.chords[bar] as keyof typeof CHORDS].tones.includes(last.midi % 12), `乐句 ${phrase} 的最后一个音`).toBe(true);
      expect(last.step % STEPS_PER_BAR, `乐句 ${phrase}`).toBeLessThanOrEqual(4);
    }
  });

  it('有空拍：一半以上的八分音符位置上没有新的音，也不连着出现三个同样的音', () => {
    const slots = score.bars * STEPS_PER_BAR;
    expect(score.melody.length / slots).toBeLessThan(0.5);
    for (let i = 2; i < score.melody.length; i++) {
      const [a, b, c] = [score.melody[i - 2], score.melody[i - 1], score.melody[i]] as { midi: number }[];
      expect(a.midi === b.midi && b.midi === c.midi, `第 ${i} 个音`).toBe(false);
    }
  });

  it('音符的起点是整数步，力度在 0 到 1 之间，按时间排好，没有两个音同时起', () => {
    let previous = -1;
    for (const n of [...score.melody, ...score.bass]) {
      expect(Number.isInteger(n.step)).toBe(true);
      expect(n.velocity).toBeGreaterThan(0);
      expect(n.velocity).toBeLessThanOrEqual(1);
    }
    for (const n of score.melody) {
      expect(n.step).toBeGreaterThan(previous);
      previous = n.step;
    }
    expect(previous).toBeLessThan(score.bars * STEPS_PER_BAR);
  });

  it('低音：每个小节的第一拍是和弦的根音，很轻，没有别的音比它低', () => {
    for (let bar = 0; bar < score.bars; bar++) {
      const first = score.bass.find((n) => n.step === bar * STEPS_PER_BAR);
      expect(first, `小节 ${bar}`).toBeDefined();
      expect(first?.midi).toBe(CHORDS[score.chords[bar] as keyof typeof CHORDS].bass);
    }
    for (const n of score.bass) {
      expect(n.midi).toBeGreaterThanOrEqual(36);
      expect(n.midi).toBeLessThanOrEqual(47);
    }
    const lowest = Math.min(...score.melody.map((n) => n.midi));
    expect(lowest).toBeGreaterThan(Math.max(...score.bass.map((n) => n.midi)));
  });
});

describe('乐谱：白天和夜间的和弦进行与旋律', () => {
  const day = composeScore('day');
  const night = composeScore('night');

  it('白天是 C 大调，每遍和弦进行（4 个小节）是 I、vi、IV、V（C、Am、F、G）的某个次序，开头是 C，结尾是 G，回到开头是 V 到 I', () => {
    for (let cycle = 0; cycle < day.bars / PHRASE_BARS; cycle++) {
      const chords = day.chords.slice(cycle * PHRASE_BARS, (cycle + 1) * PHRASE_BARS);
      expect([...chords].sort(), `第 ${cycle} 遍`).toEqual(['Am', 'C', 'F', 'G']);
    }
    expect(day.chords[0]).toBe('C');
    expect(day.chords[day.bars - 1]).toBe('G');
    // 同一段的两遍和弦进行相同
    for (let section = 0; section < day.bars / SECTION_BARS; section++) {
      const from = section * SECTION_BARS;
      expect(day.chords.slice(from, from + PHRASE_BARS)).toEqual(day.chords.slice(from + PHRASE_BARS, from + SECTION_BARS));
    }
    // 至少有三种不同的次序
    const orders = new Set(Array.from({ length: day.bars / PHRASE_BARS }, (_, c) => day.chords.slice(c * PHRASE_BARS, (c + 1) * PHRASE_BARS).join()));
    expect(orders.size).toBeGreaterThanOrEqual(3);
  });

  it('夜间是 A 小调（C 大调的关系小调），和弦都出自 Am、Dm、F、Em、C，开头是 Am，结尾是 Em，回到开头是属到主', () => {
    for (const name of night.chords) expect(['Am', 'Dm', 'F', 'Em', 'C']).toContain(name);
    expect(night.chords[0]).toBe('Am');
    expect(night.chords[night.bars - 1]).toBe('Em');
    for (let section = 0; section < night.bars / SECTION_BARS; section++) {
      const from = section * SECTION_BARS;
      expect(night.chords.slice(from, from + PHRASE_BARS)).toEqual(night.chords.slice(from + PHRASE_BARS, from + SECTION_BARS));
    }
  });

  it('夜间的旋律比白天稀疏：每小节的音更少，音域更窄', () => {
    const perBar = (s: Score): number => s.melody.length / s.bars;
    expect(perBar(night)).toBeLessThan(perBar(day));
    expect(perBar(night)).toBeLessThan(2.5);
    expect(perBar(day)).toBeGreaterThan(2);
    const span = (s: Score): number => Math.max(...s.melody.map((n) => n.midi)) - Math.min(...s.melody.map((n) => n.midi));
    expect(span(night)).toBeLessThanOrEqual(span(day));
  });

  it('旋律在五声音阶里生成，不是现成的曲子：不同的遍数、不同的段落，旋律并不重复', () => {
    // 每遍和弦进行里的旋律（音高序列）。同一段的第二遍只重复前两个小节
    const cycleOf = (s: Score, cycle: number): string =>
      s.melody
        .filter((n) => n.step >= cycle * PHRASE_BARS * STEPS_PER_BAR && n.step < (cycle + 1) * PHRASE_BARS * STEPS_PER_BAR)
        .map((n) => `${n.step % (PHRASE_BARS * STEPS_PER_BAR)}:${n.midi}`)
        .join();
    for (const s of [day, night]) {
      const cycles = Array.from({ length: s.bars / PHRASE_BARS }, (_, c) => cycleOf(s, c));
      expect(new Set(cycles).size).toBe(cycles.length);
    }
    // 白天和夜间也不是同一条旋律
    expect(day.melody.map((n) => n.midi).join()).not.toBe(night.melody.map((n) => n.midi).join());
  });

  it('同一段的第二遍重复第一遍的前两个小节，后两个小节另写，一问一答', () => {
    for (const s of [day, night]) {
      for (let section = 0; section < s.bars / SECTION_BARS; section++) {
        const first = section * SECTION_BARS;
        const same = [0, 1].every((offset) => {
          const a = notesIn(s, first + offset).map((n) => [n.step % STEPS_PER_BAR, n.midi]);
          const b = notesIn(s, first + PHRASE_BARS + offset).map((n) => [n.step % STEPS_PER_BAR, n.midi]);
          return JSON.stringify(a) === JSON.stringify(b);
        });
        expect(same, `${s.kind} 第 ${section} 段`).toBe(true);
      }
    }
  });
});

describe.each(KINDS)('合成 %s', (kind) => {
  const samples = music(kind);

  it('是确定性的：再合成一遍，逐位相同，SHA-256 也相同，并且等于固定的值', () => {
    const again = renderMusic(ID_OF[kind], MUSIC_RATE);
    expect(sameBits(samples, again)).toBe(true);
    expect(sha256(again)).toBe(sha256(samples));
    expect(sha256(samples)).toBe(GOLDEN[kind]);
  });

  it('没有 NaN 和无穷大，没有直流偏移，不全是 0', () => {
    expect(samples.every((v) => Number.isFinite(v))).toBe(true);
    let mean = 0;
    for (const v of samples) mean += v;
    expect(Math.abs(mean / samples.length)).toBeLessThan(0.001 * peakOf(samples));
    expect(peakOf(samples)).toBeGreaterThan(0.05);
  });

  it('电平很低：均方根等于目标值，峰值不超过上限', () => {
    expect(rmsOf(samples)).toBeCloseTo(MUSIC_RMS[kind], 5);
    expect(toDecibels(rmsOf(samples))).toBeLessThan(-25);
    expect(peakOf(samples)).toBeLessThanOrEqual(MUSIC_PEAK_LIMIT);
    expect(MUSIC_PEAK_LIMIT).toBeLessThan(0.5);
  });

  it('循环接缝：第一个和最后一个采样都接近 0，首尾相接处和别处一样平滑，没有爆音', () => {
    const first = samples[0] as number;
    const last = samples[samples.length - 1] as number;
    expect(Math.abs(first)).toBeLessThan(0.002);
    expect(Math.abs(last)).toBeLessThan(0.002);
    expect(Math.abs(first)).toBeLessThan(0.02 * peakOf(samples));
    expect(Math.abs(last)).toBeLessThan(0.02 * peakOf(samples));
    expect(Math.abs(first - last)).toBeLessThan(2 * stepRms(samples));
    // 接缝两侧各 50 毫秒的响度和整体相当，不是一段静音，也不是突然冒出来的一声
    const reach = Math.round(0.05 * MUSIC_RATE);
    const around = Float32Array.from([...samples.subarray(samples.length - reach), ...samples.subarray(0, reach)]);
    expect(rmsOf(around)).toBeGreaterThan(0.25 * rmsOf(samples));
    expect(rmsOf(around)).toBeLessThan(3 * rmsOf(samples));
  });

  it('接缝处相邻两个采样（最后一个和第一个）的差，不超过循环里任何一处相邻采样差的最大值', () => {
    let single = 0;
    for (let i = 1; i < samples.length; i++) single = Math.max(single, Math.abs((samples[i] as number) - (samples[i - 1] as number)));
    const seam = Math.abs((samples[0] as number) - (samples[samples.length - 1] as number));
    expect(seam).toBeLessThanOrEqual(single);
  });

  it('整段没有掉空：任何三秒的均方根都不低于整体的一半', () => {
    const window = 3 * MUSIC_RATE;
    let lowest = Number.POSITIVE_INFINITY;
    for (let at = 0; at + window <= samples.length; at += window / 3) lowest = Math.min(lowest, rmsOf(samples, at, at + window));
    expect(lowest).toBeGreaterThan(0.5 * rmsOf(samples));
  });

  it('主要能量在低中频：相邻采样差的均方根与均方根之比小，比环境声里的车流和鸟叫暗得多', () => {
    // 这个比值是 2π 乘上平均频率再除以采样率：0.2 相当于约 760 Hz
    expect(stepRms(samples) / rmsOf(samples)).toBeLessThan(0.2);
  });

  it('换采样率：时长不变，峰值和均方根不变，接缝仍然接近 0', () => {
    for (const rate of [16000, 48000]) {
      const other = music(kind, rate);
      expect(other.length).toBe(Math.round(musicSeconds(kind) * rate));
      expect(other.every((v) => Number.isFinite(v))).toBe(true);
      expect(rmsOf(other)).toBeCloseTo(MUSIC_RMS[kind], 5);
      expect(peakOf(other)).toBeLessThanOrEqual(MUSIC_PEAK_LIMIT);
      expect(Math.abs(peakOf(other) - peakOf(samples))).toBeLessThan(0.25 * peakOf(samples));
      expect(Math.abs(other[0] as number)).toBeLessThan(0.002);
      expect(Math.abs(other[other.length - 1] as number)).toBeLessThan(0.002);
    }
  });

  it('音高是对的：能量几乎都在 C 大调（A 小调）的七个音上，不在调外的五个半音上', () => {
    // 用戈策尔算法量 C2 到 B5 每个音的基频处的能量，按音高类加起来
    const length = 1 << 18;
    const perClass = new Array<number>(12).fill(0);
    for (let midi = 36; midi <= 83; midi++) {
      const w = (2 * Math.PI * 440 * Math.pow(2, (midi - 69) / 12)) / MUSIC_RATE;
      const c = 2 * Math.cos(w);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < length; i++) {
        const s = (samples[i] as number) + c * s1 - s2;
        s2 = s1;
        s1 = s;
      }
      perClass[midi % 12] = (perClass[midi % 12] as number) + s1 * s1 + s2 * s2 - c * s1 * s2;
    }
    const total = perClass.reduce((a, b) => a + b, 0);
    const inKey = [0, 2, 4, 5, 7, 9, 11].reduce((sum, pc) => sum + (perClass[pc] as number), 0);
    expect(inKey / total).toBeGreaterThan(0.9);
    // 主音 C 和 A 是最强的两个音高类之一
    const ranked = perClass.map((power, pc) => ({ power, pc })).sort((a, b) => b.power - a.power);
    expect(ranked.slice(0, 5).some((r) => r.pc === (kind === 'day' ? 0 : 9))).toBe(true);
  });
});

describe('跨进程', () => {
  it('另起一个进程合成两段音乐，哈希和这里的一样：结果不依赖进程里的状态，也不依赖代码有没有被预热', () => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'tools', 'measure-music.ts'), '--runs', '1', '--budget', '600000'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
    });
    expect(result.status).toBe(0);
    for (const kind of KINDS) expect(result.stdout).toContain(`SHA-256 ${ID_OF[kind].padEnd(10)} ${sha256(music(kind))}`);
  });
});

describe('白天和夜间的对比', () => {
  const brightness = (s: Float32Array): number => stepRms(s) / rmsOf(s);

  it('夜间更慢、更轻、更暗', () => {
    expect(MUSIC_BPM.night).toBeLessThan(MUSIC_BPM.day);
    expect(MUSIC_RMS.night).toBeLessThan(MUSIC_RMS.day);
    expect(brightness(music('night'))).toBeLessThan(brightness(music('day')));
  });

  it('两段不一样', () => {
    expect(sha256(music('day'))).not.toBe(sha256(music('night')));
  });
});

describe('比音效和环境声轻：缺省设置下不压过派单和送达的提示音', () => {
  const musicGain = groupGain(DEFAULT_SETTINGS, 'music');
  const effectsGain = groupGain(DEFAULT_SETTINGS, 'effects');
  const ambientGain = groupGain(DEFAULT_SETTINGS, 'ambient');
  const cues = ['takeoff', 'onTime', 'bigOrder'] as const;

  it('缺省的音乐这一路增益是 0.36，音效这一路是 1', () => {
    expect(musicGain).toBeCloseTo(0.36, 10);
    expect(effectsGain).toBe(1);
  });

  it('音乐的峰值（乘上缺省的音乐增益）比任何音效的峰值都低至少 6 分贝', () => {
    for (const kind of KINDS) {
      const peak = peakOf(music(kind)) * musicGain;
      for (const id of SOUND_IDS) expect(toDecibels(EFFECT_PEAKS[id] * effectsGain) - toDecibels(peak), `${kind} 对 ${id}`).toBeGreaterThanOrEqual(6);
    }
  });

  it('音乐的均方根（乘上缺省的音乐增益）比派单和送达提示音的有声段低至少 6 分贝', () => {
    for (const kind of KINDS) {
      const level = toDecibels(rmsOf(music(kind)) * musicGain);
      for (const id of cues) {
        const cue = toDecibels(activeRms(renderSound(id, 44100), 44100) * effectsGain);
        expect(cue - level, `${kind} 对 ${id}`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('音乐的均方根（乘上缺省的音乐增益）不超过同时段环境声的均方根', () => {
    expect(rmsOf(music('day')) * musicGain).toBeLessThanOrEqual(AMBIENT_RMS.day * ambientGain);
    expect(rmsOf(music('night')) * musicGain).toBeLessThanOrEqual(AMBIENT_RMS.night * ambientGain);
  });

});

describe('合成用时', () => {
  it('两段合计合成得很快：一遍的用时远小于 1 秒的预算（这里留足余量，防止机器忙时误报，精确的用时用 tools/measure-music.ts 量）', () => {
    const start = performance.now();
    renderMusicDay(MUSIC_RATE);
    renderMusicNight(MUSIC_RATE);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('tools/measure-music.ts 的命令行', () => {
  const script = join(ROOT, 'tools', 'measure-music.ts');
  const run = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });

  it('--help：退出码 0，说明里有各个选项', () => {
    const { status, stdout } = run('--help');
    expect(status).toBe(0);
    for (const option of ['--runs', '--rate', '--budget']) expect(stdout).toContain(option);
  });

  it('参数不合理：退出码 2', () => {
    for (const args of [['--runs', '0'], ['--runs', 'x'], ['--rate', '100'], ['--budget', '-1'], ['--budget', 'abc']]) {
      expect(run(...args).status, args.join(' ')).toBe(2);
    }
  });

  it('合成一遍：打印用时和两段的 SHA-256，预算够大时退出码 0，预算小到不可能时退出码 1', () => {
    const ok = run('--runs', '1', '--budget', '600000');
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('冷启动');
    expect(ok.stdout).toMatch(/SHA-256 musicDay\s+[0-9a-f]{64}/);
    expect(ok.stdout).toMatch(/SHA-256 musicNight\s+[0-9a-f]{64}/);
    expect(run('--runs', '1', '--budget', '0.001').status).toBe(1);
  });
});

describe('tools/render-sounds.ts 写出音乐和混音', () => {
  function readWav(path: string): { rate: number; samples: Float32Array } {
    const bytes = readFileSync(path);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(bytes.toString('latin1', 0, 4)).toBe('RIFF');
    expect(bytes.toString('latin1', 8, 12)).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint16(34, true)).toBe(16);
    const count = view.getUint32(40, true) / 2;
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
    return { rate: view.getUint32(24, true), samples };
  }

  it('--only 音乐名：每段音乐存一遍循环和接了三遍的两个文件，采样率是音乐的采样率；--mix 另存白天和夜间的混音样本', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sky-music-'));
    try {
      const result = spawnSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', join(ROOT, 'tools', 'render-sounds.ts'), '--out', dir, '--rate', '22050', '--only', 'musicDay,musicNight', '--mix'],
        { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
      );
      expect(result.status, result.stderr).toBe(0);
      for (const kind of KINDS) {
        const once = readWav(join(dir, `${ID_OF[kind]}.wav`));
        const triple = readWav(join(dir, `${ID_OF[kind]}-x3.wav`));
        expect(once.rate).toBe(MUSIC_RATE);
        expect(triple.rate).toBe(MUSIC_RATE);
        expect(once.samples.length).toBe(musicLength(kind, MUSIC_RATE));
        expect(triple.samples.length).toBe(3 * once.samples.length);
        // 16 位量化之后和合成的采样只差半个量化步
        for (const i of [0, 1000, 123456, once.samples.length - 1]) expect(Math.abs((once.samples[i] as number) - (music(kind)[i] as number))).toBeLessThan(1 / 32768);
      }
      for (const name of ['mixDay', 'mixNight']) {
        const mix = readWav(join(dir, `${name}.wav`));
        expect(mix.rate).toBe(22050);
        expect(mix.samples.length).toBe(48 * 22050);
        // 混音里有音乐、环境声和音效：峰值不削波，音效出现的地方（5.5 秒的准时送达）比只有音乐和环境声的地方响
        expect(peakOf(mix.samples)).toBeGreaterThan(0.1);
        expect(peakOf(mix.samples)).toBeLessThan(0.9);
        const quiet = rmsOf(mix.samples, Math.round(2 * 22050), Math.round(2.9 * 22050));
        const cue = rmsOf(mix.samples, Math.round(5.5 * 22050), Math.round(5.8 * 22050));
        expect(cue).toBeGreaterThan(1.3 * quiet);
        expect(quiet).toBeGreaterThan(0);
      }
      // 没有选 takeoff 等音效，也不会写它们的文件
      expect(() => readFileSync(join(dir, 'takeoff.wav'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
