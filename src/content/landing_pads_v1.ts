// 起降点的造价以当前在运营的起降点数量分档，再乘屋顶价格系数。
export const LANDING_PADS_V1 = {
  prices: [1200, 2000, 3200, 5000],
  baysAtBuild: 2,
  bayLimit: 4,
  officeStar: 3,
  forecastSequences: 8,
  forecastDrones: 2,
} as const;
