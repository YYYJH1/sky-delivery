// 坐标和飞行系统用同一单位。沿堤有基础站和回程住户，分站在西、东两个小屋顶上。
export type CoastLayout = 'port' | 'islands';
export type CoastRoof = 'central' | 'split';
export type CoastShop = 'pier' | 'outer';
export type CoastTide = 'close' | 'later';
export type CoastPoint = readonly [x: number, y: number];

export interface CoastPlan {
  layout: CoastLayout;
  roof: CoastRoof;
  shop: CoastShop;
  tide: CoastTide;
}

export const COAST = {
  size: [2400, 1480],
  target: 15, backTarget: 4,
  first: 100, every: 25,
  gaps: { close: 0, later: 50 },
  backStart: 275,
  roofs: { central: [2], split: [1, 5] },
  // 双渡口里有一栋楼在两批里都出现。滨海回程改送堤上的五栋楼，去程楼号照旧。
  backBuildings: [7, 26, 9, 24, 11],
  base: [1200, 220],
  quay: [[410, 260], [1950, 268], [720, 310], [1590, 320], [958, 238]],
} as const;

export const COAST_MAPS = {
  port: {
    roofs: { 1: [520, 865], 2: [1200, 635], 5: [1880, 865] },
    wharves: [[1055, 545], [1345, 545]],
    homes: [[225, 1010], [362, 1150], [490, 1245], [568, 1030], [700, 1140], [811, 980]],
    shops: {
      pier: [[340, 862], [2050, 857], [670, 895], [1700, 889], [460, 983]],
      outer: [[185, 1160], [2220, 1137], [407, 1305], [1920, 1340], [718, 1272]],
    },
  },
  islands: {
    roofs: { 1: [420, 654], 2: [1200, 524], 5: [1980, 654] },
    wharves: [[460, 482], [1940, 482]],
    homes: [[186, 863], [247, 1045], [369, 1238], [524, 1085], [626, 915], [830, 840]],
    shops: {
      pier: [[307, 804], [2090, 790], [567, 773], [1809, 760], [725, 998]],
      outer: [[160, 1120], [2220, 1170], [350, 1350], [1902, 1304], [638, 1180]],
    },
  },
} as const;
