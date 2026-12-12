// 货运无人机在画面取数里的表现：停机位按占几个位置排（一行两个，货运无人机占整行），没有货运无人机时排法与每架占一个位置完全相同，
// 货运无人机的货箱格数，低电量线按每架飞机自己的航程算。
import { describe, expect, it } from 'vitest';
import { CARGO_POD, CARGO_ROTOR, CARGO_TEXTURE, podCells } from '../src/render/cargo-shape.ts';
import { DroneState, bayUnits, droneLowBatteryLine, LOW_BATTERY, RANGE, step } from '../src/core/index.ts';
import { SlotTracker, assignSlots, occupiesBay, slotRows } from '../src/render/scene.ts';
import { createRand } from '../src/render/rng.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

describe('停机位排成行', () => {
  it('每行两个，奇数个时最后一行一个，一行不跨段', () => {
    expect(slotRows([4])).toEqual([[0, 1], [2, 3]]);
    expect(slotRows([5])).toEqual([[0, 1], [2, 3], [4]]);
    expect(slotRows([1])).toEqual([[0]]);
    expect(slotRows([0])).toEqual([]);
    expect(slotRows([5, 3])).toEqual([[0, 1], [2, 3], [4], [5, 6], [7]]);
  });
});

/** 每架占一个位置时的排法：保留还能用的位置，新来的取最小的空位。 */
function singleSlotAssign(ids: readonly number[], before: ReadonlyMap<number, number>, bays: number): Map<number, number> {
  const now = new Map<number, number>();
  const used = new Set<number>();
  for (const id of ids) {
    const slot = before.get(id);
    if (slot !== undefined && slot < bays && !used.has(slot)) {
      now.set(id, slot);
      used.add(slot);
    }
  }
  for (const id of ids) {
    if (now.has(id)) continue;
    let slot = 0;
    while (used.has(slot)) slot++;
    now.set(id, slot);
    used.add(slot);
  }
  return now;
}

describe('停机位的分配', () => {
  it('没有货运无人机时，结果与每架占一个位置时的排法完全相同：随机几百种来去的局面', () => {
    const rand = createRand(20261206);
    let before = new Map<number, number>();
    for (let round = 0; round < 400; round++) {
      const bays = 1 + Math.floor(rand() * 9);
      const ids: number[] = [];
      for (let id = 0; id < 12; id++) if (rand() < 0.55) ids.push(id);
      const rows = slotRows([bays]);
      const now = assignSlots(ids.map((id) => ({ id, units: 1 })), before, bays, rows);
      expect([...now]).toEqual([...singleSlotAssign(ids, before, bays)]);
      before = now;
    }
  });

  it('货运无人机占整整一行，普通无人机取别的空位，两者的位置不重叠', () => {
    const now = assignSlots([{ id: 0, units: 1 }, { id: 1, units: 2 }, { id: 2, units: 1 }], new Map(), 6, slotRows([6]));
    expect(now.get(1)).toBe(0);
    expect(now.get(0)).toBe(2);
    expect(now.get(2)).toBe(3);
    const taken = [0, 1, 2, 3];
    expect(taken).toHaveLength(new Set(taken).size);
  });

  it('位置还能用的不动：货运无人机和普通无人机在下一次排的时候仍在原来的位置', () => {
    const occupants = [{ id: 0, units: 1 }, { id: 1, units: 2 }, { id: 2, units: 1 }];
    const first = assignSlots(occupants, new Map(), 6, slotRows([6]));
    const second = assignSlots(occupants, first, 6, slotRows([6]));
    expect([...second]).toEqual([...first]);
    // 一架普通无人机飞走，别的不动，新来的取最小的空位
    const rest = assignSlots(occupants.filter((o) => o.id !== 0), second, 6, slotRows([6]));
    expect(rest.get(1)).toBe(first.get(1));
    expect(rest.get(2)).toBe(first.get(2));
    const back = assignSlots(occupants, rest, 6, slotRows([6]));
    expect(back.get(0)).toBe(first.get(0));
  });

  it('没有整行空着时，从只停着一架普通无人机的一行里挪走它，腾出这一行给货运无人机', () => {
    // 四个停机位，普通无人机在 0 号和 2 号，两行都占着一个，空位在 1 和 3
    const before = new Map([[0, 0], [1, 2]]);
    const now = assignSlots([{ id: 0, units: 1 }, { id: 1, units: 1 }, { id: 2, units: 2 }], before, 4, slotRows([4]));
    expect(now.get(2)).toBe(0);
    expect(now.get(1)).toBe(2);
    expect(now.get(0)).toBe(3);
  });

  it('货运无人机不占奇数个停机位的最后一个单独的位置，也不跨两段屋顶', () => {
    const rows = slotRows([5, 3]);
    // 五个位置的第一段：两整行加一个单独的，货运无人机排在整行里
    const now = assignSlots([{ id: 0, units: 2 }, { id: 1, units: 2 }, { id: 2, units: 2 }], new Map(), 8, rows);
    expect([...now.values()].sort((a, b) => a - b)).toEqual([0, 2, 5]);
    for (const first of now.values()) expect(rows.some((row) => row.length === 2 && row[0] === first)).toBe(true);
    // 整座站的整行都占满了，第四架货运无人机没有位置
    const four = assignSlots([0, 1, 2, 3].map((id) => ({ id, units: 2 })), new Map(), 8, rows);
    expect(four.has(3)).toBe(false);
  });

  it('只剩一个空位时，货运无人机没有位置，不会占一个位置了事', () => {
    const before = new Map([[0, 0], [1, 1], [2, 2]]);
    const now = assignSlots([{ id: 0, units: 1 }, { id: 1, units: 1 }, { id: 2, units: 1 }, { id: 3, units: 2 }], before, 4, slotRows([4]));
    expect(now.has(3)).toBe(false);
    expect(now.get(0)).toBe(0);
  });
});

