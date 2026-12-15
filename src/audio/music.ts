// 背景音乐的合成：白天和夜间各一段，离线合成成一段单声道的音频缓冲，可以无缝循环。和音效、环境声一样是确定性的纯函数：
// 给定采样率，返回 Float32Array，同一个版本每次合成的采样逐位相同。乐谱见 music-score.ts。
// 做法：
//   每个音色的每个音高只合成一次，缓存成一小段采样（一个音的模板），再按乐谱里的时间叠加到各层上，所以合成很快。
//   越过循环末尾的部分绕回开头，每个音的余音在接缝处是连着的。旋律过一道回声，回声同样绕回开头。
//   铺底的音量随小节缓缓起伏，起伏的周期在整个循环里正好是整数个。
//   三层先调到彼此的比例，再整体调到目标电平，最后把循环的起点挪到附近最平的过零点，首尾两个采样都接近 0，接缝处没有爆音。
// 音色：白天的旋律是柔和的拨弦，夜间的旋律是钟琴。铺底是几个略微走音的正弦叠成的软和弦，低音是很轻的正弦。
// 电平很低，主要能量在 100 到 1000 Hz，放进游戏时比环境声轻，比音效轻得多。
import { TWO_PI, makeRandom, rmsOf } from './dsp.ts';
import { CHORDS, MUSIC_BARS, MUSIC_BPM, STEPS_PER_BAR, composeScore } from './music-score.ts';
import type { ChordName, MusicKind } from './music-score.ts';

/** 音乐的合成采样率。内容里几乎没有 8 kHz 以上的成分，和环境声一样用较低的采样率，省内存也省合成时间。 */
export const MUSIC_RATE = 24000;

/** 两段循环的均方根（线性幅度）。白天约 -28 分贝，夜间约 -29 分贝。放进游戏时再乘音乐这一路的增益（缺省 0.36），比环境声轻，比派单和送达的提示音轻 6 分贝以上。 */
export const MUSIC_RMS = { day: 0.04, night: 0.034 } as const;

/** 一遍循环的秒数：小节数乘每小节的八分音符数，再乘每个八分音符的秒数。白天约 87.3 秒，夜间 80 秒，长度不同，交替时不会听出同步的重复。 */
export function musicSeconds(kind: MusicKind): number {
  return (MUSIC_BARS[kind] * STEPS_PER_BAR * 30) / MUSIC_BPM[kind];
}

/** 一遍循环在给定采样率下有多少个采样。 */
export function musicLength(kind: MusicKind, sampleRate: number): number {
  return Math.round(musicSeconds(kind) * sampleRate);
}

/** 一个分音：频率是基频的倍数，amp 是相对幅度，t60 是衰减到千分之一（-60 分贝）的秒数。 */
interface Overtone {
  readonly ratio: number;
  readonly amp: number;
  readonly t60: number;
}

/** 拨弦或敲击的音色：一组各自指数衰减的分音，音越高衰减越快。 */
interface Voice {
  readonly partials: readonly Overtone[];
  /** 起音的秒数，开头按半个余弦淡入。 */
  readonly attack: number;
  /** 衰减时间的参考音高。比它低的音衰减得慢，比它高的更快，快慢的比例在 0.55 到 1.6 之间。 */
  readonly refHz: number;
  /** 音高对衰减时间的影响：参考音高与本音之比的几次方。 */
  readonly tilt: number;
  /** 弦的刚性：第 k 个分音的频率乘上 sqrt(1 + warp * k * k)，高分音略微偏高。钟琴的分音比例已经写定，不用它。 */
  readonly warp: number;
  /** 模板只合成最慢的分音衰减到千分之一所需时间的这个比例，之后再淡出。余音低于 -30 分贝，混进别的声音里听不出。 */
  readonly keep: number;
}

/** 铺底的一个振荡器：ratio 是相对和弦音的倍数（略微偏离整数倍就是走音，叠在一起有轻微的合唱效果），amp 是相对幅度。 */
interface PadPartial {
  readonly ratio: number;
  readonly amp: number;
}

