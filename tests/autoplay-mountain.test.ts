// 自动玩家在山城：谷地建站、车库和车、东坡退单多时补的办法、西坡的第二座站、货运无人机的停机位、站位按片区留。
// 前半部分用手摆的局面逐条核对规则，后半部分是整局的冒烟测试。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP, MOUNTAIN_VALLEY_ROADS } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, applyCommand, cargoAvailable, fleetOf, isUnlocked, quoteCommand, refreshShops, regularStationCount, stationBayCap,
} from '../src/core/index.ts';
import type { Command, SimState } from '../src/core/index.ts';
import { POLICIES, newMountainMemory, playGame, shoppingList } from '../tools/autoplay-lib.ts';
import { campaignOf, campaignState, dayRecordStub } from './campaign-helpers.ts';

const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

/** 山城的状态：不产生订单，各项开放打开，钱很多，片区按 stars 开通（null 表示没开通）。 */
function mountainAt(stars: readonly (number | null)[]): SimState {
  const state = campaignState({ seed: 11, city: 'mountain', orderEndStep: 0 });
  const campaign = campaignOf(state);
  campaign.opening.done = true;
  for (const key of Object.keys(campaign.unlocks) as (keyof typeof campaign.unlocks)[]) if (key !== 'ruleSets' && campaign.unlocks[key] < 0) campaign.unlocks[key] = 0;
  stars.forEach((star, k) => {
    campaign.districts[k]!.open = star !== null;
    campaign.districts[k]!.star = star ?? 1;
  });
  // 东坡没开通时它的价签也不出现，免得清单的头一项是开通东坡
  if (stars[EAST] === null) campaign.unlocks.showCampus = -1;
  campaign.money = 1_000_000;
  refreshShops(state);
  return state;
}

function build(state: SimState, roof: number): number {
  const result = applyCommand(state, { type: 'buildStation', roof });
  expect(result.ok, `建站 ${roof}`).toBe(true);
  return result.ok ? result.id : -1;
}

/** 给东坡写一条日结记录：退单率 cancelPct，样本 n 张。 */
function eastLine(state: SimState, cancelPct: number, n = 50): void {
  const campaign = campaignOf(state);
  const record = dayRecordStub(campaign.days.length);
  record.districts = [{
    district: EAST, kind: 'starKept', fromStar: 3, star: 3, n, onTime: Math.round((n * 80) / 100), cancelled: Math.round((n * cancelPct) / 100),
    onTimePct: 80, cancelPct, needOnTimePct: null, needCancelPct: null, newShops: [],
  }];
  campaign.days.push(record);
}

const types = (list: readonly Command[]): string[] => list.map((c) => c.type);

/** 自动玩家这一次决定要买的：清单上第一个买得起，或者只差钱的（它要攒钱买），前面买不了的（片区没显示、没有空位）跳过。 */
function decisionHead(state: SimState, memory = newMountainMemory()): Command | undefined {
  return shoppingList(state, POLICIES.balanced, undefined, false, false, memory).find((c) => {
    const quote = quoteCommand(state, c);
    return quote.ok || quote.reason === 'notEnoughMoney';
  });
}
const roofOf = (district: number, k = 0): number => MOUNTAIN_MAP.roofs.flatMap((r, i) => (r.district === district ? [i] : []))[k]!;

