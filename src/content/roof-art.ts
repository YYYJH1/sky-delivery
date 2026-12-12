import type { AnniversaryDecoration } from './anniversaries.ts';
import type { ColorName } from './palette.ts';

// 屋顶和站点卡共用 24 × 12 的点阵。图案从底座往前画，坐标原点在左上角。
type Block = readonly [number, number, number, number, ColorName];
const legs: Block[] = [[3, 8, 2, 3, 'ink'], [19, 8, 2, 3, 'ink'], [1, 11, 6, 1, 'ink'], [17, 11, 6, 1, 'ink']];
const star = (x: number, y: number): Block[] => [
  [x - 1, y - 3, 3, 7, 'amber'], [x - 3, y - 1, 7, 3, 'amber'],
  [x, y - 2, 1, 5, 'note'], [x - 2, y, 5, 1, 'note'], [x, y, 1, 1, 'slip'],
];
const zero = (x: number, color: ColorName): Block[] => [
  [x, 2, 4, 6, color], [x + 1, 3, 2, 4, 'ink'],
];

export const ROOF_ART: Record<AnniversaryDecoration, readonly Block[]> = {
  roofSign: [
    ...legs, [0, 0, 24, 10, 'slip'], [1, 1, 22, 8, 'steel'],
    [3, 2, 4, 1, 'slip'], [3, 4, 4, 1, 'slip'], [3, 7, 4, 1, 'slip'], [6, 2, 1, 6, 'slip'],
    [9, 2, 4, 6, 'slip'], [10, 3, 2, 4, 'steel'],
    [15, 5, 1, 2, 'note'], [16, 4, 2, 4, 'note'], [18, 3, 2, 3, 'note'], [20, 2, 1, 2, 'note'],
  ],
  starLights: [
    ...legs, [3, 1, 2, 10, 'ink'], [19, 1, 2, 10, 'ink'], [2, 2, 20, 2, 'ink'],
    [7, 4, 1, 3, 'ink'], [16, 4, 1, 3, 'ink'], [11, 3, 2, 6, 'ink'],
    ...star(6, 4), ...star(17, 4), ...star(11, 7),
  ],
  centurySign: [
    ...legs, [0, 0, 24, 10, 'amber'], [1, 1, 22, 8, 'ink'],
    [4, 3, 2, 1, 'note'], [5, 2, 2, 6, 'note'], [4, 7, 4, 1, 'note'],
    ...zero(10, 'note'), ...zero(16, 'note'),
    [0, 0, 2, 2, 'slip'], [22, 0, 2, 2, 'slip'], [0, 8, 2, 2, 'slip'], [22, 8, 2, 2, 'slip'],
  ],
};