describe('停机位的跟踪：山城里的货运无人机', () => {
  /** 山城式的经营档：货运无人机开放，加停机位让它放得下，买一架货运无人机。 */
  function withCargo(): ReturnType<typeof quietState> {
    const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6 }));
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyCargoDrone', station: 0 });
    return state;
  }

  it('货运无人机占两个位置：站里三架飞机共占四个停机位，位置互不重叠', () => {
    const state = withCargo();
    const tracker = new SlotTracker();
    const slots = tracker.update(state);
    const cargo = state.drones.find((d) => d.kind === 'cargo');
    expect(cargo).toBeDefined();
    const normals = state.drones.filter((d) => !d.removed && d.kind !== 'cargo' && occupiesBay(d));
    expect(normals).toHaveLength(2);
    const first = slots.get(cargo!.id)!;
    const taken = new Set<number>([first, first + 1]);
    for (const d of normals) {
      const slot = slots.get(d.id)!;
      expect(taken.has(slot)).toBe(false);
      taken.add(slot);
    }
    expect(taken.size).toBe(4);
    expect(Math.max(...taken)).toBeLessThan(4);
  });

  it('货运无人机起飞之后让出两个位置，回来时占回一整行', () => {
    const state = withCargo();
    const tracker = new SlotTracker();
    const first = tracker.update(state);
    const cargo = state.drones.find((d) => d.kind === 'cargo')!;
    const where = first.get(cargo.id)!;
    cargo.state = DroneState.Fly;
    cargo.station = -1;
    const away = tracker.update(state);
    expect(away.has(cargo.id)).toBe(false);
    cargo.state = DroneState.Land;
    cargo.station = 0;
    const back = tracker.update(state);
    expect(back.get(cargo.id)).toBe(where);
  });

  it('按各段给的停机位数排：第一段只有一个位置的行，货运无人机不去', () => {
    const state = withCargo();
    const tracker = new SlotTracker();
    const slots = tracker.update(state, () => [3, 1]);
    const cargo = state.drones.find((d) => d.kind === 'cargo')!;
    expect([0, 1]).toContain(slots.get(cargo.id));
  });
});

