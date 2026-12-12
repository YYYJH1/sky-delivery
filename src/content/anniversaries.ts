/** 只看本局已结算的天数，装饰沿用站点原有的一个位置。 */
export const ANNIVERSARIES = [
  { day: 30, id: 'roofSign' },
  { day: 60, id: 'starLights' },
  { day: 100, id: 'centurySign' },
] as const;
export type AnniversaryDecoration = typeof ANNIVERSARIES[number]['id'];