interface Style {
  readonly melody: Voice;
  readonly bass: Voice;
  readonly pad: readonly PadPartial[];
  /** 铺底每个和弦淡入和淡出的秒数。上一个和弦淡出的同时下一个淡入，按等功率的曲线交叉。 */
  readonly padFade: number;
  /** 铺底的音量起伏一个周期占几个小节，和起伏的幅度。 */
  readonly breathBars: number;
  readonly breathDepth: number;
  /** 回声：间隔的拍数，每一圈留下的比例，反馈里低通的截止频率（赫兹），回声越重复越暗。 */
  readonly echoBeats: number;
  readonly echoFeedback: number;
  readonly echoCutoff: number;
  /** 旋律的起点随机提前或推后的最大秒数，拨弦不会每一下都踩在格子上。 */
  readonly jitter: number;
  /** 三层相互的均方根比例。 */
  readonly levels: { readonly melody: number; readonly pad: number; readonly bass: number };
  /** 铺底的初相和旋律的起点抖动用的种子。 */
  readonly seed: number;
}

/** 走音的比例：高 4 音分，也就是 2 的 4/1200 次方。 */
const DETUNE = 1.0023;

const STYLES: Readonly<Record<MusicKind, Style>> = {
  day: {
    // 柔和的拨弦：五个谐波加一点极短的高频脆响，像尼龙弦或拇指琴
    melody: {
      partials: [
        { ratio: 1, amp: 1, t60: 2.4 },
        { ratio: 2, amp: 0.45, t60: 1.5 },
        { ratio: 3, amp: 0.28, t60: 1 },
        { ratio: 4, amp: 0.13, t60: 0.6 },
        { ratio: 5, amp: 0.06, t60: 0.38 },
        { ratio: 7.1, amp: 0.025, t60: 0.07 },
      ],
      attack: 0.003,
      refHz: 523.25,
      tilt: 0.35,
      warp: 0.00015,
      keep: 0.5,
    },
    bass: {
      partials: [
        { ratio: 1, amp: 1, t60: 2.4 },
        { ratio: 2, amp: 0.4, t60: 1.5 },
        { ratio: 3, amp: 0.12, t60: 0.9 },
      ],
      attack: 0.012,
      refHz: 110,
      tilt: 0,
      warp: 0,
      keep: 0.4,
    },
    pad: [
      { ratio: 1, amp: 1 },
      { ratio: DETUNE, amp: 0.4 },
      { ratio: 2, amp: 0.3 },
      { ratio: 3, amp: 0.14 },
      { ratio: 4, amp: 0.06 },
    ],
    padFade: 1,
    breathBars: 8,
    breathDepth: 0.15,
    echoBeats: 0.75,
    echoFeedback: 0.34,
    echoCutoff: 3000,
    jitter: 0.005,
    levels: { melody: 0.6, pad: 1, bass: 0.28 },
    seed: 0x6d75_7001,
  },
  night: {
    // 钟琴：基音略带合唱，加几个不成整数倍的分音，衰减很慢
    melody: {
      partials: [
        { ratio: 1, amp: 1, t60: 3.8 },
        { ratio: 1.0013, amp: 0.18, t60: 3.4 },
        { ratio: 2, amp: 0.14, t60: 2 },
        { ratio: 2.756, amp: 0.1, t60: 1.4 },
        { ratio: 5.404, amp: 0.04, t60: 0.7 },
      ],
      attack: 0.005,
      refHz: 880,
      tilt: 0.25,
      warp: 0,
      keep: 0.5,
    },
    bass: {
      partials: [
        { ratio: 1, amp: 1, t60: 3.2 },
        { ratio: 2, amp: 0.3, t60: 2 },
      ],
      attack: 0.015,
      refHz: 110,
      tilt: 0,
      warp: 0,
      keep: 0.4,
    },
    pad: [
      { ratio: 1, amp: 1 },
      { ratio: DETUNE, amp: 0.4 },
      { ratio: 2, amp: 0.2 },
      { ratio: 3, amp: 0.07 },
    ],
    padFade: 1.6,
    breathBars: 12,
    breathDepth: 0.15,
    echoBeats: 1,
    echoFeedback: 0.42,
    echoCutoff: 1800,
    jitter: 0.008,
    levels: { melody: 0.55, pad: 1, bass: 0.3 },
    seed: 0x6d75_7002,
  },
};

