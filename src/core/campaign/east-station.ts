import type { DistrictRateV1 } from '../../content/table_types.ts';

export const EAST_STATION_REVEAL_STAR = 3;
export const EAST_STATION_OPEN_PRICE = 3100;
export const EAST_STATION_STATION_BASE = 2800;

/** 东站平日小单在午间和午后较多。到站批次另计，傍晚来单逐渐收低。 */
export const EAST_STATION_RATE: DistrictRateV1 = {
  id: 'eastStation',
  baseRate: 8,
  curveSeconds: [0, 30, 55, 70, 135, 150, 165, 190, 205, 215, 285, 310, 360],
  curveRate: [0.15, 0.22, 0.55, 0.85, 0.85, 0.65, 0.9, 1, 0.65, 0.25, 0.16, 0.12, 0.06],
  opening: [0.45, 0.7],
};
