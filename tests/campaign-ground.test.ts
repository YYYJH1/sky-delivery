// 经营模式里的地面站和车：建站、买车、退回、车位和站数上限、派单方式，车和无人机一起比，每天定时的限飞，以及存档。
// 内容表用 tests/campaign-ground-helpers.ts 里的一张小环路，接在原城的经营状态上。
import { afterEach, describe, expect, it } from 'vitest';
import { EAST_STATION_MAP } from '../src/content/map_v1.ts';
import {
  DAY_STEPS, OrderStatus, VehicleState, attachCampaignGround, createState, groundForCity, groundRulesOf, groundStationAt, groundStationCount,
  hashState, isForwarded, liveGroundStations, orderReason, quoteCommand, step, vehiclesOf,
} from '../src/core/index.ts';
import type { CityGroundV1, Command, SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';
import { GROUND_TABLE, WINDOW, at, groundCampaign, orderOn, runTo } from './campaign-ground-helpers.ts';
import { WALL } from './save-helpers.ts';

const BUY_STATION: Command = { type: 'buildGroundStation', node: 0 };

/** 建一座地面站（0 号节点）并买一辆车。 */
function withVehicle(options: Parameters<typeof groundCampaign>[0] = {}): SimState {
  const state = groundCampaign(options);
  must(state, BUY_STATION);
  must(state, { type: 'buyVehicle', station: 0 });
  return state;
}

function resume(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
  return parsed.state;
}

describe('地面配送的内容表接在经营状态上', () => {
  it('接上之后：路网、规则和夜市限飞区进状态，没有地面站，没有车，派单方式按预计送达', () => {
    const state = groundCampaign();
    const ground = state.ground!;
    expect(ground.stations).toEqual([]);
    expect(ground.vehicles).toEqual([]);
    expect(ground.mode).toBe('eta');
    expect(ground.rules).toEqual(GROUND_TABLE.rules);
    expect(groundRulesOf(state)).toBe(ground.rules);
    expect(ground.network.nodes.length).toBe(4);
    expect(state.config.dailyRestriction).toEqual(GROUND_TABLE.airspace);
    expect(state.config.flightRestriction).toBeUndefined();
  });

  it('状态里是内容表的副本，改状态不改内容表', () => {
    const state = groundCampaign();
    expect(state.ground!.rules).not.toBe(GROUND_TABLE.rules);
    expect(state.ground!.rules!.stationNodes).not.toBe(GROUND_TABLE.rules.stationNodes);
    expect(state.config.dailyRestriction).not.toBe(GROUND_TABLE.airspace);
    (state.ground!.rules!.stationNodes as number[]).splice(0);
    expect(GROUND_TABLE.rules.stationNodes).toEqual([0, 3]);
  });

  it('没有地面配送内容表的城市：原城和水乡的经营状态没有 ground，也没有定时限飞', () => {
    for (const city of ['original', 'waterTown'] as const) {
      expect(groundForCity(city)).toBeUndefined();
      const state = createState({ mode: 'campaign', city });
      expect(state.ground).toBeUndefined();
      expect(state.config.dailyRestriction).toBeUndefined();
      expect(groundRulesOf(state)).toBeUndefined();
    }
  });

  it('内容表不对时接不上：规则里的路口不在路网上，价格不是整数，限飞区本身不合法，状态已经有限飞，不是经营模式', () => {
    const bad = (patch: Partial<CityGroundV1['rules']>): CityGroundV1 => ({ ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, ...patch } });
    for (const table of [bad({ stationNodes: [0, 9] }), bad({ stationNodes: [0, 0] }), bad({ stationPrice: 1.5 }), bad({ vehicleSlots: 0 }), bad({ maxStations: 0 }),
      bad({ vehicleCapacity: 0 }), bad({ district: -1 })]) {
      expect(() => attachCampaignGround(quietState(), table)).toThrow(RangeError);
    }
    expect(() => attachCampaignGround(quietState(), { ...GROUND_TABLE, airspace: { ...GROUND_TABLE.airspace!, end: DAY_STEPS + 1 } })).toThrow(RangeError);
    const restricted = quietState({ flightRestriction: { x0: 0, y0: 0, x1: 10, y1: 10, start: 5, end: 50 } });
    expect(() => attachCampaignGround(restricted, GROUND_TABLE)).toThrow('already has a flight restriction');
    expect(() => attachCampaignGround(createState({ drones: 1 }), GROUND_TABLE)).toThrow('only for the campaign mode');
    const once = quietState();
    attachCampaignGround(once, GROUND_TABLE);
    expect(() => attachCampaignGround(once, GROUND_TABLE)).toThrow('already has a flight restriction');
    const twice = quietState();
    const { airspace: _airspace, ...withoutWindow } = GROUND_TABLE;
    attachCampaignGround(twice, withoutWindow);
    expect(() => attachCampaignGround(twice, withoutWindow)).toThrow('already has ground delivery');
  });

  it('没有限飞区的内容表只接路网和规则，不加定时限飞', () => {
    const { airspace: _airspace, ...rest } = GROUND_TABLE;
    const state = quietState();
    attachCampaignGround(state, rest);
    expect(state.ground!.rules).toEqual(GROUND_TABLE.rules);
    expect(state.config.dailyRestriction).toBeUndefined();
  });
});

