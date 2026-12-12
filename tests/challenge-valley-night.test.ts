// 谷地夜市：关卡定义、开班布局、订单表、开班前的选择和落实、全部做法的结果和校准要求、车在路上时存档读档。
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, VALLEY_NIGHT_CHALLENGE, challengeDeliveryHotspots, challengeStationRoofs, createValleyNightChallenge,
} from '../src/app/challenge.ts';
import type { ValleyNightChallenge } from '../src/app/challenge.ts';
import { VALLEY_NIGHT_TRAFFIC } from '../src/app/challenge-traffic.ts';
import {
  VALLEY_NIGHT_AIRSPACE, VALLEY_NIGHT_BUDGET, VALLEY_NIGHT_DEFAULT_PLAN, VALLEY_NIGHT_LAYOUT, VALLEY_NIGHT_NODES, VALLEY_NIGHT_TRANSFER_SPOT,
  VALLEY_NIGHT_WEST_STATION, valleyNightGroup,
} from '../src/app/valley-night.ts';
import type { ValleyNightPlan } from '../src/app/valley-night.ts';
import {
  DAY_STEPS, OrderStatus, PROMISE_STEPS, STEP_PHASES, VehicleState, addOrder, cargoPrice, fleetOf, groundForCity, hashState, mapForCity, nodeOfBuilding, nodeOfShop,
  orderNeedsTransfer, touchesRestrictedArea, transferForCity,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { WALL } from './save-helpers.ts';

const START = VALLEY_NIGHT_LAYOUT.startStep;
const { airspace } = VALLEY_NIGHT_CHALLENGE;
const INSIDE = 'valley-night-inside';
const EAST = 'valley-night-east';

/** 创建一场：选好做法，不开班。 */
function prepare(plan: Partial<ValleyNightPlan> = {}): ValleyNightChallenge {
  const challenge = createValleyNightChallenge();
  expect(challenge.valleyNight.setPlan(plan)).toBe(true);
  return challenge;
}

function play(plan: Partial<ValleyNightPlan> = {}): ValleyNightChallenge {
  const challenge = prepare(plan);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

function advanceTo(challenge: ValleyNightChallenge, target: number): void {
  while (challenge.state.step < target) challenge.step();
  expect(challenge.state.step).toBe(target);
}

describe('谷地夜市的关卡定义', () => {
  it('不进调度挑战的顺序，山城的地图，没有预建的站，限飞区和时段取自山城的内容表', () => {
    expect(CHALLENGES.map(({ id }) => id)).not.toContain('valley-night');
    expect(VALLEY_NIGHT_CHALLENGE).toMatchObject({
      id: 'valley-night', version: 1, city: 'mountain', startStep: 2300, previewStep: 2300, stretchTarget: 90, stationRoofs: [], focusDistricts: [0, 1, 2],
    });
    expect(VALLEY_NIGHT_CHALLENGE.airspace).toBe(VALLEY_NIGHT_AIRSPACE);
    expect(VALLEY_NIGHT_AIRSPACE).toEqual(groundForCity('mountain')!.airspace);
    expect(airspace).toEqual({ x0: 1150, y0: 800, x1: 1450, y1: 1040, start: 2500, end: 2800 });
  });

  it('两个目标：夜市内订单至少 70%，东坡夜宵单至少 60%，进阶线 90% 和 80%', () => {
    const [inside, east] = VALLEY_NIGHT_CHALLENGE.goals;
    expect([inside.key, inside.group, inside.district, inside.target, inside.orderSpan]).toEqual([INSIDE, 'inside', 1, 70, { start: 2500, end: 2800 }]);
    expect([east.key, east.group, east.district, east.target, east.stretchTarget]).toEqual([EAST, 'east', 2, 60, 80]);
    expect(VALLEY_NIGHT_CHALLENGE.stretchTarget).toBe(90);
    // 夜市内订单在限飞解除之后再过一个承诺时段判定，夜宵单和整班在最后一单的承诺时间之后判定，整班在这一步结束
    expect(inside.scoreStep).toBe(airspace.end + PROMISE_STEPS);
    expect(east.orderSpan).toEqual({ start: START, end: START + VALLEY_NIGHT_TRAFFIC[VALLEY_NIGHT_TRAFFIC.length - 1]![0] + 1 });
    expect(east.scoreStep).toBe(east.orderSpan.end + PROMISE_STEPS);
    expect(VALLEY_NIGHT_CHALLENGE.endStep).toBe(east.scoreStep);
    expect(inside.scoreStep).toBeLessThan(east.scoreStep);
  });

  it('17:10 开班，夜市限飞 17:50 到 18:50，1× 下一班 120 秒，整班在同一个游戏日里', () => {
    const { startStep, endStep } = VALLEY_NIGHT_CHALLENGE;
    // 1 步 0.1 秒，5 步是游戏里的 1 分钟：天从 9:30 起，第 2300 步是 17:10，第 2500 步是 17:50，第 2800 步是 18:50
    expect((airspace.start - startStep) / 5).toBe(40);
    expect((airspace.end - airspace.start) / 5).toBe(60);
    expect(9 * 60 + 30 + startStep / 5).toBe(17 * 60 + 10);
    expect(airspace.end - airspace.start).toBe(300);
    expect(endStep - startStep).toBe(1201);
    expect((endStep - startStep) / 10).toBeLessThanOrEqual(3 * 60);
    expect(Math.floor(startStep / DAY_STEPS)).toBe(Math.floor((endStep - 1) / DAY_STEPS));
  });

  it('预览：站点屋顶是西坡的开局屋顶，收货楼是夜市里的三栋楼和夜宵单送往的东坡楼', () => {
    expect(challengeStationRoofs(VALLEY_NIGHT_CHALLENGE)).toEqual([0]);
    const hotspots = challengeDeliveryHotspots(VALLEY_NIGHT_CHALLENGE);
    expect(hotspots).toEqual([...hotspots].sort((a, b) => a - b));
    expect(hotspots.filter((building) => building < 24)).toEqual([12, 13, 14]);
    expect(hotspots.filter((building) => building >= 24)).toEqual([...new Set(VALLEY_NIGHT_TRAFFIC.map(([, , building]) => building).filter((building) => building >= 24))].sort((a, b) => a - b));
  });
});

describe('开班布局', () => {
  it('山城开通西坡、谷地和东坡，西坡站 6 个停机位 4 架飞机，预算刚好买一架货运无人机', () => {
    const challenge = createValleyNightChallenge();
    const { state, definition } = challenge;
    const campaign = state.campaign!;
    expect(state.config).toMatchObject({ city: 'mountain', rangeFactor: 0.6, cargo: true, dailyRestriction: airspace });
    expect(state.config.flightRestriction).toBeUndefined();
    expect(campaign.districts.map(({ open, star }) => [open, star])).toEqual([[true, 4], [true, 5], [true, 4], [false, 1]]);
    expect(campaign.stations.map(({ roof }) => roof)).toEqual([0]);
    expect(state.stations.map((station) => [station.removed, station.bays, fleetOf(state, station.id)])).toEqual([[false, 6, 4]]);
    expect([state.step, state.orders.length, campaign.money, campaign.spent]).toEqual([START, 0, definition.budget, 0]);
    expect(definition.budget).toBe(VALLEY_NIGHT_BUDGET);
    expect(VALLEY_NIGHT_BUDGET).toBe(cargoPrice(5, 'mountain'));
    expect(VALLEY_NIGHT_BUDGET).toBe(508);
    expect(campaign.tips).toEqual([]);
  });

  it('无人机这边的策略固定：先到先送，合单卡是顺路合并，普通无人机一次只送一份', () => {
    const { state } = createValleyNightChallenge();
    expect(state.rules).toEqual({ select: 'fifo', zone: 'global', pool: 'any' });
    expect(state.campaign!.ruleSets).toBeNull();
    expect(state.capacity).toBe(1);
    expect(state.ground!.mode).toBe('eta');
  });

  it('开班前还没有车库、车、充电站和货运无人机，路网和规则在状态里', () => {
    const { state } = createValleyNightChallenge();
    expect(state.ground!.stations).toEqual([]);
    expect(state.ground!.vehicles).toEqual([]);
    expect(state.ground!.rules).toBeDefined();
    expect(state.ground!.network.nodes).toHaveLength(12);
    expect(state.transfer!.stations).toEqual([]);
    expect(state.transfer!.rules).toBeDefined();
    expect(state.drones.every((drone) => drone.kind !== 'cargo')).toBe(true);
  });

  it('开局的三个片区都有开张的店：订单表里每家店都营业，每家店和每栋楼都是山城地图里的', () => {
    const { state } = createValleyNightChallenge();
    const map = mapForCity('mountain');
    const stars = VALLEY_NIGHT_LAYOUT.stars;
    for (const [, shop, building] of VALLEY_NIGHT_TRAFFIC) {
      const place = map.shops[shop]!;
      expect(place.opensAtStar, `店 ${shop}`).toBeLessThanOrEqual(stars[place.district]!);
      expect(state.world.buildings[building]).toBeDefined();
    }
  });
});

describe('开班前的选择', () => {
  it('默认选择：南口，按预计送达派单，什么也不买，开班前不花钱', () => {
    const challenge = createValleyNightChallenge();
    expect(VALLEY_NIGHT_DEFAULT_PLAN).toEqual({ station: 'near', mode: 'eta', extraVehicle: false, reach: 'none' });
    expect(challenge.valleyNight.plan()).toEqual(VALLEY_NIGHT_DEFAULT_PLAN);
    expect(challenge.view().valleyNight).toEqual({ plan: VALLEY_NIGHT_DEFAULT_PLAN, prices: { vehicle: 180, transfer: 150, cargo: 508 } });
    expect(challenge.view()).toMatchObject({ phase: 'setup', spent: 0, remainingBudget: 508 });
  });

  it('两个路口是谷地环路的节点：南口挨着夜市里最热的店，北口在环路的另一侧', () => {
    expect(VALLEY_NIGHT_NODES).toEqual({ near: 5, far: 1 });
    const { state } = createValleyNightChallenge();
    const { network } = state.ground!;
    expect(state.ground!.rules!.stationNodes).toEqual(expect.arrayContaining([VALLEY_NIGHT_NODES.near, VALLEY_NIGHT_NODES.far]));
    expect(nodeOfShop(network, 19)).toBe(VALLEY_NIGHT_NODES.near);
    expect(network.nodes[VALLEY_NIGHT_NODES.near]!.y).toBeGreaterThan(network.nodes[VALLEY_NIGHT_NODES.far]!.y);
  });

  it('价格：配送车 180，充电站 150，货运无人机是西坡站的第 5 架飞机的价格', () => {
    const challenge = createValleyNightChallenge();
    const { prices } = challenge.view().valleyNight!;
    expect(prices).toEqual({ vehicle: state0(challenge).ground!.rules!.vehiclePrice, transfer: transferForCity('mountain')!.price, cargo: cargoPrice(5, 'mountain') });
    expect(prices).toEqual({ vehicle: 180, transfer: 150, cargo: 508 });
  });

  it('合计花费超过准备预算时整体不生效：货运无人机不能再加车，充电站加车够', () => {
    const challenge = createValleyNightChallenge();
    expect(challenge.valleyNight.setPlan({ reach: 'cargo', extraVehicle: true })).toBe(false);
    expect(challenge.valleyNight.plan()).toEqual(VALLEY_NIGHT_DEFAULT_PLAN);
    expect(challenge.valleyNight.setPlan({ extraVehicle: true, reach: 'transfer' })).toBe(true);
    expect(challenge.view()).toMatchObject({ spent: 330, remainingBudget: 178 });
    // 已经选了车，再选货运无人机超预算，选择保持原样
    expect(challenge.valleyNight.setPlan({ reach: 'cargo' })).toBe(false);
    expect(challenge.valleyNight.plan()).toEqual({ ...VALLEY_NIGHT_DEFAULT_PLAN, extraVehicle: true, reach: 'transfer' });
    // 货运无人机花光预算
    const cargo = createValleyNightChallenge();
    expect(cargo.valleyNight.setPlan({ reach: 'cargo' })).toBe(true);
    expect(cargo.view()).toMatchObject({ spent: 508, remainingBudget: 0 });
  });

  it('不认识的取值整体不生效，取消购买回到原来的花费', () => {
    const challenge = createValleyNightChallenge();
    for (const bad of [{ station: 'middle' }, { mode: 'eta2' }, { reach: 'tunnel' }, { extraVehicle: 1 }] as const) {
      expect(challenge.valleyNight.setPlan(bad as unknown as Partial<ValleyNightPlan>), JSON.stringify(bad)).toBe(false);
    }
    expect(challenge.valleyNight.plan()).toEqual(VALLEY_NIGHT_DEFAULT_PLAN);
    expect(challenge.valleyNight.setPlan({ reach: 'transfer', extraVehicle: true })).toBe(true);
    expect(challenge.valleyNight.setPlan({ reach: 'none', extraVehicle: false })).toBe(true);
    expect(challenge.view()).toMatchObject({ spent: 0, remainingBudget: 508 });
  });

  it('开班前只有计划，游戏里什么都没买：配送车、充电站和货运无人机都留到开班', () => {
    const challenge = prepare({ station: 'far', extraVehicle: true, reach: 'transfer' });
    const { state } = challenge;
    expect([state.ground!.stations.length, state.ground!.vehicles.length, state.transfer!.stations.length, state.campaign!.spent]).toEqual([0, 0, 0, 0]);
  });

  it('开班之后选择不再生效，也不开放别的命令', () => {
    const challenge = prepare();
    challenge.start();
    expect(challenge.valleyNight.setPlan({ station: 'far' })).toBe(false);
    for (const command of [
      { type: 'buyDrone', station: 0 }, { type: 'buyBay', station: 0 }, { type: 'buildGroundStation', node: 5 }, { type: 'buyVehicle', station: 0 },
      { type: 'buildTransferStation', spot: 0 }, { type: 'buyCargoDrone', station: 0 }, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' },
      { type: 'setRules', rules: { select: 'deadline' } },
    ] as const) {
      expect(challenge.commandAllowed(command), command.type).toBe(false);
      expect(challenge.command(command), command.type).toEqual({ ok: false, reason: 'unknownCommand' });
    }
  });
});

describe('开班时落实选择', () => {
  it('车库和第一辆车是题面给的：建在选的路口，不花钱，车停在站里，载量 2，不能退', () => {
    for (const station of ['near', 'far'] as const) {
      const challenge = prepare({ station });
      challenge.start();
      const { state } = challenge;
      const node = VALLEY_NIGHT_NODES[station];
      expect(state.ground!.stations).toEqual([{ node }]);
      expect(state.ground!.vehicles).toHaveLength(1);
      expect(state.ground!.vehicles[0]).toMatchObject({ home: 0, capacity: 2, state: VehicleState.Idle, at: node, route: [] });
      expect(state.ground!.vehicles[0]!.bought).toBeUndefined();
      expect(state.campaign!.spent).toBe(0);
      expect(state.campaign!.money).toBe(VALLEY_NIGHT_BUDGET);
    }
  });

  it('再买一辆车：放在同一座车库，花 180', () => {
    const challenge = prepare({ extraVehicle: true });
    challenge.start();
    const { state } = challenge;
    expect(state.ground!.vehicles).toHaveLength(2);
    expect(state.ground!.vehicles.map((vehicle) => [vehicle.home, vehicle.at, vehicle.capacity])).toEqual([[0, 5, 2], [0, 5, 2]]);
    expect(state.ground!.vehicles[1]!.bought).toBeDefined();
    expect(state.campaign!.spent).toBe(180);
    expect(challenge.view()).toMatchObject({ spent: 180, remainingBudget: 328 });
  });

  it('充电站建在谷地东北角的候选位置，花 150，借了站里的飞机不变', () => {
    const challenge = prepare({ reach: 'transfer' });
    challenge.start();
    const { state } = challenge;
    const spot = transferForCity('mountain')!.spots[VALLEY_NIGHT_TRANSFER_SPOT]!;
    expect(VALLEY_NIGHT_TRANSFER_SPOT).toBe(0);
    expect(state.transfer!.stations).toHaveLength(1);
    expect(state.transfer!.stations[0]).toMatchObject({ id: 0, x: spot.x, y: spot.y, slots: 2, spot: 0 });
    expect([spot.x, spot.y]).toEqual([1618.5, 560.4]);
    expect(state.campaign!.spent).toBe(150);
    expect(state.drones.filter((drone) => !drone.removed)).toHaveLength(4);
  });

  it('货运无人机停在西坡站里，占两个停机位，花 508', () => {
    const challenge = prepare({ reach: 'cargo' });
    challenge.start();
    const { state } = challenge;
    const cargo = state.drones.filter((drone) => drone.kind === 'cargo');
    expect(cargo).toHaveLength(1);
    expect(cargo[0]).toMatchObject({ home: VALLEY_NIGHT_WEST_STATION, kind: 'cargo' });
    expect(state.stations[0]!.occupied).toBe(6);
    expect(state.campaign!.spent).toBe(508);
    expect(challenge.view()).toMatchObject({ spent: 508, remainingBudget: 0 });
  });

  it('派单方式写进状态，开班之后车库的规则从状态里去掉，界面不再给建站和买车的价签', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    expect(challenge.state.ground!.mode).toBe('eta');
    challenge.start();
    expect(challenge.state.ground!.mode).toBe('reserveDuringRestriction');
    expect(challenge.state.ground!.rules).toBeUndefined();
    expect(challenge.state.campaign!.ruleSets).toBeNull();
  });

  it('开班后的限飞是夜市限飞：天内第 2500 到 2800 步，无人机一架也不进限飞区', () => {
    const challenge = prepare({ extraVehicle: true, reach: 'transfer' });
    challenge.start();
    const { state } = challenge;
    let inside = 0;
    while (challenge.phase() === 'running') {
      challenge.step();
      if (state.step < airspace.start || state.step >= airspace.end) continue;
      for (const drone of state.drones) {
        if (!drone.removed && drone.x >= airspace.x0 && drone.x <= airspace.x1 && drone.y >= airspace.y0 && drone.y <= airspace.y1) inside += 1;
      }
    }
    expect(inside).toBe(0);
  });
});

describe('订单表', () => {
  const { state } = createValleyNightChallenge();
  const groupOfRow = (row: (typeof VALLEY_NIGHT_TRAFFIC)[number]): string => {
    const [tick, merchant, building] = row;
    const order = { merchant, building, tOrder: START + tick, district: state.world.buildings[building]!.district } as Parameters<typeof valleyNightGroup>[1];
    return valleyNightGroup(state, order);
  };

  it('28 张单份订单：夜市内的单 10，夜宵单 8，西坡短单 6，谷地普通单 4，按下单步排好，出餐 3.5 到 10 秒', () => {
    expect(VALLEY_NIGHT_TRAFFIC).toHaveLength(28);
    const groups = VALLEY_NIGHT_TRAFFIC.map(groupOfRow);
    expect(groups.filter((group) => group === 'inside')).toHaveLength(10);
    expect(groups.filter((group) => group === 'east')).toHaveLength(8);
    expect(groups.filter((group) => group === 'other')).toHaveLength(10);
    let previous = 0;
    for (const [tick, , , portions, prep] of VALLEY_NIGHT_TRAFFIC) {
      expect(tick).toBeGreaterThanOrEqual(previous);
      previous = tick;
      expect(portions).toBe(1);
      expect(prep).toBeGreaterThanOrEqual(35);
      expect(prep).toBeLessThanOrEqual(100);
    }
    const districtOfBuilding = (building: number): number => state.world.buildings[building]!.district;
    const other = VALLEY_NIGHT_TRAFFIC.filter((row) => groupOfRow(row) === 'other');
    expect(other.filter(([, , building]) => districtOfBuilding(building) === 0)).toHaveLength(6);
    expect(other.filter(([, , building]) => districtOfBuilding(building) === 1)).toHaveLength(4);
  });

  it('夜市内的单：限飞期间下单，取餐点和送达点都在限飞区里，只有车在限飞期间送得进去', () => {
    const inside = VALLEY_NIGHT_TRAFFIC.filter((row) => groupOfRow(row) === 'inside');
    const lo = airspace.start - START;
    const hi = airspace.end - START;
    for (const [tick, shop, building] of inside) {
      expect(tick).toBeGreaterThanOrEqual(lo);
      expect(tick).toBeLessThan(hi);
      expect(touchesRestrictedArea(state, { merchant: shop, building })).toBe(true);
      const place = state.world.merchants[shop]!;
      const home = state.world.buildings[building]!;
      for (const point of [place, home]) {
        expect(point.x >= airspace.x0 && point.x <= airspace.x1 && point.y >= airspace.y0 && point.y <= airspace.y1).toBe(true);
      }
    }
    // 只有这十张订单碰到限飞区，别的订单的店和楼都在限飞区外
    const touching = VALLEY_NIGHT_TRAFFIC.filter(([, shop, building]) => touchesRestrictedArea(state, { merchant: shop, building }));
    expect(touching).toHaveLength(10);
    // 车到得了：每家店和每栋楼都挂在环路的节点上
    const { network } = state.ground!;
    for (const [, shop, building] of inside) {
      expect(nodeOfShop(network, shop)).toBeGreaterThanOrEqual(0);
      expect(nodeOfBuilding(network, building)).toBeGreaterThanOrEqual(0);
    }
  });

  it('夜宵单：谷地夜市外的店送往东坡的楼，其中 3 张西坡站的无人机满电送完回不了站，要充电站或货运无人机', () => {
    const east = VALLEY_NIGHT_TRAFFIC.filter((row) => groupOfRow(row) === 'east');
    expect(east.every(([, shop]) => state.world.merchants[shop]!.district === 1)).toBe(true);
    const lonely = east.filter(([, merchant, building]) => {
      const shop = state.world.merchants[merchant]!;
      const home = state.world.buildings[building]!;
      return orderNeedsTransfer(state, state.drones[0]!, { merchant, building, dMB: Math.hypot(shop.x - home.x, shop.y - home.y) });
    });
    expect(lonely).toHaveLength(3);
    // 前 6 张在限飞之前下，后 2 张在限飞解除之后下
    expect(east.map(([tick]) => START + tick < airspace.start)).toEqual([true, true, true, true, true, true, false, false]);
  });

  it('西坡短单只有无人机送得到，谷地普通单的店和楼都挂在环路上，车和无人机都送得到', () => {
    const other = VALLEY_NIGHT_TRAFFIC.filter((row) => groupOfRow(row) === 'other');
    const { network } = state.ground!;
    const west = other.filter(([, , building]) => state.world.buildings[building]!.district === 0);
    const valley = other.filter(([, , building]) => state.world.buildings[building]!.district === 1);
    for (const [, shop, building] of west) {
      expect(state.world.merchants[shop]!.district).toBe(0);
      expect(nodeOfShop(network, shop)).toBe(-1);
      expect(nodeOfBuilding(network, building)).toBe(-1);
    }
    for (const [, shop, building] of valley) {
      expect(nodeOfShop(network, shop)).toBeGreaterThanOrEqual(0);
      expect(nodeOfBuilding(network, building)).toBeGreaterThanOrEqual(0);
    }
  });
});

// ---- 校准：20 种做法的结果 ----

type Approach = { readonly name: string; readonly plan: ValleyNightPlan };

const STATIONS = [['near', '南口'], ['far', '北口']] as const;
const MODES = [['eta', '按预计送达'], ['reserveDuringRestriction', '留车']] as const;
const BUYS = [
  ['不买', false, 'none'], ['再买一辆车', true, 'none'], ['充电站', false, 'transfer'], ['车加充电站', true, 'transfer'], ['货运无人机', false, 'cargo'],
] as const;
const APPROACHES: readonly Approach[] = STATIONS.flatMap(([station, stationName]) => MODES.flatMap(([mode, modeName]) =>
  BUYS.map(([buyName, extraVehicle, reach]) => ({ name: `${stationName}，${modeName}，${buyName}`, plan: { station, mode, extraVehicle, reach } }))));

interface Result {
  readonly name: string;
  readonly plan: ValleyNightPlan;
  readonly inside: number;
  readonly east: number;
  readonly passed: boolean;
  readonly stretch: boolean;
  readonly spent: number;
}

function results(): Result[] {
  return APPROACHES.map(({ name, plan }) => {
    const challenge = play(plan);
    const view = challenge.view();
    return {
      name, plan, inside: view.goals[0].result!.onTime, east: view.goals[1].result!.onTime, passed: view.passed === true, stretch: view.stretch === true, spent: view.spent,
    };
  });
}

/** 做法名、夜市内订单准时数（共 10）、夜宵单准时数（共 8）、通关、进阶、花费。 */
const EXPECTED: readonly (readonly [string, number, number, boolean, boolean, number])[] = [
  ['南口，按预计送达，不买', 8, 3, false, false, 0],
  ['南口，按预计送达，再买一辆车', 9, 4, false, false, 180],
  ['南口，按预计送达，充电站', 7, 5, true, false, 150],
  ['南口，按预计送达，车加充电站', 9, 6, true, false, 330],
  ['南口，按预计送达，货运无人机', 8, 7, true, false, 508],
  ['南口，留车，不买', 9, 3, false, false, 0],
  ['南口，留车，再买一辆车', 9, 3, false, false, 180],
  ['南口，留车，充电站', 8, 5, true, false, 150],
  ['南口，留车，车加充电站', 8, 6, true, false, 330],
  ['南口，留车，货运无人机', 9, 7, true, true, 508],
  ['北口，按预计送达，不买', 6, 3, false, false, 0],
  ['北口，按预计送达，再买一辆车', 8, 4, false, false, 180],
  ['北口，按预计送达，充电站', 6, 5, false, false, 150],
  ['北口，按预计送达，车加充电站', 9, 5, true, false, 330],
  ['北口，按预计送达，货运无人机', 6, 8, false, false, 508],
  ['北口，留车，不买', 6, 3, false, false, 0],
  ['北口，留车，再买一辆车', 10, 3, false, false, 180],
  ['北口，留车，充电站', 6, 4, false, false, 150],
  ['北口，留车，车加充电站', 10, 6, true, false, 330],
  ['北口，留车，货运无人机', 6, 6, false, false, 508],
];

describe('20 种做法的结果，订单固定，结果确定', () => {
  const all = results();
  const byName = new Map(all.map((result) => [result.name, result]));

  it('逐种做法的准时数、通关、进阶和花费，核心的速度、价格、起降间隔、合单规则或派单排序一改就会变，要重做校准', () => {
    expect(all.map((result) => [result.name, result.inside, result.east, result.passed, result.stretch, result.spent])).toEqual(EXPECTED);
  });

  it('两个目标各自的订单数不变：夜市内订单 10 张，夜宵单 8 张，通关线 7 和 5，进阶线 9 和 7', () => {
    const view = play().view();
    expect(view.goals.map((goal) => goal.result!.n)).toEqual([10, 8]);
    expect(view.goals.map((goal) => goal.result!.required)).toEqual([7, 5]);
    expect(Math.ceil(10 * 90 / 100)).toBe(9);
    expect(Math.ceil(8 * 80 / 100)).toBe(7);
  });

  it('1. 什么都不买：无论车库建在哪个路口、选哪种派单方式，都通不了关，夜宵单不到通关线', () => {
    const bare = all.filter((result) => result.plan.reach === 'none' && !result.plan.extraVehicle);
    expect(bare).toHaveLength(4);
    for (const result of bare) {
      expect(result.passed, result.name).toBe(false);
      expect(result.east, result.name).toBeLessThan(5);
    }
  });

  it('2. 至少两种准备都能通关，长处不同：车加充电站的夜市内订单更好，货运无人机的夜宵单更好', () => {
    const buys = new Set(all.filter((result) => result.passed).map((result) => `${result.plan.extraVehicle}/${result.plan.reach}`));
    expect(buys).toEqual(new Set(['false/transfer', 'true/transfer', 'false/cargo']));
    const transfer = byName.get('南口，按预计送达，车加充电站')!;
    const cargo = byName.get('南口，按预计送达，货运无人机')!;
    expect(transfer.passed && cargo.passed).toBe(true);
    expect(transfer.inside).toBeGreaterThan(cargo.inside);
    expect(cargo.east).toBeGreaterThan(transfer.east);
  });

  it('3. 至少一种做法进阶：南口、限飞时只接夜市内订单、买货运无人机，别的都进不了阶', () => {
    expect(all.filter((result) => result.stretch).map((result) => result.name)).toEqual(['南口，留车，货运无人机']);
  });

  it('4. 通关而没进阶的做法里，没有一种在两项目标上都不差于其余所有通关做法', () => {
    const plain = all.filter((result) => result.passed && !result.stretch);
    expect(plain).toHaveLength(7);
    const dominating = plain.filter((p) => plain.every((q) => p.inside >= q.inside && p.east >= q.east));
    expect(dominating).toEqual([]);
    // 夜市内订单最多的是北口留车车加充电站（10），夜宵单最多的是南口预计货运无人机（7），互不压过
    expect(Math.max(...plain.map((result) => result.inside))).toBe(10);
    expect(Math.max(...plain.map((result) => result.east))).toBe(7);
  });

  it('5. 充电站和货运无人机两条路各有长处：通关的做法里，充电站一类夜市内订单最好的比货运无人机多，货运无人机一类夜宵单最好的比充电站多', () => {
    const passed = all.filter((result) => result.passed);
    const best = (reach: string, pick: (result: Result) => number) => Math.max(...passed.filter((result) => result.plan.reach === reach).map(pick));
    expect(best('transfer', (result) => result.inside)).toBe(10);
    expect(best('cargo', (result) => result.inside)).toBe(9);
    expect(best('transfer', (result) => result.east)).toBe(6);
    expect(best('cargo', (result) => result.east)).toBe(7);
  });

  it('6. 派单方式有作用：限飞时只接夜市内订单让夜市内订单多准时，按预计送达让夜宵单多准时', () => {
    const pairs = all.filter((result) => result.plan.mode === 'eta').map((eta) => ({
      eta, reserve: byName.get(eta.name.replace('按预计送达', '留车'))!,
    }));
    expect(pairs.some(({ eta, reserve }) => reserve.inside > eta.inside)).toBe(true);
    expect(pairs.some(({ eta, reserve }) => eta.east > reserve.east)).toBe(true);
  });

  it('7. 两个路口各有长处：南口让夜市内订单更好，北口在限飞时只接夜市内订单并买了第二辆车时夜市内订单更多而夜宵单不少', () => {
    const pairs = all.filter((result) => result.plan.station === 'near').map((near) => ({ near, far: byName.get(near.name.replace('南口', '北口'))! }));
    expect(pairs.some(({ near, far }) => near.inside > far.inside)).toBe(true);
    const better = pairs.filter(({ near, far }) => far.inside > near.inside && far.east >= near.east);
    expect(better.map(({ far }) => far.name)).toEqual(['北口，留车，再买一辆车', '北口，留车，车加充电站']);
  });
});

describe('订单的去向', () => {
  it('没有一架无人机电量耗尽，车只接谷地的单，夜宵单不会交给车', () => {
    for (const plan of [{}, { extraVehicle: true, reach: 'transfer' }, { reach: 'cargo' }, { station: 'far', mode: 'reserveDuringRestriction' }] as const) {
      const challenge = play(plan);
      const { state } = challenge;
      expect(state.stats.stranded, JSON.stringify(plan)).toBe(0);
      const viaVehicle = state.orders.filter((order) => order.vehicle !== undefined);
      expect(viaVehicle.length, JSON.stringify(plan)).toBeGreaterThan(0);
      for (const order of viaVehicle) expect(state.world.buildings[order.building]!.district, JSON.stringify(plan)).toBe(1);
    }
  });

  it('限飞期间只有车能送夜市内的单：这一班里夜市内订单在限飞期间送达的都是车送的', () => {
    const challenge = play({ extraVehicle: true, reach: 'transfer' });
    const { state } = challenge;
    const during = state.orders.filter((order) => valleyNightGroup(state, order) === 'inside' && order.tDeliver >= airspace.start && order.tDeliver < airspace.end);
    expect(during.length).toBeGreaterThan(0);
    expect(during.every((order) => order.vehicle !== undefined)).toBe(true);
  });

  it('限飞时只接夜市内订单：限飞期间车一张夜市外的单也不接', () => {
    const challenge = play({ mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'transfer' });
    const { state } = challenge;
    const taken = state.orders.filter((order) => order.vehicle !== undefined && order.tAssign >= airspace.start && order.tAssign < airspace.end
      && !touchesRestrictedArea(state, order));
    expect(taken).toEqual([]);
    // 按预计送达派单时车在限飞期间接了夜市外的谷地普通单
    const eta = play({ extraVehicle: true, reach: 'transfer' }).state;
    const etaTaken = eta.orders.filter((order) => order.vehicle !== undefined && order.tAssign >= airspace.start && order.tAssign < airspace.end
      && !touchesRestrictedArea(eta, order));
    expect(etaTaken.length).toBeGreaterThan(0);
  });
});

describe('车在路上时存档读档', () => {
  function resume(state: SimState): SimState {
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
    const parsed = parseSave(saved.text);
    if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
    return parsed.state;
  }

  /** 从现在这一步走到 until：订单表里下单步还没到的订单照表加入，和关卡会话每一步做的一样。 */
  function finish(state: SimState, until: number): void {
    const phases = STEP_PHASES.filter((phase) => !['daily', 'arrivals', 'tips'].includes(phase.name));
    while (state.step < until) {
      for (const [tick, merchant, building, portion, prepSteps] of VALLEY_NIGHT_TRAFFIC) {
        if (START + tick === state.step) addOrder(state, { merchant, building, portion, prepSteps });
      }
      for (const phase of phases) phase.run(state);
      state.step += 1;
    }
  }

  it('限飞期间车正在送夜市内的单时存档，读回来接着走，结果和不存档一样，订单的承运和结算只算一次', () => {
    const challenge = prepare({ extraVehicle: true, reach: 'transfer' });
    challenge.start();
    // 第 2560 步：夜市内的订单已经派给车，车在路上
    advanceTo(challenge, airspace.start + 60);
    const vehicles = challenge.state.ground!.vehicles;
    expect(vehicles.some((vehicle) => vehicle.state !== VehicleState.Idle)).toBe(true);
    const loaded = resume(challenge.state);
    expect(hashState(loaded)).toBe(hashState(challenge.state));
    // 读回来的状态和原来的状态各自走到整班结束，逐项相同
    const end = VALLEY_NIGHT_CHALLENGE.endStep;
    finish(loaded, end);
    finish(challenge.state, end);
    expect(hashState(loaded)).toBe(hashState(challenge.state));
    expect(loaded.campaign!.income).toEqual(challenge.state.campaign!.income);
    expect(loaded.orders.filter((order) => order.status === OrderStatus.Delivered)).toHaveLength(challenge.state.orders.filter((order) => order.status === OrderStatus.Delivered).length);
  });
});

/** 取会话里的状态，给只读的价格核对用。 */
function state0(challenge: ValleyNightChallenge): SimState {
  return challenge.state;
}
