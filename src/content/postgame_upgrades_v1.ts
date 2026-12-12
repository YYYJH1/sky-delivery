import type { RoofSize } from './table_types.ts';

export const TRIPLE_BOX_CAPACITY = 3;
export const TRIPLE_BOX_PRICE = 4_500;

/**
 * 返程接单的价格，取结局之后 2.5 个游戏日的收入。自动玩家打到原城结局后第 2 天起，每个游戏日的收入平均约 ¥6,000。
 * 开着之后每天多约 ¥260，全天准时率约高 3 个百分点。
 */
export const AIR_PICKUP_PRICE = 15_000;

export const EXTENSION_BASE_PRICE = 1_600;
export const EXTENSION_DISTANCE = 500;

/** 容量按扩建屋顶大小算，屋顶的特性额外提供一项效果。 */
export const EXTENSION_TRAITS = {
  small: { priceFactor: 0.75, installedBays: 0, gateReduction: 0 },
  medium: { priceFactor: 1, installedBays: 2, gateReduction: 0 },
  large: { priceFactor: 1, installedBays: 0, gateReduction: 1 },
} as const satisfies Record<RoofSize, { priceFactor: number; installedBays: number; gateReduction: number }>;
