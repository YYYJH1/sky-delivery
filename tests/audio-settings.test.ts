// 声音的设置：总开关、总音量、音效、环境声和音乐三路分组音量、失去焦点时是否静音。存在 localStorage 里，读写都包在 try/catch 里，读不到或读到坏数据时用默认值。
import { describe, expect, it } from 'vitest';
import { BLUR_GAIN, DEFAULT_SETTINGS, SETTINGS_KEY, groupGain, loadSettings, masterGain, mergeSettings, parseSettings, saveSettings, volumeGain } from '../src/audio/settings.ts';
import type { AudioSettings, StorageLike } from '../src/audio/settings.ts';

/** 内存里的假 localStorage。 */
function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const DEFAULTS: AudioSettings = { enabled: true, volume: 0.7, effectsVolume: 1, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: false };

describe('默认值', () => {
  it('声音开着，总音量 0.7，音效和环境声两路都是满的，音乐 0.6，失去焦点时只降低音量不静音', () => {
    expect(DEFAULT_SETTINGS).toEqual(DEFAULTS);
    expect(DEFAULT_SETTINGS.musicVolume).toBe(0.6);
  });

  it('键不放在存档的键前缀（sky-delivery.）下，清空存档不会连设置一起清掉', () => {
    expect(SETTINGS_KEY.startsWith('sky-delivery.')).toBe(false);
    expect(SETTINGS_KEY).toBe('sky-delivery-audio');
  });
});