describe('自动玩家在山城：谷地建站是配送车的底座', () => {
  it('谷地没有站时不建车库。谷地有了第一座站之后先建车库，路口取挂着的店和楼最多的那个', () => {
    const state = mountainAt([5, 3, null, null]);
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buildGroundStation');
    build(state, roofOf(VALLEY));
    const list = shoppingList(state, POLICIES.balanced);
    const command = list.find((c) => c.type === 'buildGroundStation');
    expect(command).toBeDefined();
    const nodes = MOUNTAIN_VALLEY_ROADS.nodes;
    const attached = nodes.map((n) => (n.shops?.length ?? 0) + (n.buildings?.length ?? 0));
    const best = attached.indexOf(Math.max(...attached.slice(0, 8)));
    expect((command as Extract<Command, { type: 'buildGroundStation' }>).node).toBe(best);
  });

  it('车库建成后买满两辆车，谷地的准时率不到 90% 才再建第二座车库', () => {
    const state = mountainAt([5, 3, null, null]);
    build(state, roofOf(VALLEY));
    const first = shoppingList(state, POLICIES.balanced).find((c) => c.type === 'buildGroundStation') as Extract<Command, { type: 'buildGroundStation' }>;
    expect(applyCommand(state, first).ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      const next = shoppingList(state, POLICIES.balanced).find((c) => c.type === 'buyVehicle');
      expect(next).toEqual({ type: 'buyVehicle', station: 0 });
      expect(applyCommand(state, next!).ok).toBe(true);
    }
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buyVehicle');
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buildGroundStation');
    // 谷地最近一天准时 95%：不建第二座。准时 70%：建
    const campaign = campaignOf(state);
    const record = dayRecordStub(0);
    record.districts = [{ district: VALLEY, kind: 'starKept', fromStar: 3, star: 3, n: 120, onTime: 114, cancelled: 0, onTimePct: 95, cancelPct: 0, needOnTimePct: null, needCancelPct: null, newShops: [] }];
    campaign.days.push(record);
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buildGroundStation');
    record.districts[0]!.onTimePct = 70;
    const second = shoppingList(state, POLICIES.balanced).find((c) => c.type === 'buildGroundStation') as Extract<Command, { type: 'buildGroundStation' }>;
    expect(second).toBeDefined();
    expect(second.node).not.toBe(first.node);
  });

  it('只扩建一座站和只买飞机的玩法不建谷地的站，也就没有车库和车', () => {
    const state = mountainAt([5, 3, null, null]);
    for (const id of ['singleStation', 'dronesOnly'] as const) {
      const list = types(shoppingList(state, POLICIES[id]));
      for (const type of ['buildGroundStation', 'buyVehicle', 'buildTransferStation', 'buyNearestLanding', 'buyCargoDrone']) expect(list).not.toContain(type);
    }
  });
});

describe('自动玩家在山城：新片区的第一座站先配到 4 架本地飞机', () => {
  it('谷地的第一座站建成后，清单的头一项是给它添飞机（停机位不够时先加停机位），配到 4 架之前不看别的购买', () => {
    const state = mountainAt([5, 3, null, null]);
    const station = build(state, roofOf(VALLEY));
    const heads: string[] = [];
    while (fleetOf(state, station) < 4) {
      const head = decisionHead(state)!;
      heads.push(head.type);
      expect(head).toMatchObject({ station });
      expect(applyCommand(state, head).ok).toBe(true);
    }
    // 新站自带 2 个停机位：先添两架，再加停机位、添飞机各两次
    expect(heads).toEqual(['buyDrone', 'buyDrone', 'buyBay', 'buyDrone', 'buyBay', 'buyDrone']);
    expect(fleetOf(state, station)).toBe(Math.min(4, stationBayCap(state, station)));
    expect(decisionHead(state)).not.toMatchObject({ station });
  });
});