/** 模板结尾淡出的秒数。 */
const TEMPLATE_RELEASE = 0.15;

/** 回声预热的秒数，比回声衰减完所需的时间长（夜间最慢，每圈留下 0.42，七圈之后低于千分之二）。 */
const ECHO_WARM_SECONDS = 8;

/** 循环起点前后各这么多秒之内找过零点。 */
const SEAM_REACH_SECONDS = 0.2;

/** MIDI 音号换成频率，69 是 440 赫兹。 */
function midiHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 在 out 里叠加一个衰减的正弦 amp * r^i * sin(w * i + phase)，用两阶递推算，每个采样只要两次乘法。
 * t60 是衰减到千分之一的秒数，Infinity 表示不衰减。
 */
function addDamped(out: Float32Array, sampleRate: number, freq: number, amp: number, t60: number, phase: number): void {
  const w = (TWO_PI * freq) / sampleRate;
  const r = Math.pow(10, -3 / (t60 * sampleRate));
  const c = 2 * r * Math.cos(w);
  const r2 = r * r;
  let older = amp * Math.sin(phase);
  let newer = amp * r * Math.sin(w + phase);
  const n = out.length;
  if (n > 0) out[0] += older;
  if (n > 1) out[1] += newer;
  for (let i = 2; i < n; i++) {
    const next = c * newer - r2 * older;
    out[i] += next;
    older = newer;
    newer = next;
  }
}

/** 开头淡入、结尾淡出，都是半个余弦。 */
function shape(samples: Float32Array, fadeIn: number, fadeOut: number): void {
  const n = samples.length;
  const inLength = Math.min(n, fadeIn);
  const outLength = Math.min(n >> 1, fadeOut);
  for (let i = 0; i < inLength; i++) samples[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / inLength);
  for (let i = 0; i < outLength; i++) samples[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / outLength);
}

/** 一个拨弦或敲击的音：各分音按各自的时间衰减，高于采样率 0.45 倍的分音不加，低采样率下不会出现混叠的尖声。 */
function strikeTemplate(voice: Voice, midi: number, sampleRate: number): Float32Array {
  const hz = midiHz(midi);
  const stretch = Math.min(1.6, Math.max(0.55, Math.pow(voice.refHz / hz, voice.tilt)));
  let longest = 0;
  for (const p of voice.partials) longest = Math.max(longest, p.t60);
  const out = new Float32Array(Math.round(longest * stretch * voice.keep * sampleRate));
  for (const p of voice.partials) {
    const freq = hz * p.ratio * Math.sqrt(1 + voice.warp * p.ratio * p.ratio);
    if (freq < sampleRate * 0.45) addDamped(out, sampleRate, freq, p.amp, p.t60 * stretch, 0);
  }
  shape(out, Math.round(voice.attack * sampleRate), Math.round(TEMPLATE_RELEASE * sampleRate));
  return out;
}

/**
 * 一个小节的铺底：和弦的四个音各叠几个略微走音的正弦，初相随机。开头按正弦曲线淡入，小节结束后按余弦曲线淡出，
 * 淡出的部分压在下一小节的淡入上，两条曲线的平方和是 1，交叉处的功率不起伏。
 */
