// 设置页上声音的几根滑杆：有哪几根，滑杆上的整数和设置里的小数怎么互相换算，拖动之后改设置的哪一项。
// 设置里的音量是 0 到 1 的小数（audio/settings.ts），滑杆上是 0 到 100 的整数。纯函数。
import type { AudioSettings } from '../audio/index.ts';

/** 声音设置里的四个音量。 */
export type VolumeKey = 'volume' | 'effectsVolume' | 'ambientVolume' | 'musicVolume';

export interface VolumeSlider {
  readonly key: VolumeKey;
  /** 拖完之后放一声试听。环境声和音乐一直在放，拖的时候就能听到，不另外试听。 */
  readonly preview: boolean;
}

/** 四根滑杆，从上到下：总音量、音效、环境声、音乐。 */
export const VOLUME_SLIDERS: readonly VolumeSlider[] = [
  { key: 'volume', preview: true },
  { key: 'effectsVolume', preview: true },
  { key: 'ambientVolume', preview: false },
  { key: 'musicVolume', preview: false },
];

/** 设置里的音量换算成滑杆上的整数，0 到 100。 */
export function toPercent(volume: number): number {
  if (!Number.isFinite(volume)) return 0;
  return Math.round(Math.min(1, Math.max(0, volume)) * 100);
}

/** 滑杆上的整数换算成设置里的音量。超出 0 到 100 的截到范围里，不是有限的数字时返回 NaN，设置会当作不合格的值丢掉。 */
export function fromPercent(percent: number): number {
  if (!Number.isFinite(percent)) return Number.NaN;
  return Math.min(100, Math.max(0, Math.round(percent))) / 100;
}

/** 把一根滑杆现在的整数写成对声音设置的修改：只改这一项，别的项不动。 */
export function volumePatch(key: VolumeKey, percent: number): Partial<AudioSettings> {
  const volume = fromPercent(percent);
  switch (key) {
    case 'volume':
      return { volume };
    case 'effectsVolume':
      return { effectsVolume: volume };
    case 'ambientVolume':
      return { ambientVolume: volume };
    case 'musicVolume':
      return { musicVolume: volume };
  }
}
