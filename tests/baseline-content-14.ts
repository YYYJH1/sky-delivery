// 两组历史逐步校验链记录的是内容 14 的局面。保留原版地图版本号和内容号，
// 其余地图数据与派单仍取当前代码，任何实际行为差异都会改变原来的校验链。
// 东站扩展地图本来就是版本 15。
import { vi } from 'vitest';

vi.mock('../src/content/version.ts', () => ({ CONTENT_VERSION: 14 }));
vi.mock(import('../src/content/map_v1.ts'), async importOriginal => {
  const maps = await importOriginal();
  return {
    ...maps,
    MAP_V1: { ...maps.MAP_V1, version: 14 },
    ORIGINAL_MAP: { ...maps.ORIGINAL_MAP, version: 14 },
  };
});
