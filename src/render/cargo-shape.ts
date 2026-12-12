// 货运无人机的形状：旋翼的位置、货箱的大小和分格、纹理的大小。纯数据，不碰画布，画法在 draw/cargo.ts，测试直接读这里。

/** 旋翼的中心和半径：左右拉开，让机身下的长货箱从两排旋翼之间露出来。普通无人机的旋翼中心在 (±10, ±10)，半径 6.4。 */
export const CARGO_ROTOR = { x: 15.5, y: 11, r: 7 } as const;

/** 机身下面的长货箱：半宽，半长，格数。比机身宽也比机身长，机头机尾和两侧都露出来。 */
export const CARGO_POD = { halfWidth: 8.5, halfLength: 16, cells: 3 } as const;

/** 货运无人机的纹理：宽高和原点，包住旋翼、衬边和货箱，原点在正中。 */
export const CARGO_TEXTURE = { w: 54, h: 46, ox: 27, oy: 23 } as const;

/** 货箱每一格的前后边界，从机头起，局部坐标。 */
export function podCells(): readonly (readonly [number, number])[] {
  const length = 2 * CARGO_POD.halfLength;
  const cell = length / CARGO_POD.cells;
  return Array.from({ length: CARGO_POD.cells }, (_, i) => [-CARGO_POD.halfLength + i * cell, -CARGO_POD.halfLength + (i + 1) * cell] as const);
}