describe('城市的地图表带着 ground 时，开局的经营状态自带它', () => {
  const original = EAST_STATION_MAP.ground;
  afterEach(() => {
    if (original === undefined) delete EAST_STATION_MAP.ground;
    else EAST_STATION_MAP.ground = original;
  });

  it('createState 按城市的 ground 接路网和规则，限飞区写进配置；没有 ground 的地图什么也不接', () => {
    expect(createState({ mode: 'campaign' }).ground).toBeUndefined();
    EAST_STATION_MAP.ground = GROUND_TABLE;
    expect(groundForCity('original')).toBe(GROUND_TABLE);
    const state = createState({ mode: 'campaign', orderEndStep: 0 });
    expect(state.ground!.rules).toEqual(GROUND_TABLE.rules);
    expect(state.ground!.stations).toEqual([]);
    expect(state.ground!.vehicles).toEqual([]);
    expect(state.config.dailyRestriction).toEqual(GROUND_TABLE.airspace);
  });
});

describe('经营命令：建地面站', () => {
  it('在可建的路口建站：按价格扣钱，记下哪天建的，编号从 0 起，路口上能查到它', () => {
    const state = groundCampaign({ money: 1000 });
    expect(quoteCommand(state, BUY_STATION)).toEqual({ ok: true, reason: null, kind: 'buy', price: 200 });
    expect(must(state, { type: 'buildGroundStation', node: 3 })).toBe(0);
    expect(state.ground!.stations).toEqual([{ node: 3, built: { day: 0, paid: 200 } }]);
    expect(campaignOf(state).money).toBe(800);
    expect(campaignOf(state).spent).toBe(200);
    expect(groundStationAt(state.ground!, 3)).toBe(0);
    expect(groundStationAt(state.ground!, 0)).toBe(-1);
    expect(must(state, BUY_STATION)).toBe(1);
    expect(liveGroundStations(state.ground!)).toEqual([0, 1]);
    expect(groundStationCount(state.ground!)).toBe(2);
  });

  it('失败的命令不改状态：没有地面配送的城市，不在名单里的路口，价签没开放，片区没开通，路口已有站，站数到上限，钱不够', () => {
    expectRejected(quietState(), BUY_STATION, 'unknownTarget');
    const state = groundCampaign({ money: 1000 });
    for (const node of [1, 2, 9, -1, 1.5]) expectRejected(state, { type: 'buildGroundStation', node }, 'unknownTarget');
    expectRejected(groundCampaign({ unlocked: false, money: 1000 }), BUY_STATION, 'priceTagsLocked');
    const closed = groundCampaign({ table: { ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, district: 1 } }, money: 1000 });
    expectRejected(closed, BUY_STATION, 'districtClosed');
    expectRejected(groundCampaign({ money: 199 }), BUY_STATION, 'notEnoughMoney');
    must(state, BUY_STATION);
    expectRejected(state, BUY_STATION, 'groundNodeTaken');
    const one = groundCampaign({ table: { ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, maxStations: 1 } } });
    must(one, BUY_STATION);
    expectRejected(one, { type: 'buildGroundStation', node: 3 }, 'groundStationLimit');
  });

  it('钱刚好够就能建，价格取内容表的数', () => {
    const state = groundCampaign({ money: 200, table: { ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, stationPrice: 200 } } });
    must(state, BUY_STATION);
    expect(campaignOf(state).money).toBe(0);
    const dear = groundCampaign({ money: 1000, table: { ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, stationPrice: 640 } } });
    expect(quoteCommand(dear, BUY_STATION).price).toBe(640);
    must(dear, BUY_STATION);
    expect(campaignOf(dear).money).toBe(360);
  });
});