function padTemplate(style: Style, voicing: readonly number[], sampleRate: number, barSeconds: number, random: () => number): Float32Array {
  const bar = Math.round(barSeconds * sampleRate);
  const fade = Math.round(style.padFade * sampleRate);
  const out = new Float32Array(bar + fade);
  for (const midi of voicing) {
    const hz = midiHz(midi);
    for (const p of style.pad) {
      const freq = hz * p.ratio;
      if (freq < sampleRate * 0.45) addDamped(out, sampleRate, freq, p.amp, Number.POSITIVE_INFINITY, TWO_PI * random());
    }
  }
  const rise = Math.min(fade, out.length);
  for (let i = 0; i < rise; i++) out[i] *= Math.sin((Math.PI / 2) * (i / fade));
  for (let i = bar; i < out.length; i++) out[i] *= Math.cos((Math.PI / 2) * ((i - bar) / fade));
  return out;
}

/** 把模板按增益叠加到 out 上，起点是采样序号，越过末尾的部分绕回开头。 */
function mixInto(out: Float32Array, template: Float32Array, start: number, gain: number): void {
  const n = out.length;
  const at = ((start % n) + n) % n;
  const first = Math.min(template.length, n - at);
  for (let i = 0; i < first; i++) out[at + i] += template[i] * gain;
  for (let i = first; i < template.length; i++) out[i - first] += template[i] * gain;
}

/**
 * 带低通的反馈回声，原地处理，首尾相接：先用数组结尾的 warm 个采样预热，再处理整段，所以开头已经带着结尾留下的回声。
 * 反馈里的低通让每一圈重复都更暗一些。
 */
function feedbackEcho(samples: Float32Array, delay: number, feedback: number, damp: number, warm: number): void {
  const n = samples.length;
  const ring = new Float32Array(delay);
  let at = 0;
  let low = 0;
  for (let i = n - warm; i < n; i++) {
    low += damp * (ring[at] - low);
    ring[at] = samples[i] + feedback * low;
    if (++at === delay) at = 0;
  }
  for (let i = 0; i < n; i++) {
    low += damp * (ring[at] - low);
    const y = samples[i] + feedback * low;
    ring[at] = y;
    samples[i] = y;
    if (++at === delay) at = 0;
  }
}

/**
 * 循环的新起点：名义起点前后 SEAM_REACH_SECONDS 之内最平的过零点，也就是相邻两个采样异号、两者绝对值的较大者最小的那一处。
 * 以它为起点，新的第一个采样和最后一个采样分处零点两侧，绝对值都很小。
 * 循环是首尾相接的，起点挪动不改变听感，只是接缝正好落在波形穿过零点的地方，没有爆音。
 */
function seamStart(samples: Float32Array, sampleRate: number): number {
  const n = samples.length;
  const reach = Math.min(Math.round(SEAM_REACH_SECONDS * sampleRate), n >> 1);
  let best = 0;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let k = -reach; k < reach; k++) {
    const i = (k + n) % n;
    const before = samples[(i + n - 1) % n];
    const here = samples[i];
    const cost = Math.max(Math.abs(before), Math.abs(here));
    if (before * here <= 0 && cost < bestCost) {
      best = i;
      bestCost = cost;
    }
  }
  return best;
}