describe('parseSettings：读存下来的文字', () => {
  it('合格的内容原样读出来', () => {
    expect(parseSettings('{"enabled":false,"volume":0.3,"effectsVolume":0.4,"ambientVolume":0.2,"musicVolume":0.5,"muteOnBlur":true}'))
      .toEqual({ enabled: false, volume: 0.3, effectsVolume: 0.4, ambientVolume: 0.2, musicVolume: 0.5, muteOnBlur: true });
    expect(parseSettings('{"version":1,"enabled":true,"volume":1,"effectsVolume":0,"ambientVolume":1,"musicVolume":0,"muteOnBlur":false}'))
      .toEqual({ enabled: true, volume: 1, effectsVolume: 0, ambientVolume: 1, musicVolume: 0, muteOnBlur: false });
  });

  it('没有存过（null）、空串、不是 JSON，都用默认值', () => {
    expect(parseSettings(null)).toEqual(DEFAULTS);
    expect(parseSettings('')).toEqual(DEFAULTS);
    expect(parseSettings('{坏了')).toEqual(DEFAULTS);
    expect(parseSettings('undefined')).toEqual(DEFAULTS);
  });

  it('JSON 但不是对象（数字、字符串、null、数组、布尔），都用默认值', () => {
    for (const text of ['5', '"abc"', 'null', '[1,2,3]', 'true', '[]']) expect(parseSettings(text), text).toEqual(DEFAULTS);
  });

  it('缺的项用默认值，多出来的项忽略', () => {
    expect(parseSettings('{"volume":0.2}')).toEqual({ ...DEFAULTS, volume: 0.2 });
    expect(parseSettings('{"enabled":false}')).toEqual({ ...DEFAULTS, enabled: false });
    expect(parseSettings('{"volume":0.4,"theme":"dark","extra":[1]}')).toEqual({ ...DEFAULTS, volume: 0.4 });
  });

  it('类型不对的项用默认值，别的项照常读', () => {
    expect(parseSettings('{"enabled":"yes","volume":"0.5","muteOnBlur":1}')).toEqual(DEFAULTS);
    expect(parseSettings('{"enabled":false,"volume":null,"muteOnBlur":true}')).toEqual({ ...DEFAULTS, enabled: false, muteOnBlur: true });
    expect(parseSettings('{"volume":{"a":1}}')).toEqual(DEFAULTS);
    expect(parseSettings('{"volume":[0.5]}')).toEqual(DEFAULTS);
    expect(parseSettings('{"effectsVolume":"loud","ambientVolume":true}')).toEqual(DEFAULTS);
    expect(parseSettings('{"effectsVolume":null,"ambientVolume":[0.5],"volume":0.2}')).toEqual({ ...DEFAULTS, volume: 0.2 });
    // 音乐音量的类型不对：用默认值 0.6，别的项照常读
    expect(parseSettings('{"musicVolume":"loud"}')).toEqual(DEFAULTS);
    expect(parseSettings('{"musicVolume":true,"volume":0.2}')).toEqual({ ...DEFAULTS, volume: 0.2 });
    expect(parseSettings('{"musicVolume":null,"effectsVolume":0.5}')).toEqual({ ...DEFAULTS, effectsVolume: 0.5 });
    expect(parseSettings('{"musicVolume":[0.2]}')).toEqual(DEFAULTS);
    expect(parseSettings('{"musicVolume":{"a":1}}')).toEqual(DEFAULTS);
  });

  it('音量超出范围就截到 0 到 1，保留两位小数', () => {
    expect(parseSettings('{"volume":7}').volume).toBe(1);
    expect(parseSettings('{"volume":-2}').volume).toBe(0);
    expect(parseSettings('{"volume":0.123456}').volume).toBe(0.12);
    expect(parseSettings('{"volume":1e-9}').volume).toBe(0);
    expect(parseSettings('{"volume":0}').volume).toBe(0);
    // 三路分组音量按同样的办法校验
    for (const key of ['effectsVolume', 'ambientVolume', 'musicVolume'] as const) {
      expect(parseSettings(`{"${key}":7}`)[key], key).toBe(1);
      expect(parseSettings(`{"${key}":-2}`)[key], key).toBe(0);
      expect(parseSettings(`{"${key}":0.123456}`)[key], key).toBe(0.12);
      expect(parseSettings(`{"${key}":0}`)[key], key).toBe(0);
    }
  });

  it('音量不是有限的数字（JSON 写不出 NaN 和无穷大，但 1e999 会读成无穷大）用默认值', () => {
    expect(parseSettings('{"volume":1e999}').volume).toBe(0.7);
    expect(parseSettings('{"volume":-1e999}').volume).toBe(0.7);
    expect(parseSettings('{"effectsVolume":1e999,"ambientVolume":-1e999}')).toEqual(DEFAULTS);
    expect(parseSettings('{"musicVolume":1e999}').musicVolume).toBe(0.6);
    expect(parseSettings('{"musicVolume":-1e999}').musicVolume).toBe(0.6);
  });

  it('旧版存的设置只有总开关、总音量和失去焦点静音三项，读进来时三路分组音量取默认值（音效和环境声满，音乐 0.6），其余照旧', () => {
    const old = '{"version":1,"enabled":false,"volume":0.35,"muteOnBlur":true}';
    expect(parseSettings(old)).toEqual({ enabled: false, volume: 0.35, effectsVolume: 1, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: true });
    const storage = memoryStorage({ [SETTINGS_KEY]: old });
    expect(loadSettings(storage)).toEqual({ enabled: false, volume: 0.35, effectsVolume: 1, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: true });
    // 读进来之后再存，写出来的就是带分组音量的新格式，版本号不变
    expect(saveSettings(storage, loadSettings(storage))).toBe(true);
    expect(JSON.parse(storage.data.get(SETTINGS_KEY) as string)).toEqual({ version: 1, enabled: false, volume: 0.35, effectsVolume: 1, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: true });
  });

  it('上一版存的设置有音效和环境声两路音量，没有音乐音量：音乐取默认值 0.6，两路音量照旧', () => {
    const previous = '{"version":1,"enabled":true,"volume":0.8,"effectsVolume":0.4,"ambientVolume":0.25,"muteOnBlur":false}';
    expect(parseSettings(previous)).toEqual({ enabled: true, volume: 0.8, effectsVolume: 0.4, ambientVolume: 0.25, musicVolume: 0.6, muteOnBlur: false });
    const storage = memoryStorage({ [SETTINGS_KEY]: previous });
    expect(loadSettings(storage).musicVolume).toBe(0.6);
    // 存回去之后下次读到的音乐音量就是存下来的值
    saveSettings(storage, { ...loadSettings(storage), musicVolume: 0.2 });
    expect(loadSettings(storage)).toEqual({ enabled: true, volume: 0.8, effectsVolume: 0.4, ambientVolume: 0.25, musicVolume: 0.2, muteOnBlur: false });
  });

  it('读出来的是新对象，改它不会改默认值', () => {
    const a = parseSettings(null);
    a.volume = 0.1;
    a.effectsVolume = 0.1;
    a.musicVolume = 0.1;
    expect(DEFAULT_SETTINGS.volume).toBe(0.7);
    expect(DEFAULT_SETTINGS.effectsVolume).toBe(1);
    expect(DEFAULT_SETTINGS.musicVolume).toBe(0.6);
    expect(parseSettings(null).volume).toBe(0.7);
    expect(parseSettings(null).effectsVolume).toBe(1);
  });
});

