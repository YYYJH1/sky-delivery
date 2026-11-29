// 全机队改装。价格从第一级起，系数从未改装的零级起。
export const FLEET_UPGRADES_V1 = {
  mechanicPrice: 500,
  starterSpeedFactor: 0.95,
  speed: { prices: [480, 2200, 4800], factors: [1, 1.05, 1.1, 1.15] },
  handling: { prices: [1200, 3600], factors: [1, 0.75, 0.5] },
  battery: { price: 1400, factor: 1.25 },
} as const;