describe('自动玩家在山城：东坡退单多时补的办法', () => {
  /** 四个片区都开通，谷地、东坡各有一座站，没有补过任何办法。 */
  function eastOpen(): { state: SimState; east: number } {
    const state = mountainAt([5, 4, 3, null]);
    build(state, roofOf(VALLEY));
    const east = build(state, roofOf(EAST));
    // 东坡站先配 4 架，免得清单头一项是新站配飞机
    for (const station of [1, east]) while (fleetOf(state, station) < 4) {
      if (fleetOf(state, station) >= state.stations[station]!.bays) expect(applyCommand(state, { type: 'buyBay', station }).ok).toBe(true);
      expect(applyCommand(state, { type: 'buyDrone', station }).ok).toBe(true);
    }
    // 谷地的车库和车也买了，免得挡在前面
    const ground = shoppingList(state, POLICIES.balanced).find((c) => c.type === 'buildGroundStation');
    if (ground !== undefined) applyCommand(state, ground);
    for (let i = 0; i < 2; i++) applyCommand(state, { type: 'buyVehicle', station: 0 });
    return { state, east };
  }

  it('东坡的退单率低于 4% 不补。不低于 4% 才补，先是离东坡站最近的那处充电站', () => {
    const { state } = eastOpen();
    eastLine(state, 2);
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buildTransferStation');
    campaignOf(state).days.pop();
    eastLine(state, 4);
    const list = shoppingList(state, POLICIES.balanced);
    const transfer = list.find((c) => c.type === 'buildTransferStation') as Extract<Command, { type: 'buildTransferStation' }>;
    expect(transfer).toBeDefined();
    const east = state.stations.find((s) => !s.removed && s.x > 1900)!;
    const spots = state.transfer!.rules!.spots;
    const nearest = spots.map((spot, i) => ({ i, d: Math.hypot(spot.x - east.x, spot.y - east.y) })).sort((a, b) => a.d - b.d)[0]!.i;
    expect(transfer.spot).toBe(nearest);
  });

  it('样本不到 10 张时不补，补过一样之后隔两个游戏日才补下一样，补的顺序是充电站、第二座充电站、就近降落、长续航电池', () => {
    const { state } = eastOpen();
    state.equipment.mechanicHired = true;
    eastLine(state, 20, 5);
    expect(types(shoppingList(state, POLICIES.balanced))).not.toContain('buildTransferStation');
    campaignOf(state).days.pop();
    // 货运无人机另有一条按钱买的规则，不受间隔限制，这里先不让它出场，货运无人机的顺序见下一条
    const memory = newMountainMemory(['cargo']);
    const remedies = ['buildTransferStation', 'buyNearestLanding', 'buyCargoDrone', 'upgradeBattery'];
    const order: string[] = [];
    /** 同自动玩家的买法：清单上第一个买得起的买下，补过一样之后记下步，隔够两天才补下一样。 */
    const decide = (): void => {
      for (let i = 0; i < 80; i++) {
        const next = shoppingList(state, POLICIES.balanced, 'early', true, false, memory).find((c) => quoteCommand(state, c).ok);
        if (next === undefined) return;
        expect(applyCommand(state, next).ok).toBe(true);
        if (remedies.includes(next.type)) {
          order.push(next.type);
          memory.lastRemedyStep = state.step;
        }
      }
    };
    eastLine(state, 20, 60);
    decide();
    expect(order).toEqual(['buildTransferStation']);
    decide();
    expect(order).toEqual(['buildTransferStation']); // 隔两个游戏日
    for (let round = 0; round < 6; round++) {
      state.step += 2 * DAY_STEPS;
      eastLine(state, 20, 60);
      decide();
    }
    expect(order).toEqual(['buildTransferStation', 'buildTransferStation', 'buyNearestLanding', 'upgradeBattery']);
  });

  it('钱够了就买货运无人机，不看东坡的退单率，也不受补救办法的间隔限制。货运无人机放进西坡最后建的那座站（东坡开通后西坡建第二座站）', () => {
    const { state } = eastOpen();
    eastLine(state, 0, 60);
    const memory = newMountainMemory();
    memory.lastRemedyStep = state.step;
    const bought: string[] = [];
    for (let i = 0; i < 120; i++) {
      const next = shoppingList(state, POLICIES.balanced, 'early', true, false, memory).find((c) => quoteCommand(state, c).ok);
      if (next === undefined) break;
      expect(applyCommand(state, next).ok).toBe(true);
      if (next.type === 'buyCargoDrone') bought.push(next.type);
    }
    // 货运无人机按钱买：第一架买得成（放它的站留着两个空位）。第二架要先加停机位，那是补救办法的事，按钱买的规则不管
    expect(bought).toEqual(['buyCargoDrone']);
    const cargo = state.drones.filter((d) => !d.removed && d.kind === 'cargo');
    expect(cargo.length).toBe(1);
    const westStations = state.stations.filter((st) => !st.removed && st.x < 800).map((st) => st.id);
    expect(westStations.length).toBe(2);
    expect(cargo[0]!.station).toBe(westStations[1]);
  });

  it('东坡有了站、货运无人机还没买过时，放货运无人机的那座站留着两个停机位不放普通无人机', () => {
    const { state } = eastOpen();
    expect(cargoAvailable(state)).toBe(true);
    const memory = newMountainMemory();
    const host = state.stations.filter((st) => !st.removed && st.x < 800).at(-1)!;
    const growth = (): Command | undefined => shoppingList(state, POLICIES.balanced, undefined, false, false, memory).find((c) => (c.type === 'buyDrone' || c.type === 'buyBay') && c.station === host.id);
    // 放货运无人机的站：普通无人机放到只剩两个空位为止，再往下先加停机位。加了几次之后，总是留着两个空位
    let added = 0;
    for (let i = 0; i < 8 && growth() !== undefined; i++) {
      const command = growth()!;
      if (command.type === 'buyDrone') added += 1;
      expect(applyCommand(state, command).ok).toBe(true);
      expect(host.bays - fleetOf(state, host.id), `第 ${i} 次之后`).toBeGreaterThanOrEqual(i === 0 ? 0 : 2);
    }
    expect(added).toBeGreaterThan(0);
    expect(host.bays - fleetOf(state, host.id)).toBe(2);
  });
});