describe('mergeSettings：在已有的设置上改几项', () => {
  it('只改给出的合格项', () => {
    expect(mergeSettings(DEFAULTS, { volume: 0.2 })).toEqual({ ...DEFAULTS, volume: 0.2 });
    expect(mergeSettings(DEFAULTS, { enabled: false, muteOnBlur: true })).toEqual({ ...DEFAULTS, enabled: false, muteOnBlur: true });
    expect(mergeSettings(DEFAULTS, { effectsVolume: 0.5 })).toEqual({ ...DEFAULTS, effectsVolume: 0.5 });
    expect(mergeSettings(DEFAULTS, { ambientVolume: 0 })).toEqual({ ...DEFAULTS, ambientVolume: 0 });
    expect(mergeSettings(DEFAULTS, { musicVolume: 0.25 })).toEqual({ ...DEFAULTS, musicVolume: 0.25 });
    expect(mergeSettings(DEFAULTS, {})).toEqual(DEFAULTS);
  });

  it('不合格的项保持原值，音量截到 0 到 1', () => {
    const base: AudioSettings = { enabled: false, volume: 0.4, effectsVolume: 0.6, ambientVolume: 0.3, musicVolume: 0.2, muteOnBlur: true };
    expect(mergeSettings(base, { enabled: 'x', volume: 'loud', effectsVolume: '1', ambientVolume: {}, musicVolume: [], muteOnBlur: 0 })).toEqual(base);
    expect(mergeSettings(base, { volume: Number.NaN, effectsVolume: Number.NaN, ambientVolume: Number.POSITIVE_INFINITY, musicVolume: Number.NEGATIVE_INFINITY })).toEqual(base);
    expect(mergeSettings(base, { musicVolume: Number.NaN })).toEqual(base);
    expect(mergeSettings(base, { volume: 3 }).volume).toBe(1);
    expect(mergeSettings(base, { volume: -3 }).volume).toBe(0);
    expect(mergeSettings(base, { effectsVolume: 3 }).effectsVolume).toBe(1);
    expect(mergeSettings(base, { ambientVolume: -3 }).ambientVolume).toBe(0);
    expect(mergeSettings(base, { musicVolume: 3 }).musicVolume).toBe(1);
    expect(mergeSettings(base, { musicVolume: -3 }).musicVolume).toBe(0);
    // 改一项不动别的项
    expect(mergeSettings(base, { effectsVolume: 0.9 })).toEqual({ ...base, effectsVolume: 0.9 });
    expect(mergeSettings(base, { musicVolume: 0.9 })).toEqual({ ...base, musicVolume: 0.9 });
  });

  it('不改传入的对象', () => {
    const base: AudioSettings = { enabled: true, volume: 0.5, effectsVolume: 0.8, ambientVolume: 0.8, musicVolume: 0.8, muteOnBlur: false };
    mergeSettings(base, { volume: 0.9, effectsVolume: 0.1, ambientVolume: 0.1, musicVolume: 0.1 });
    expect(base).toEqual({ enabled: true, volume: 0.5, effectsVolume: 0.8, ambientVolume: 0.8, musicVolume: 0.8, muteOnBlur: false });
  });
});