describe('经营命令：买车', () => {
  it('按价格扣钱，车停在站所在的路口，空着，载量取内容表，记下哪天买的', () => {
    const state = groundCampaign({ money: 1000 });
    must(state, { type: 'buildGroundStation', node: 3 });
    const id = must(state, { type: 'buyVehicle', station: 0 });
    expect(id).toBe(0);
    expect(state.ground!.vehicles).toEqual([{
      id: 0, home: 0, capacity: 2, state: VehicleState.Idle, at: 3, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0, bought: { day: 0, paid: 120 },
    }]);
    expect(campaignOf(state).money).toBe(1000 - 200 - 120);
    expect(campaignOf(state).spent).toBe(320);
    expect(vehiclesOf(state.ground!, 0)).toBe(1);
  });

  it('车位：一座站放满之后再买被拒，另一座站照买，退掉一辆之后又能买', () => {
    const state = groundCampaign();
    must(state, BUY_STATION);
    must(state, { type: 'buildGroundStation', node: 3 });
    must(state, { type: 'buyVehicle', station: 0 });
    must(state, { type: 'buyVehicle', station: 0 });
    expectRejected(state, { type: 'buyVehicle', station: 0 }, 'vehicleSlotsFull');
    expect(must(state, { type: 'buyVehicle', station: 1 })).toBe(2);
    expect(state.ground!.vehicles.map((v) => v.home)).toEqual([0, 0, 1]);
    must(state, { type: 'refundVehicle', vehicle: 1 });
    expect(vehiclesOf(state.ground!, 0)).toBe(1);
    expect(must(state, { type: 'buyVehicle', station: 0 })).toBe(3);
  });

  it('失败的命令不改状态：没有地面配送的城市，没有这座站，站已退回，价签没开放，钱不够', () => {
    expectRejected(quietState(), { type: 'buyVehicle', station: 0 }, 'unknownTarget');
    const state = groundCampaign({ money: 1000 });
    expectRejected(state, { type: 'buyVehicle', station: 0 }, 'unknownTarget');
    must(state, BUY_STATION);
    for (const station of [1, -1, 0.5]) expectRejected(state, { type: 'buyVehicle', station }, 'unknownTarget');
    must(state, { type: 'refundGroundStation', station: 0 });
    expectRejected(state, { type: 'buyVehicle', station: 0 }, 'unknownTarget');
    const locked = groundCampaign({ unlocked: false, money: 1000 });
    expect(quoteCommand(locked, BUY_STATION).reason).toBe('priceTagsLocked');
    const poor = groundCampaign({ money: 250 });
    must(poor, BUY_STATION);
    expectRejected(poor, { type: 'buyVehicle', station: 0 }, 'notEnoughMoney');
  });
});