describe('停机位的跟踪：跑一整天的山城', () => {
  it('每一步占着停机位的飞机都有位置：位置互不重叠，货运无人机占整整一行，位置不超出停机位个数', () => {
    const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6, orderEndStep: 4000 }));
    campaignOf(state).opening.done = true;
    for (let i = 0; i < 4; i++) must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyCargoDrone', station: 0 });
    must(state, { type: 'buyCargoDrone', station: 0 });
    const tracker = new SlotTracker();
    let cargoSeen = 0;
    let busySteps = 0;
    for (let k = 0; k < 3600; k++) {
      step(state);
      const slots = tracker.update(state);
      for (const station of state.stations) {
        if (station.removed) continue;
        const rows = slotRows([station.bays]);
        const used = new Set<number>();
        const parked = state.drones.filter((d) => !d.removed && d.station === station.id && occupiesBay(d));
        if (parked.length < state.drones.length) busySteps += 1;
        for (const d of parked) {
          const first = slots.get(d.id);
          expect(first, `drone ${d.id} at step ${state.step}`).toBeDefined();
          const taken = d.kind === 'cargo' ? [first!, first! + 1] : [first!];
          if (d.kind === 'cargo') {
            cargoSeen += 1;
            expect(rows.some((row) => row.length === 2 && row[0] === first), `cargo ${d.id} at step ${state.step}`).toBe(true);
          }
          for (const slot of taken) {
            expect(slot, `drone ${d.id} at step ${state.step}`).toBeLessThan(station.bays);
            expect(used.has(slot), `slot ${slot} taken twice at step ${state.step}`).toBe(false);
            used.add(slot);
          }
        }
        expect(used.size).toBe(parked.reduce((sum, d) => sum + bayUnits(d), 0));
      }
    }
    expect(cargoSeen).toBeGreaterThan(100);
    expect(busySteps).toBeGreaterThan(0);
  });
});

describe('低电量线按每架飞机自己的航程算', () => {
  it('没有续航系数的普通无人机：等于 LOW_BATTERY × RANGE', () => {
    const state = withMoney(quietState());
    const d = state.drones[0]!;
    expect(droneLowBatteryLine(state, d)).toBe(LOW_BATTERY * RANGE);
  });

  it('山城的续航系数 0.6 和货运无人机的航程倍数都算进去：普通无人机 0.6 倍，货运无人机 0.96 倍', () => {
    const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6 }));
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    expect(droneLowBatteryLine(state, state.drones[0]!)).toBeCloseTo(LOW_BATTERY * RANGE * 0.6, 9);
    expect(droneLowBatteryLine(state, state.drones[id]!)).toBeCloseTo(LOW_BATTERY * RANGE * 0.96, 9);
  });
});

describe('货运无人机的画法数据', () => {
  it('货箱分三格，每格一样长，从机头排到机尾，铺满整个货箱', () => {
    const cells = podCells();
    expect(cells).toHaveLength(CARGO_POD.cells);
    expect(cells[0]![0]).toBeCloseTo(-CARGO_POD.halfLength, 9);
    expect(cells.at(-1)![1]).toBeCloseTo(CARGO_POD.halfLength, 9);
    const lengths = cells.map(([from, to]) => to - from);
    for (const length of lengths) expect(length).toBeCloseTo(lengths[0]!, 9);
    for (let i = 1; i < cells.length; i++) expect(cells[i]![0]).toBeCloseTo(cells[i - 1]![1], 9);
  });

  it('比普通无人机大一号：旋翼中心比普通无人机的 10 远，纹理包得住旋翼、衬边和货箱', () => {
    expect(CARGO_ROTOR.x).toBeGreaterThan(10);
    expect(CARGO_ROTOR.y).toBeGreaterThan(10);
    const half = { x: CARGO_ROTOR.x + CARGO_ROTOR.r + 1.9, y: Math.max(CARGO_ROTOR.y + CARGO_ROTOR.r, CARGO_POD.halfLength) + 1.9 };
    expect(CARGO_TEXTURE.ox).toBeGreaterThanOrEqual(half.x);
    expect(CARGO_TEXTURE.w - CARGO_TEXTURE.ox).toBeGreaterThanOrEqual(half.x);
    expect(CARGO_TEXTURE.oy).toBeGreaterThanOrEqual(half.y);
    expect(CARGO_TEXTURE.h - CARGO_TEXTURE.oy).toBeGreaterThanOrEqual(half.y);
    // 原点在纹理正中，精灵的锚点取 (0.5, 0.5)
    expect(CARGO_TEXTURE.ox * 2).toBe(CARGO_TEXTURE.w);
    expect(CARGO_TEXTURE.oy * 2).toBe(CARGO_TEXTURE.h);
  });
});