describe('loadSettings 和 saveSettings：读写 localStorage', () => {
  it('存了再读，得到同样的设置，存下来的是带版本号的 JSON', () => {
    const storage = memoryStorage();
    const settings: AudioSettings = { enabled: false, volume: 0.35, effectsVolume: 0.25, ambientVolume: 0.85, musicVolume: 0.45, muteOnBlur: true };
    expect(saveSettings(storage, settings)).toBe(true);
    expect(JSON.parse(storage.data.get(SETTINGS_KEY) as string)).toEqual({ version: 1, ...settings });
    expect(loadSettings(storage)).toEqual(settings);
  });

  it('没有存过、存的内容是坏数据，读到默认值', () => {
    expect(loadSettings(memoryStorage())).toEqual(DEFAULTS);
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{"volume":' }))).toEqual(DEFAULTS);
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '12345' }))).toEqual(DEFAULTS);
  });

  it('没有本地存储（null）：读到默认值，存返回 false', () => {
    expect(loadSettings(null)).toEqual(DEFAULTS);
    expect(saveSettings(null, DEFAULTS)).toBe(false);
  });

  it('读的时候抛错（隐私模式、被禁用）：读到默认值，不抛错', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
    };
    expect(loadSettings(broken)).toEqual(DEFAULTS);
  });

  it('写的时候抛错（空间满了）：返回 false，不抛错', () => {
    const full: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      },
    };
    expect(() => saveSettings(full, DEFAULTS)).not.toThrow();
    expect(saveSettings(full, DEFAULTS)).toBe(false);
  });

  it('别的键不受影响', () => {
    const storage = memoryStorage({ 'sky-delivery.main': 'save', other: 'x' });
    saveSettings(storage, DEFAULTS);
    expect(storage.data.get('sky-delivery.main')).toBe('save');
    expect(storage.data.get('other')).toBe('x');
  });
});

describe('masterGain：总增益', () => {
  const on: AudioSettings = { enabled: true, volume: 0.5, effectsVolume: 1, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: false };

  it('有焦点：音量的平方，滑块的手感更接近听感', () => {
    expect(masterGain(on, true, true)).toBeCloseTo(0.25, 10);
    expect(masterGain({ ...on, volume: 1 }, true, true)).toBe(1);
    expect(masterGain({ ...on, volume: 0 }, true, true)).toBe(0);
  });

  it('关掉声音，或者页面不可见：0', () => {
    expect(masterGain({ ...on, enabled: false }, true, true)).toBe(0);
    expect(masterGain(on, true, false)).toBe(0);
    expect(masterGain(on, false, false)).toBe(0);
  });

  it('失去焦点但还看得见：音量降低，设置了失去焦点时静音则是 0', () => {
    expect(masterGain(on, false, true)).toBeCloseTo(0.25 * BLUR_GAIN, 10);
    expect(masterGain(on, false, true)).toBeLessThan(masterGain(on, true, true));
    expect(masterGain(on, false, true)).toBeGreaterThan(0);
    expect(masterGain({ ...on, muteOnBlur: true }, false, true)).toBe(0);
    // 有焦点时 muteOnBlur 不起作用
    expect(masterGain({ ...on, muteOnBlur: true }, true, true)).toBeCloseTo(0.25, 10);
  });

  it('降低的幅度是 6 到 12 分贝', () => {
    const drop = 20 * Math.log10(BLUR_GAIN);
    expect(drop).toBeLessThan(-6);
    expect(drop).toBeGreaterThan(-12);
  });
});

