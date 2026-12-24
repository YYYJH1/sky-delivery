import { describe, expect, it } from 'vitest';
import {
  DROP_STEPS,
  DAY_STEPS,
  DroneState,
  FLEET_UPGRADES_V1,
  LAND_STEPS,
  PICK_STEPS,
  RANGE,
  SPEED,
  STEP_DIST,
  STEPS_PER_SECOND,
  StopKind,
  TAKEOFF_STEPS,
  addOrder,
  businessShopSeconds,
  canTrackEffect,
  effectValue,
  fleetActionSteps,
  fleetBatteryCapacity,
  fleetCruiseSpeed,
  fleetFlightSpeed,
  fleetStepDistance,
  fleetUpgradeLevel,
  mechanicAvailable,
  quoteCommand,
  recordFleet,
  recordPeakSummary,
  recordTwin,
  settleEffects,
  summaryStep,
} from '../src/core/index.ts';
import { predictIdle } from '../src/core/dispatch/insert.ts';
import { buildRound } from '../src/core/dispatch/run.ts';
import { tickDrones } from '../src/core/systems/drones.ts';
import { runGates } from '../src/core/systems/stations.ts';
import { dist } from '../src/core/world.ts';
import { campaignOf, expectRejected, must, outcomeOrder, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

const roof = roofWhere((r) => !r.opening && r.district === 0);

function hiredState() {
  const state = withMoney(quietState());
  must(state, { type: 'buildStation', roof });
  must(state, { type: 'hireMechanic' });
  return state;
}

describe('机务员与全机队改装', () => {
  it('第二座站建成后可以招聘，按价付款一次，两个改装分线依次购买', () => {
    const state = withMoney(quietState());
    expect(mechanicAvailable(state)).toBe(false);
    expectRejected(state, { type: 'hireMechanic' }, 'mechanicUnavailable');
    expectRejected(state, { type: 'upgradeFlightSpeed', level: 2 }, 'mechanicRequired');
    const second = must(state, { type: 'buildStation', roof });
    must(state, { type: 'refundStation', station: second });
    expect(mechanicAvailable(state)).toBe(true);
    expectRejected(withMoney(state, 499), { type: 'hireMechanic' }, 'notEnoughMoney');
    withMoney(state, 20_000);
    must(state, { type: 'hireMechanic' });
    expect(campaignOf(state).money).toBe(20_000 - FLEET_UPGRADES_V1.mechanicPrice);
    expectRejected(state, { type: 'hireMechanic' }, 'alreadyOwned');
    expectRejected(state, { type: 'upgradeHandling', level: 2 }, 'upgradeLevelLocked');
    expectRejected(state, { type: 'upgradeFlightSpeed', level: 3 }, 'upgradeLevelLocked');
    const start = campaignOf(state).money;
    for (const [index, price] of FLEET_UPGRADES_V1.speed.prices.entries()) {
      const level = index + 1;
      const command = { type: 'upgradeFlightSpeed', level } as const;
      expect(quoteCommand(state, command)).toMatchObject({ ok: true, price });
      must(state, command);
      expect(fleetUpgradeLevel(state, 'speed')).toBe(level);
      expect(fleetUpgradeLevel(state, 'handling')).toBe(0);
      expectRejected(state, command, 'alreadyOwned');
    }
    for (const level of [1, 2]) must(state, { type: 'upgradeHandling', level });
    expect(state.equipment).toEqual({ mechanicHired: true, speedFactor: 1.15, handlingFactor: 0.5 });
    const prices = [...FLEET_UPGRADES_V1.speed.prices, ...FLEET_UPGRADES_V1.handling.prices];
    expect(campaignOf(state).money).toBe(start - prices.reduce((total, price) => total + price, 0));
    expect(campaignOf(state).effectWatches.map(({ kind, level }) => [kind, level]))
      .toEqual([['flightSpeed', 1], ['flightSpeed', 2], ['flightSpeed', 3], ['handling', 1], ['handling', 2]]);
  });

  it('新开办使用较慢的基础机型，价签出现后可以在招聘机务员前提速', () => {
    const command = { type: 'upgradeFlightSpeed', level: 1 } as const;
    expectRejected(withMoney(quietState({}, false)), command, 'priceTagsLocked');
    const price = FLEET_UPGRADES_V1.speed.prices[0];
    const state = withMoney(quietState(), price);
    state.equipment.starterSpeedFactor = FLEET_UPGRADES_V1.starterSpeedFactor;
    expect(fleetCruiseSpeed(state)).toBeCloseTo(SPEED * 0.95);
    expect(fleetStepDistance(state)).toBeCloseTo(STEP_DIST * 0.95);
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    const drone = state.drones[0]!;
    const shop = state.world.merchants[order.merchant]!;
    expect(buildRound(state).ctx.flyTime[0]).toBeCloseTo(dist(drone.x, drone.y, shop.x, shop.y) / fleetCruiseSpeed(state));
    expect(quoteCommand(state, command)).toMatchObject({ ok: true, price });
    must(state, command);
    expect(state.equipment.mechanicHired).toBe(false);
    expect(fleetCruiseSpeed(state)).toBeCloseTo(SPEED * 0.95 * 1.05);
    expect(campaignOf(state).money).toBe(0);
    expectRejected(state, { type: 'upgradeFlightSpeed', level: 2 }, 'mechanicRequired');
  });

  it('长续航电池提高机队容量并扩大可派航程，原有飞机仍按原功率充电', () => {
    const command = { type: 'upgradeBattery' } as const;
    expectRejected(withMoney(quietState()), command, 'mechanicRequired');
    const state = hiredState();
    const { price, factor } = FLEET_UPGRADES_V1.battery;
    expectRejected(withMoney(state, price - 1), command, 'notEnoughMoney');
    withMoney(state, price + 2_000);
    const drone = state.drones[0]!;
    state.world = structuredClone(state.world);
    const shop = state.world.merchants[0]!;
    const building = state.world.buildings[0]!;
    Object.assign(shop, { x: drone.x + 3000, y: drone.y });
    Object.assign(building, { x: drone.x + 3400, y: drone.y });
    Object.assign(state.world.merchants[1]!, { x: drone.x + 2700, y: drone.y });
    Object.assign(state.world.buildings[1]!, { x: drone.x + 3000, y: drone.y });
    const long = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    const short = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 0 });
    expect(buildRound(state).eligible).toEqual([short.id]);
    expect(quoteCommand(state, command)).toMatchObject({ ok: true, price });
    must(state, command);
    expect(fleetBatteryCapacity(state)).toBe(RANGE * factor);
    expect(drone.battery).toBe(RANGE);
    expect(buildRound(state).eligible).toEqual([short.id]);
    expect(campaignOf(state).money).toBe(2000);
    expectRejected(state, command, 'alreadyOwned');
    recordFleet(state);
    expect(campaignOf(state).tally.day.used[0]).toBe(state.drones.length);
    tickDrones(state);
    const chargePerStep = RANGE / (state.config.chargeTime * STEPS_PER_SECOND);
    expect(drone.battery).toBe(RANGE + chargePerStep);
    for (let i = 0; i < Math.ceil(fleetBatteryCapacity(state) / chargePerStep); i++) tickDrones(state);
    expect(drone.battery).toBe(fleetBatteryCapacity(state));
    expect(buildRound(state).eligible).toEqual([long.id, short.id]);
    must(state, { type: 'buyBay', station: 0 });
    const newId = must(state, { type: 'buyDrone', station: 0 });
    expect(state.drones[newId]?.battery).toBe(RANGE * factor);
  });

  it('安装长续航电池后，同样的剩余电量采用原有的降落优先线', () => {
    const state = hiredState();
    const station = state.stations[0]!;
    const [departing, arriving] = state.drones;
    departing!.state = DroneState.TakeoffQueue;
    arriving!.state = DroneState.LandQueue;
    arriving!.battery = 1200;
    station.occupied = 1;
    station.queue = [departing!.id, arriving!.id];
    must(state, { type: 'upgradeBattery' });
    runGates(state);
    expect(departing!.state).toBe(DroneState.Takeoff);
    expect(arriving!.state).toBe(DroneState.LandQueue);
  });

  it('机型提速立刻改变在途飞机和新派单的预计用时，耗电仍按飞行距离', () => {
    const state = hiredState();
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    const drone = state.drones[0]!;
    const shop = state.world.merchants[order.merchant]!;
    const toShop = dist(drone.x, drone.y, shop.x, shop.y);
    const before = buildRound(state).ctx.flyTime[0]!;
    const oldShopTime = businessShopSeconds(state, order.merchant)!;
    const baseline = predictIdle(state, drone, order, 0);
    expect(before).toBeCloseTo(toShop / SPEED);
    must(state, { type: 'upgradeFlightSpeed', level: 1 });
    expect(fleetFlightSpeed(state)).toBe(SPEED * 1.05);
    expect(buildRound(state).ctx.flyTime[0]).toBeCloseTo(before / 1.05);
    expect(businessShopSeconds(state, order.merchant)).toBeCloseTo(oldShopTime / 1.05);
    expect(predictIdle(state, drone, order, 0))
      .toBeCloseTo(baseline - (toShop + order.dMB) / STEP_DIST + (toShop + order.dMB) / (STEP_DIST * 1.05));
    const { x, battery } = drone;
    Object.assign(drone, { state: DroneState.Fly, tx: x + 100, ty: drone.y });
    tickDrones(state);
    expect(drone.x - x).toBeCloseTo(fleetStepDistance(state));
    expect(battery - drone.battery).toBeCloseTo(fleetStepDistance(state));
  });

  it('缩短正在进行的四种作业的剩余时长，不修改已到时的动作或等待出餐', () => {
    for (const status of [DroneState.Takeoff, DroneState.Land, DroneState.Pick, DroneState.Drop]) {
      const state = hiredState();
      state.step = 100;
      state.drones[0]!.state = status;
      state.drones[0]!.tEnd = 105;
      state.drones[1]!.state = DroneState.Prep;
      state.drones[1]!.tEnd = 110;
      must(state, { type: 'upgradeHandling', level: 1 });
      expect(state.drones.map((d) => d.tEnd)).toEqual([104, 110]);
      must(state, { type: 'upgradeHandling', level: 2 });
      expect(state.drones.map((d) => d.tEnd)).toEqual([103, 110]);
    }
    const state = hiredState();
    state.step = 100;
    state.drones[0]!.state = DroneState.Drop;
    state.drones[0]!.tEnd = state.step;
    must(state, { type: 'upgradeHandling', level: 1 });
    expect(state.drones[0]!.tEnd).toBe(100);
  });

  it('新作业用改装时长，排队间隔和出餐时刻不变', () => {
    const state = hiredState();
    const { drones, stations } = state;
    const first = drones[0]!;
    const second = drones[1]!;
    const station = stations[0]!;
    must(state, { type: 'upgradeHandling', level: 1 });
    first.state = DroneState.TakeoffQueue;
    station.queue.push(first.id);
    state.step = 100;
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 13 });
    runGates(state);
    expect(first.tEnd).toBe(100 + fleetActionSteps(state, TAKEOFF_STEPS));
    expect(station.gateFree).toBe(100 + station.gateInterval);
    state.step = order.prepDone;
    first.route = [{ kind: StopKind.Pickup, order: order.id }, { kind: StopKind.Drop, order: order.id }];
    first.state = DroneState.Prep;
    tickDrones(state);
    expect(first.tEnd).toBe(113 + fleetActionSteps(state, PICK_STEPS));
    expect(order.prepDone).toBe(113);
    state.step += 1;
    first.state = DroneState.Fly;
    first.tx = first.x;
    first.ty = first.y;
    first.route.shift();
    tickDrones(state);
    expect(first.tEnd).toBe(115 + fleetActionSteps(state, DROP_STEPS));
    station.occupied = 1;
    second.state = DroneState.LandQueue;
    station.queue.push(second.id);
    runGates(state);
    expect(second.tEnd).toBe(state.step + fleetActionSteps(state, LAND_STEPS));
  });

  it('小结记在途秒数和不含等待出餐的每单作业秒数，效果记录使用对应指标', () => {
    const state = quietState();
    outcomeOrder(state, { district: 0, tOrder: 650, delivered: 750 });
    outcomeOrder(state, { district: 0, tOrder: 651, delivered: 751 });
    state.drones[0]!.state = DroneState.Pick;
    state.drones[1]!.state = DroneState.Prep;
    for (state.step = 700; state.step < 705; state.step++) recordFleet(state);
    state.step = summaryStep(0, 'noon');
    const peak = recordPeakSummary(state, 0, 'noon');
    expect(peak.roadSeconds).toBeCloseTo(8);
    expect(peak.handlingSeconds).toBe(0.25);
    expect(effectValue(state, 'flightSpeed', null, peak)).toBe(peak.roadSeconds);
    expect(effectValue(state, 'handling', null, peak)).toBe(peak.handlingSeconds);
    expect(campaignOf(state).tally.peak.handlingSteps).toBe(0);
  });

  it('旧存档没有在途与作业历史数值，首次改装后仍能和同期副本对照', () => {
    const state = hiredState();
    state.step = summaryStep(0, 'noon');
    const older = recordPeakSummary(state, 0, 'noon');
    expect(older).toMatchObject({ roadSeconds: null, handlingSeconds: null });
    must(state, { type: 'upgradeFlightSpeed', level: 1 });
    must(state, { type: 'upgradeHandling', level: 1 });
    const watches = campaignOf(state).effectWatches;
    expect(watches.every(canTrackEffect)).toBe(true);
    state.step = DAY_STEPS;
    expect(settleEffects(state)).toEqual([]);
    expect(campaignOf(state).effectWatches).toHaveLength(2);
    state.step = summaryStep(1, 'noon');
    const latest = recordPeakSummary(state, 1, 'noon');
    Object.assign(latest, { roadSeconds: 9, handlingSeconds: 2 });
    const twin = { ...latest, roadSeconds: 10, handlingSeconds: 3 };
    for (const watch of watches) expect(recordTwin(watch, state, twin)).toBe(true);
    state.step = 2 * DAY_STEPS;
    expect(settleEffects(state)).toMatchObject([
      { kind: 'flightSpeed', before: null, after: 9, twin: 10 },
      { kind: 'handling', before: null, after: 2, twin: 3 },
    ]);
  });
});