/** 合成一段音乐。 */
function renderMusic(kind: MusicKind, sampleRate: number): Float32Array {
  const style = STYLES[kind];
  const score = composeScore(kind);
  const n = musicLength(kind, sampleRate);
  const stepSamples = (sampleRate * 30) / score.bpm;
  const barSeconds = (STEPS_PER_BAR * 30) / score.bpm;
  const random = makeRandom(style.seed);

  // 旋律，再过回声
  const melody = new Float32Array(n);
  const struck = new Map<number, Float32Array>();
  for (const note of score.melody) {
    let template = struck.get(note.midi);
    if (template === undefined) {
      template = strikeTemplate(style.melody, note.midi, sampleRate);
      struck.set(note.midi, template);
    }
    const shift = (random() - 0.5) * 2 * style.jitter * sampleRate;
    mixInto(melody, template, Math.round(note.step * stepSamples + shift), note.velocity);
  }
  const delay = Math.max(1, Math.round(((style.echoBeats * 60) / score.bpm) * sampleRate));
  const damp = 1 - Math.exp((-TWO_PI * style.echoCutoff) / sampleRate);
  feedbackEcho(melody, delay, style.echoFeedback, damp, Math.min(n, Math.round(ECHO_WARM_SECONDS * sampleRate)));

  // 铺底：每个小节一个和弦，音量按小节缓缓起伏。音相同的和弦共用一个模板
  const pad = new Float32Array(n);
  const voiced = new Map<string, Float32Array>();
  score.chords.forEach((name: ChordName, bar) => {
    const voicing = CHORDS[name].pad;
    const key = voicing.join(',');
    let template = voiced.get(key);
    if (template === undefined) {
      template = padTemplate(style, voicing, sampleRate, barSeconds, random);
      voiced.set(key, template);
    }
    const breath = 1 + style.breathDepth * Math.sin((TWO_PI * (bar + 0.5)) / style.breathBars);
    mixInto(pad, template, Math.round(bar * STEPS_PER_BAR * stepSamples), breath);
  });

  // 低音
  const bass = new Float32Array(n);
  const rooted = new Map<number, Float32Array>();
  for (const note of score.bass) {
    let template = rooted.get(note.midi);
    if (template === undefined) {
      template = strikeTemplate(style.bass, note.midi, sampleRate);
      rooted.set(note.midi, template);
    }
    mixInto(bass, template, Math.round(note.step * stepSamples), note.velocity);
  }

  // 三层按比例相加，存回旋律那一层
  const gainMelody = style.levels.melody / rmsOf(melody);
  const gainPad = style.levels.pad / rmsOf(pad);
  const gainBass = style.levels.bass / rmsOf(bass);
  let squares = 0;
  for (let i = 0; i < n; i++) {
    const v = melody[i] * gainMelody + pad[i] * gainPad + bass[i] * gainBass;
    melody[i] = v;
    squares += v * v;
  }

  // 整体调到目标电平，同时把起点挪到过零点。铺底那一层已经加进去了，拿它的空间装结果
  const scale = MUSIC_RMS[kind] / Math.sqrt(squares / n);
  const start = seamStart(melody, sampleRate);
  const out = pad;
  for (let i = start; i < n; i++) out[i - start] = melody[i] * scale;
  for (let i = 0; i < start; i++) out[n - start + i] = melody[i] * scale;
  return out;
}

/** 白天的音乐：C 大调，88 拍每分钟，柔和的拨弦旋律，软和弦铺底，很轻的低音。和弦进行是 I、vi、IV、V 及其换位。 */
export function renderMusicDay(sampleRate: number = MUSIC_RATE): Float32Array {
  return renderMusic('day', sampleRate);
}

/** 夜间的音乐：A 小调，72 拍每分钟，稀疏的钟琴旋律，更暖更慢的铺底。 */
export function renderMusicNight(sampleRate: number = MUSIC_RATE): Float32Array {
  return renderMusic('night', sampleRate);
}

// 高峰多一层轻短的木质敲击。四小节一个循环，尾音在下一拍前消失。
export function renderRush(): Float32Array {
  const beat = MUSIC_RATE * 60 / MUSIC_BPM.day;
  const samples = new Float32Array(Math.round(16 * beat));
  for (const tick of [0, 3, 6, 8, 11, 14, 15, 16, 19, 22, 24, 27, 30]) {
    const start = Math.round(tick * beat / 2);
    const accent = tick % 8 === 0;
    const pitch = accent ? 220 : 440;
    for (let i = 0; i < MUSIC_RATE * 0.16; i++) {
      const t = i / MUSIC_RATE;
      const phase = TWO_PI * pitch * t;
      const envelope = Math.min(1, 300 * t) * Math.exp(-40 * t) * (1 - t / 0.16);
      samples[start + i] = (accent ? 0.058 : 0.031) * envelope * (Math.sin(phase) + 0.35 * Math.sin(2.4 * phase));
    }
  }
  return samples;
}