describe('volumeGain 和 groupGain：音量换算成增益，三路分组各算各的', () => {
  it('volumeGain 取平方：0 是 0，1 是 1，一半是四分之一', () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(1)).toBe(1);
    expect(volumeGain(0.5)).toBeCloseTo(0.25, 10);
    expect(volumeGain(0.7)).toBeCloseTo(0.49, 10);
  });

  it('默认的音效和环境声两路都是满的，增益是 1，音乐这一路是 0.6 的平方，总音量不受影响', () => {
    expect(groupGain(DEFAULTS, 'effects')).toBe(1);
    expect(groupGain(DEFAULTS, 'ambient')).toBe(1);
    expect(groupGain(DEFAULTS, 'music')).toBeCloseTo(0.36, 10);
    expect(masterGain(DEFAULTS, true, true)).toBeCloseTo(0.49, 10);
  });

  it('音效、环境声、音乐三路各只看自己的音量，互不影响', () => {
    const settings: AudioSettings = { enabled: true, volume: 0.9, effectsVolume: 0.5, ambientVolume: 0.2, musicVolume: 0.8, muteOnBlur: false };
    expect(groupGain(settings, 'effects')).toBeCloseTo(0.25, 10);
    expect(groupGain(settings, 'ambient')).toBeCloseTo(0.04, 10);
    expect(groupGain(settings, 'music')).toBeCloseTo(0.64, 10);
    expect(groupGain({ ...settings, effectsVolume: 0 }, 'effects')).toBe(0);
    expect(groupGain({ ...settings, effectsVolume: 0 }, 'ambient')).toBeCloseTo(0.04, 10);
    expect(groupGain({ ...settings, effectsVolume: 0 }, 'music')).toBeCloseTo(0.64, 10);
    expect(groupGain({ ...settings, ambientVolume: 0 }, 'ambient')).toBe(0);
    expect(groupGain({ ...settings, ambientVolume: 0 }, 'effects')).toBeCloseTo(0.25, 10);
    expect(groupGain({ ...settings, ambientVolume: 0 }, 'music')).toBeCloseTo(0.64, 10);
    expect(groupGain({ ...settings, musicVolume: 0 }, 'music')).toBe(0);
    expect(groupGain({ ...settings, musicVolume: 0 }, 'effects')).toBeCloseTo(0.25, 10);
    expect(groupGain({ ...settings, musicVolume: 0 }, 'ambient')).toBeCloseTo(0.04, 10);
    expect(groupGain({ ...settings, musicVolume: 1 }, 'music')).toBe(1);
  });

  it('分组的增益不含开关、焦点和可见性，这些都在总增益里', () => {
    const off: AudioSettings = { enabled: false, volume: 0.5, effectsVolume: 0.5, ambientVolume: 0.5, musicVolume: 0.5, muteOnBlur: true };
    expect(groupGain(off, 'effects')).toBeCloseTo(0.25, 10);
    expect(groupGain(off, 'ambient')).toBeCloseTo(0.25, 10);
    expect(groupGain(off, 'music')).toBeCloseTo(0.25, 10);
    expect(masterGain(off, true, true)).toBe(0);
  });

  it('一路声音最终的增益是总增益乘分组增益：总音量、分组音量和失去焦点的降低层层相乘', () => {
    const settings: AudioSettings = { enabled: true, volume: 0.5, effectsVolume: 0.5, ambientVolume: 1, musicVolume: 0.6, muteOnBlur: false };
    expect(masterGain(settings, true, true) * groupGain(settings, 'effects')).toBeCloseTo(0.25 * 0.25, 10);
    expect(masterGain(settings, true, true) * groupGain(settings, 'ambient')).toBeCloseTo(0.25, 10);
    expect(masterGain(settings, true, true) * groupGain(settings, 'music')).toBeCloseTo(0.25 * 0.36, 10);
    expect(masterGain(settings, false, true) * groupGain(settings, 'music')).toBeCloseTo(0.25 * BLUR_GAIN * 0.36, 10);
    expect(masterGain(settings, false, true) * groupGain(settings, 'effects')).toBeCloseTo(0.25 * BLUR_GAIN * 0.25, 10);
  });
});
