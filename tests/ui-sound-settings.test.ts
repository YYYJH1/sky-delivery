// 设置页上声音的几根滑杆：有哪几根，整数和小数怎么换算，拖动之后改的是设置的哪一项。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/audio/settings.ts';
import { STR } from '../src/content/strings.zh.ts';
import type { AudioSettings } from '../src/audio/settings.ts';
import { VOLUME_SLIDERS, fromPercent, toPercent, volumePatch } from '../src/ui/sound-settings.ts';

describe('四根滑杆', () => {
  it('从上到下是总音量、音效、环境声、音乐，总音量和音效拖完放一声试听，环境声和音乐一直在放，不用', () => {
    expect(VOLUME_SLIDERS.map((slider) => slider.key)).toEqual(['volume', 'effectsVolume', 'ambientVolume', 'musicVolume']);
    expect(VOLUME_SLIDERS.map((slider) => slider.preview)).toEqual([true, true, false, false]);
  });

  it('每根滑杆对应声音设置里的一个音量', () => {
    for (const { key } of VOLUME_SLIDERS) expect(typeof DEFAULT_SETTINGS[key]).toBe('number');
  });
});

describe('滑杆上的整数和设置里的小数', () => {
  it('设置里的小数换成 0 到 100 的整数：缺省的总音量 0.7 是 70，音效和环境声缺省满，是 100，音乐缺省 0.6，是 60', () => {
    expect(toPercent(DEFAULT_SETTINGS.volume)).toBe(70);
    expect(toPercent(DEFAULT_SETTINGS.effectsVolume)).toBe(100);
    expect(toPercent(DEFAULT_SETTINGS.ambientVolume)).toBe(100);
    expect(toPercent(DEFAULT_SETTINGS.musicVolume)).toBe(60);
    expect(toPercent(0)).toBe(0);
    expect(toPercent(0.12)).toBe(12);
    expect(toPercent(0.29)).toBe(29);
  });

  it('超出范围的截到 0 到 100，不是有限的数字时按 0', () => {
    expect(toPercent(3)).toBe(100);
    expect(toPercent(-1)).toBe(0);
    expect(toPercent(Number.NaN)).toBe(0);
    expect(toPercent(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('滑杆上的整数换成设置里的小数，超出范围的截到范围里', () => {
    expect(fromPercent(70)).toBe(0.7);
    expect(fromPercent(100)).toBe(1);
    expect(fromPercent(0)).toBe(0);
    expect(fromPercent(150)).toBe(1);
    expect(fromPercent(-5)).toBe(0);
    expect(fromPercent(33.4)).toBe(0.33);
  });

  it('不是有限的数字时返回 NaN，设置会当作不合格的值丢掉，保持原来的音量', () => {
    expect(fromPercent(Number.NaN)).toBeNaN();
    expect(fromPercent(Number.POSITIVE_INFINITY)).toBeNaN();
    const base: AudioSettings = { ...DEFAULT_SETTINGS, effectsVolume: 0.4 };
    expect(mergeSettings(base, volumePatch('effectsVolume', Number.NaN))).toEqual(base);
  });

  it('0 到 100 每一个整数来回换算都不变，经过设置的校验也不变', () => {
    for (let percent = 0; percent <= 100; percent++) {
      expect(toPercent(fromPercent(percent)), `${percent}`).toBe(percent);
      for (const { key } of VOLUME_SLIDERS) {
        expect(mergeSettings(DEFAULT_SETTINGS, volumePatch(key, percent))[key], `${key} ${percent}`).toBe(percent / 100);
      }
    }
  });
});

describe('拖动滑杆改设置的哪一项', () => {
  it('只改这一根对应的音量，别的项不出现在修改里', () => {
    expect(volumePatch('volume', 40)).toEqual({ volume: 0.4 });
    expect(volumePatch('effectsVolume', 25)).toEqual({ effectsVolume: 0.25 });
    expect(volumePatch('ambientVolume', 0)).toEqual({ ambientVolume: 0 });
    expect(volumePatch('musicVolume', 60)).toEqual({ musicVolume: 0.6 });
    expect(volumePatch('musicVolume', 100)).toEqual({ musicVolume: 1 });
  });

  it('用在已有的设置上：改一项，别的不动', () => {
    const base: AudioSettings = { enabled: false, volume: 0.3, effectsVolume: 0.6, ambientVolume: 0.9, musicVolume: 0.5, muteOnBlur: true };
    expect(mergeSettings(base, volumePatch('effectsVolume', 10))).toEqual({ ...base, effectsVolume: 0.1 });
    expect(mergeSettings(base, volumePatch('ambientVolume', 100))).toEqual({ ...base, ambientVolume: 1 });
    expect(mergeSettings(base, volumePatch('volume', 55))).toEqual({ ...base, volume: 0.55 });
    expect(mergeSettings(base, volumePatch('musicVolume', 20))).toEqual({ ...base, musicVolume: 0.2 });
  });
});

describe('设置页上的音乐滑杆', () => {
  const panel = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src', 'ui', 'settings-panel.tsx'), 'utf8');

  it('词表里的标签是「音乐」，排在「环境声」的后面', () => {
    expect(STR.shell.settings.music).toBe('音乐');
    const keys = Object.keys(STR.shell.settings);
    expect(keys.indexOf('music')).toBe(keys.indexOf('ambient') + 1);
  });

  it('设置页给每根滑杆配了标签和部件名，音乐的取词表里的标签，滑杆按 VOLUME_SLIDERS 的次序画', () => {
    expect(panel).toContain('musicVolume: TEXT.music');
    expect(panel).toContain("musicVolume: 'settings-music'");
    expect(panel).toContain('VOLUME_SLIDERS.map(');
    for (const { key } of VOLUME_SLIDERS) expect(panel, key).toContain(`${key}: `);
  });
});