describe('经营命令：退回地面站和车', () => {
  it('当天买的车原价退回：钱回来，车记为已退回，编号不回收，再退被拒', () => {
    const state = withVehicle({ money: 1000 });
    const before = campaignOf(state).money;
    expect(quoteCommand(state, { type: 'refundVehicle', vehicle: 0 })).toEqual({ ok: true, reason: null, kind: 'refund', price: 120 });
    expect(must(state, { type: 'refundVehicle', vehicle: 0 })).toBe(0);
    expect(campaignOf(state).money).toBe(before + 120);
    expect(campaignOf(state).refunded).toBe(120);
    expect(state.ground!.vehicles[0]!.removed).toBe(true);
    expect(vehiclesOf(state.ground!, 0)).toBe(0);
    expectRejected(state, { type: 'refundVehicle', vehicle: 0 }, 'alreadyRefunded');
    expect(must(state, { type: 'buyVehicle', station: 0 })).toBe(1);
    expectRejected(state, { type: 'refundVehicle', vehicle: 9 }, 'unknownTarget');
  });

  it('不是当天买的不能退：第二天车和站都退不了', () => {
    const state = withVehicle();
    runTo(state, DAY_STEPS + 5);
    expectRejected(state, { type: 'refundVehicle', vehicle: 0 }, 'notBoughtToday');
    expectRejected(state, { type: 'refundGroundStation', station: 0 }, 'notBoughtToday');
    // 第二天买的当天能退
    must(state, { type: 'buyVehicle', station: 0 });
    expect(quoteCommand(state, { type: 'refundVehicle', vehicle: 1 }).ok).toBe(true);
  });

  it('没有记录哪天买的（短关里的车）不能退', () => {
    const state = groundCampaign();
    state.ground!.stations.push({ node: 0 });
    state.ground!.vehicles.push({
      id: 0, home: 0, capacity: 2, state: VehicleState.Idle, at: 0, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0,
    });
    expectRejected(state, { type: 'refundVehicle', vehicle: 0 }, 'notBoughtToday');
    expectRejected(state, { type: 'refundGroundStation', station: 0 }, 'notBoughtToday');
  });

  it('车正在送单或在回站的路上不能退，回到站里空着之后可以退', () => {
    const state = withVehicle({ drone: 'far' });
    const order = orderOn(state, { building: 0 });
    runTo(state, 20);
    expect(order.vehicle).toBe(0);
    expectRejected(state, { type: 'refundVehicle', vehicle: 0 }, 'vehicleBusy');
    while (order.status !== OrderStatus.Delivered) step(state);
    expect(state.ground!.vehicles[0]!.state).toBe(VehicleState.Return);
    expectRejected(state, { type: 'refundVehicle', vehicle: 0 }, 'vehicleBusy');
    while (state.ground!.vehicles[0]!.state !== VehicleState.Idle) step(state);
    must(state, { type: 'refundVehicle', vehicle: 0 });
  });

  it('当天建的站原价退回，站里还有车不能退，车退掉之后能退，退掉的路口可以再建', () => {
    const state = withVehicle({ money: 1000 });
    expectRejected(state, { type: 'refundGroundStation', station: 0 }, 'groundStationHasVehicles');
    must(state, { type: 'refundVehicle', vehicle: 0 });
    const before = campaignOf(state).money;
    expect(quoteCommand(state, { type: 'refundGroundStation', station: 0 })).toEqual({ ok: true, reason: null, kind: 'refund', price: 200 });
    must(state, { type: 'refundGroundStation', station: 0 });
    expect(campaignOf(state).money).toBe(before + 200);
    expect(state.ground!.stations[0]).toEqual({ node: 0, built: { day: 0, paid: 200 }, removed: true });
    expect(groundStationAt(state.ground!, 0)).toBe(-1);
    expect(groundStationCount(state.ground!)).toBe(0);
    expectRejected(state, { type: 'refundGroundStation', station: 0 }, 'alreadyRefunded');
    expect(must(state, BUY_STATION)).toBe(1);
    expect(liveGroundStations(state.ground!)).toEqual([1]);
    expect(campaignOf(state).spent - campaignOf(state).refunded).toBe(1000 - campaignOf(state).money);
  });

  it('站数上限只数没有退回的站：退掉一座之后能在别的路口再建', () => {
    const state = groundCampaign({ table: { ...GROUND_TABLE, rules: { ...GROUND_TABLE.rules, maxStations: 1 } } });
    must(state, BUY_STATION);
    expectRejected(state, { type: 'buildGroundStation', node: 3 }, 'groundStationLimit');
    must(state, { type: 'refundGroundStation', station: 0 });
    expect(must(state, { type: 'buildGroundStation', node: 3 })).toBe(1);
  });

  it('没有地面配送的城市和短关里的地面站，这几个命令都不起作用', () => {
    for (const command of [
      { type: 'refundVehicle', vehicle: 0 }, { type: 'refundGroundStation', station: 0 }, { type: 'setGroundDispatchMode', mode: 'eta' },
    ] as const) expectRejected(quietState(), command, 'unknownTarget');
    // 没有规则的地面配送（短关）：玩家不能改
    const state = quietState();
    state.ground = { network: groundCampaign().ground!.network, mode: 'eta', stations: [{ node: 0, built: { day: 0, paid: 5 } }], vehicles: [] };
    for (const command of [BUY_STATION, { type: 'buyVehicle', station: 0 }, { type: 'refundGroundStation', station: 0 }, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' }] as const) {
      expect(quoteCommand(state, command).ok, command.type).toBe(false);
    }
  });
});

describe('经营命令：派单方式', () => {
  it('免费，随时可换，只改 ground.mode；取值不认识时失败，状态不变', () => {
    const state = groundCampaign({ money: 5 });
    expect(quoteCommand(state, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' })).toEqual({ ok: true, reason: null, kind: 'free', price: 0 });
    must(state, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' });
    expect(state.ground!.mode).toBe('reserveDuringRestriction');
    expect(campaignOf(state).money).toBe(5);
    expectRejected(state, { type: 'setGroundDispatchMode', mode: 'nearest' as never }, 'unknownTarget');
    must(state, { type: 'setGroundDispatchMode', mode: 'eta' });
    expect(state.ground!.mode).toBe('eta');
  });

  it('地面配送的五个命令都做给小结的对照副本', () => {
    for (const command of [
      BUY_STATION, { type: 'buyVehicle', station: 0 }, { type: 'refundVehicle', vehicle: 0 }, { type: 'refundGroundStation', station: 0 },
      { type: 'setGroundDispatchMode', mode: 'eta' },
    ] as const) expect(isForwarded(command), command.type).toBe(true);
  });
});

describe('车和无人机一起比：按预计送达派单，和限飞时车留给限飞区里的订单', () => {
  type Kind = 'inside' | 'outside';

  /** 一天里第 tick 步下一张订单：inside 送进限飞区的楼（店 0 送楼 0），outside 在区外（店 1 送楼 1）。 */
  function place(state: SimState, day: number, tick: number, kind: Kind): ReturnType<typeof orderOn> {
    runTo(state, at(day, tick));
    return kind === 'inside' ? orderOn(state, { merchant: 0, building: 0 }) : orderOn(state, { merchant: 1, building: 1 });
  }

  /** 把派给了谁写成一个词：vehicle、drone，还没派是 nobody。 */
  const who = (order: { vehicle?: number; drone: number }): string => (order.vehicle !== undefined ? 'vehicle' : order.drone >= 0 ? 'drone' : 'nobody');

  /** 开着某种派单方式、无人机停得很远的状态里，第 day 天第 tick 步下的一张订单交给了谁。 */
  function assigned(mode: 'eta' | 'reserveDuringRestriction', day: number, tick: number, kind: Kind): string {
    const state = withVehicle({ drone: 'far' });
    must(state, { type: 'setGroundDispatchMode', mode });
    const order = place(state, day, tick, kind);
    runTo(state, at(day, tick + 30));
    return who(order);
  }

  it.each([0, 1, 2])('按预计送达派单：第 %i 天时段里，车比远处的无人机早到，区里和区外的订单都给车', (day) => {
    expect(assigned('eta', day, WINDOW.start + 10, 'inside')).toBe('vehicle');
    expect(assigned('eta', day, WINDOW.start + 10, 'outside')).toBe('vehicle');
  });

  it.each([0, 1, 2])('限飞时车留给限飞区里的订单：第 %i 天时段里，区里的订单给车，区外的订单给无人机', (day) => {
    expect(assigned('reserveDuringRestriction', day, WINDOW.start + 10, 'inside')).toBe('vehicle');
    expect(assigned('reserveDuringRestriction', day, WINDOW.start + 10, 'outside')).toBe('drone');
  });

  it.each([0, 1, 2])('限飞时车留给限飞区里的订单：第 %i 天时段之前和之后与按预计送达相同，区外的订单也给车', (day) => {
    for (const tick of [WINDOW.start - 200, WINDOW.end + 200]) {
      expect(assigned('reserveDuringRestriction', day, tick, 'outside'), `day ${day} tick ${tick}`).toBe('vehicle');
      expect(assigned('eta', day, tick, 'outside'), `day ${day} tick ${tick}`).toBe('vehicle');
    }
  });

  it('时段里车已经忙着送限飞区里的订单：区外的订单照样给无人机', () => {
    const state = withVehicle({ drone: 'far' });
    const inside = place(state, 0, WINDOW.start + 10, 'inside');
    const outside = place(state, 0, WINDOW.start + 10, 'outside');
    runTo(state, at(0, WINDOW.start + 40));
    expect(who(inside)).toBe('vehicle');
    expect(who(outside)).toBe('drone');
  });

  it('两种方式在时段里的差别每天都在：车留给限飞区里的订单时，区外的订单交给远处的无人机，更晚送到', () => {
    const times = (mode: 'eta' | 'reserveDuringRestriction'): number[] => {
      const state = withVehicle({ drone: 'far' });
      must(state, { type: 'setGroundDispatchMode', mode });
      const out: number[] = [];
      for (const day of [0, 1]) {
        const outside = place(state, day, WINDOW.start + 10, 'outside');
        runTo(state, at(day, 2900));
        expect(outside.status).toBe(OrderStatus.Delivered);
        out.push(outside.tDeliver - outside.tOrder);
      }
      return out;
    };
    const eta = times('eta');
    const reserve = times('reserveDuringRestriction');
    expect(eta[0]).toBe(eta[1]);
    expect(reserve[0]).toBe(reserve[1]);
    expect(reserve[0]).toBeGreaterThan(eta[0]!);
  });

  it('限飞区里的订单只有车送得进去：没有车时每天都在等解禁，有车时马上派', () => {
    const noCar = groundCampaign({ drone: 'near' });
    const withCar = withVehicle({ drone: 'near' });
    for (const day of [0, 1]) {
      const a = place(noCar, day, WINDOW.start + 10, 'inside');
      const b = place(withCar, day, WINDOW.start + 10, 'inside');
      runTo(noCar, at(day, WINDOW.start + 60));
      runTo(withCar, at(day, WINDOW.start + 60));
      expect(a.status, `day ${day}`).toBe(OrderStatus.Pending);
      expect(orderReason(noCar, a.id), `day ${day}`).toBe('waitingForLift');
      expect(b.status, `day ${day}`).not.toBe(OrderStatus.Pending);
      expect(orderReason(withCar, b.id), `day ${day}`).toBe('ground');
    }
  });

  it('已退回的车不接单：订单交给无人机', () => {
    const state = withVehicle({ drone: 'near' });
    must(state, { type: 'refundVehicle', vehicle: 0 });
    const order = orderOn(state, { merchant: 1, building: 1 });
    runTo(state, 40);
    expect(who(order)).toBe('drone');
    expect(state.ground!.vehicles[0]!.state).toBe(VehicleState.Idle);
  });

  it('车送的订单进账、送达数和日收入只算一次，退单时车的路线干净', () => {
    const state = withVehicle({ drone: 'far' });
    const order = orderOn(state, { building: 0 });
    const money = campaignOf(state).money;
    while (order.status !== OrderStatus.Delivered) step(state);
    expect(order.vehicle).toBe(0);
    expect(campaignOf(state).delivered).toBe(1);
    expect(campaignOf(state).money).toBeCloseTo(money + order.rev, 9);
    expect(order.rev).toBeGreaterThan(0);
    runTo(state, state.step + 400);
    expect(campaignOf(state).delivered).toBe(1);
    expect(campaignOf(state).income[0]).toBeCloseTo(order.rev, 9);
  });
});

describe('存档：车在路上时读档，回到原来的路段和位置', () => {
  /** 两张订单合着送的车。 */
  function busy(): SimState {
    const state = withVehicle({ drone: 'far' });
    orderOn(state, { merchant: 0, building: 0 });
    orderOn(state, { merchant: 1, building: 1 });
    return state;
  }

  it.each([2, 31, 60, 72, 100, 137, 208, 260, 300])('第 %i 步存档读档：车、站、规则和限飞原样回来，之后逐步一致，订单只结算一次', (moment) => {
    const original = busy();
    const reference = busy();
    runTo(original, moment);
    runTo(reference, moment);
    const restored = resume(original);
    expect(restored).toEqual(original);
    expect(hashState(restored)).toBe(hashState(original));
    expect(restored.ground!.rules).toEqual(GROUND_TABLE.rules);
    expect(restored.ground!.stations[0]!.built).toEqual({ day: 0, paid: 200 });
    expect(restored.ground!.vehicles[0]!.bought).toEqual({ day: 0, paid: 120 });
    expect(restored.config.dailyRestriction).toEqual(GROUND_TABLE.airspace);
    for (let i = 0; i < 500; i++) {
      step(original);
      step(restored);
      step(reference);
      expect(hashState(restored), `step ${original.step}`).toBe(hashState(original));
    }
    expect(restored).toEqual(original);
    expect(hashState(original)).toBe(hashState(reference));
    for (const state of [original, restored]) {
      expect(state.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
      expect(campaignOf(state).delivered).toBe(2);
    }
    expect(campaignOf(restored).money).toBe(campaignOf(original).money);
  });

  it('第二天的时段里存档读档：车送限飞区里的订单，读回来继续送', () => {
    const make = (): SimState => {
      const state = withVehicle({ drone: 'far' });
      runTo(state, at(1, WINDOW.start + 10));
      orderOn(state, { merchant: 0, building: 0 });
      return state;
    };
    const original = make();
    runTo(original, at(1, WINDOW.start + 70));
    const restored = resume(original);
    expect(restored.ground!.vehicles[0]!.state).not.toBe(VehicleState.Idle);
    for (let i = 0; i < 300; i++) {
      step(original);
      step(restored);
    }
    expect(restored).toEqual(original);
    expect(original.orders[0]!.status).toBe(OrderStatus.Delivered);
    expect(original.orders[0]!.vehicle).toBe(0);
  });

  it('退回的车和站、派单方式存档读档后原样回来，之后的命令照常', () => {
    const state = withVehicle();
    must(state, { type: 'buyVehicle', station: 0 });
    must(state, { type: 'refundVehicle', vehicle: 0 });
    must(state, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' });
    const restored = resume(state);
    expect(restored).toEqual(state);
    expect(restored.ground!.vehicles.map((v) => v.removed)).toEqual([true, undefined]);
    expect(restored.ground!.mode).toBe('reserveDuringRestriction');
    expectRejected(restored, { type: 'refundVehicle', vehicle: 0 }, 'alreadyRefunded');
    expect(must(restored, { type: 'buyVehicle', station: 0 })).toBe(2);
    expect(must(state, { type: 'buyVehicle', station: 0 })).toBe(2);
    expect(hashState(restored)).toBe(hashState(state));
  });

  it('没有地面站和车的存档里有路网和规则，读回来逐字段相同；没有地面配送的存档里什么也没有', () => {
    const state = groundCampaign();
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const data = JSON.parse(saved.text) as { state: { ground: { rules: unknown; stations: unknown[]; vehicles: unknown[] } } };
    expect(data.state.ground.rules).toEqual(GROUND_TABLE.rules);
    expect(data.state.ground.stations).toEqual([]);
    expect(resume(state)).toEqual(state);
    const plain = serializeSave(quietState(), WALL);
    expect(plain.ok && plain.text.includes('"ground"')).toBe(false);
    expect(plain.ok && plain.text.includes('dailyRestriction')).toBe(false);
  });

  describe('存档校验：坏的地面站、车和规则被拒绝', () => {
    type Json = Record<string, any>;

    function broken(mutate: (state: Json) => void): string {
      const state = withVehicle({ drone: 'far' });
      must(state, { type: 'buyVehicle', station: 0 });
      runTo(state, 5);
      const saved = serializeSave(state, WALL);
      if (!saved.ok) throw new Error(saved.reason.message);
      const data = JSON.parse(saved.text) as Json;
      mutate(data.state);
      return JSON.stringify(data);
    }

    const CASES: [string, (state: Json) => void][] = [
      ['规则里的可建路口不在路网上', (state) => (state.ground.rules.stationNodes = [0, 9])],
      ['规则里的可建路口重复', (state) => (state.ground.rules.stationNodes = [0, 0])],
      ['规则的车位是 0', (state) => (state.ground.rules.vehicleSlots = 0)],
      ['规则的价格不是数', (state) => (state.ground.rules.vehiclePrice = 'a')],
      ['规则缺一项', (state) => delete state.ground.rules.maxStations],
      ['地面站的购买记录不对', (state) => (state.ground.stations[0].built = { day: 'x', paid: 1 })],
      ['车的购买记录不对', (state) => (state.ground.vehicles[0].bought = { day: 0 })],
      ['车退回了，却还有路线', (state) => Object.assign(state.ground.vehicles[0], { removed: true, route: [{ kind: 0, order: 0 }] })],
      ['车退回了，却不在站里待命', (state) => Object.assign(state.ground.vehicles[0], { removed: true, state: 1 })],
      ['车还在用，它的地面站已经退回', (state) => (state.ground.stations[0].removed = true)],
      ['退回的标记不是真假', (state) => (state.ground.vehicles[0].removed = 'yes')],
    ];

    it.each(CASES)('%s', (_name, mutate) => {
      const result = parseSave(broken(mutate));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason.code).toBe('schema');
    });

    it('没有改坏的存档能读', () => {
      expect(parseSave(broken(() => undefined)).ok).toBe(true);
    });
  });
});

describe('没有地面站和车时，经营状态里的地面配送什么也不改', () => {
  it('接上内容表但没有站和车：派单、飞行和统计与没接地面配送的状态逐步相同（除了限飞）', () => {
    const noWindow: CityGroundV1 = { roads: GROUND_TABLE.roads, rules: GROUND_TABLE.rules };
    const a = groundCampaign({ drone: 'near', table: noWindow });
    const b = quietState({ rules: { select: 'fifo', zone: 'global', pool: 'any' }, capacity: 2 });
    withMoney(b);
    Object.assign(b.world.merchants[0]!, { x: 330, y: 0 });
    Object.assign(b.world.merchants[1]!, { x: 0, y: 220 });
    Object.assign(b.world.buildings[0]!, { x: 330, y: 220 });
    Object.assign(b.world.buildings[1]!, { x: 0, y: 220 });
    for (const state of [a, b]) {
      Object.assign(state.stations[0]!, { x: 0, y: 0 });
      for (const d of state.drones) Object.assign(d, { x: 0, y: 0 });
    }
    for (let i = 0; i < 600; i++) {
      if (i % 120 === 0) for (const state of [a, b]) orderOn(state, { merchant: i % 240 === 0 ? 0 : 1, building: i % 240 === 0 ? 0 : 1 });
      step(a);
      step(b);
      const { ground: _ground, ...withoutGround } = a;
      expect(hashState(withoutGround as SimState), `step ${a.step}`).toBe(hashState(b));
    }
    expect(b.orders.length).toBe(5);
    expect(b.orders.some((order) => order.status === OrderStatus.Delivered)).toBe(true);
  });

  it('只有已退回的车和站时也一样：派单和飞行与没接地面配送的状态逐步相同', () => {
    const noWindow: CityGroundV1 = { roads: GROUND_TABLE.roads, rules: GROUND_TABLE.rules };
    const a = groundCampaign({ drone: 'near', table: noWindow });
    a.ground!.stations.push({ node: 0, built: { day: 0, paid: 200 }, removed: true });
    a.ground!.vehicles.push({
      id: 0, home: 0, capacity: 2, state: VehicleState.Idle, at: 0, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0, bought: { day: 0, paid: 120 }, removed: true,
    });
    const b = quietState({ rules: { select: 'fifo', zone: 'global', pool: 'any' }, capacity: 2 });
    withMoney(b);
    for (const state of [a, b]) {
      Object.assign(state.world.merchants[0]!, { x: 330, y: 0 });
      Object.assign(state.world.merchants[1]!, { x: 0, y: 220 });
      Object.assign(state.world.buildings[0]!, { x: 330, y: 220 });
      Object.assign(state.world.buildings[1]!, { x: 0, y: 220 });
      Object.assign(state.stations[0]!, { x: 0, y: 0 });
      for (const d of state.drones) Object.assign(d, { x: 0, y: 0 });
    }
    for (let i = 0; i < 600; i++) {
      if (i % 90 === 0) for (const state of [a, b]) orderOn(state, { merchant: (i / 90) % 2, building: (i / 90) % 2 });
      step(a);
      step(b);
      const { ground: _ground, ...withoutGround } = a;
      expect(hashState(withoutGround as SimState), `step ${a.step}`).toBe(hashState(b));
    }
    expect(b.orders.some((order) => order.status === OrderStatus.Delivered)).toBe(true);
    expect(a.orders.every((order) => order.vehicle === undefined)).toBe(true);
  });
});