describe('自动玩家在山城：站位按片区留', () => {
  it('谷地、东坡、山顶景区还没有站时，各留一座站的名额：不在已有的片区里建第二座，只有名额富余的时候才建', () => {
    const state = mountainAt([5, 4, null, null]);
    // 常规站 5 座：西坡 1，谷地 1，剩 3 座。东坡和景区还没有站，留 2 座，所以还能在别处建 1 座
    build(state, roofOf(VALLEY));
    expect(regularStationCount(state)).toBe(2);
    const list = types(shoppingList(state, POLICIES.balanced));
    expect(list.filter((type) => type === 'buildStation').length).toBeLessThanOrEqual(1);
  });
});

describe('自动玩家在山城：整局的冒烟', () => {
  it('均衡玩法打 14 天：谷地建站、车库和车都买到了，结果可复现，使用量有记录', () => {
    const options = { city: 'mountain', days: 14, newCareer: true, expanded: true, maintenance: 'early', dailyRewards: true } as const;
    const a = playGame('balanced', 42, options);
    const b = playGame('balanced', 42, options);
    expect(a.record.hash).toBe(b.record.hash);
    expect(a.record.purchases).toEqual(b.record.purchases);
    const bought = (type: string): number => a.record.purchases.filter((p) => p.type === type).length;
    expect(bought('openDistrict')).toBeGreaterThanOrEqual(1);
    expect(a.record.purchases.some((p) => p.type === 'buildStation' && MOUNTAIN_MAP.roofs[p.target!]!.district === VALLEY)).toBe(true);
    expect(bought('buildGroundStation')).toBeGreaterThanOrEqual(1);
    expect(bought('buyVehicle')).toBeGreaterThanOrEqual(2);
    // 谷地的站在车库之前
    const stationAt = a.record.purchases.findIndex((p) => p.type === 'buildStation');
    expect(stationAt).toBeGreaterThanOrEqual(0);
    expect(stationAt).toBeLessThan(a.record.purchases.findIndex((p) => p.type === 'buildGroundStation'));
    expect(a.record.mountain).toBeDefined();
    expect(a.record.mountain!.vehicleOrders).toBeGreaterThan(100);
    expect(a.record.mountain!.decisions).toBeGreaterThan(1000);
    expect(isUnlocked(a.state, 'priceTags')).toBe(true);
  }, 240_000);

  it('玩 32 天，东坡、山顶景区都开通，东坡有补的办法，货运无人机和充电站有人用', () => {
    const { record } = playGame('balanced', 43, { city: 'mountain', days: 32, newCareer: true, expanded: true, maintenance: 'early', dailyRewards: true });
    expect(record.final.open).toEqual([true, true, true, true]);
    const bought = (type: string): number => record.purchases.filter((p) => p.type === type).length;
    expect(bought('buildTransferStation')).toBeGreaterThanOrEqual(1);
    expect(bought('buyNearestLanding')).toBe(1);
    expect(bought('buyCargoDrone')).toBeGreaterThanOrEqual(1);
    expect(record.mountain!.cargoOrders).toBeGreaterThan(0);
    expect(record.mountain!.transferVisits).toBeGreaterThan(0);
    // 东坡站、景区站、西坡的第二座站都建了
    const districts = record.purchases.filter((p) => p.type === 'buildStation').map((p) => MOUNTAIN_MAP.roofs[p.target!]!.district);
    expect(districts).toContain(EAST);
    expect(districts).toContain(SUMMIT);
    expect(districts.filter((d) => d === WEST).length).toBeGreaterThanOrEqual(1);
  }, 400_000);

  it('原城的自动玩家不受影响：不买车库、车、充电站和货运无人机，记录里没有山城的使用量', () => {
    const { record } = playGame('balanced', 42, { days: 8 });
    expect(record.mountain).toBeUndefined();
    for (const type of ['buildGroundStation', 'buyVehicle', 'buildTransferStation', 'buyCargoDrone', 'buyNearestLanding', 'upgradeBattery']) {
      expect(record.purchases.some((p) => p.type === type), type).toBe(false);
    }
  }, 120_000);
});
