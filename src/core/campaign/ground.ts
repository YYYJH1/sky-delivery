// 经营模式里的地面配送：城市内容表里的路网和规则接到状态上，以及玩家建地面站、买车时数地面站和车位的小函数。
// 状态里的 ground 字段在没有地面站和车时与没有这个字段的行为和哈希完全相同，所以有路网的城市从开局起就带着它。
import type { CityGroundV1 } from '../../content/table_types.ts';
import { validateConfig } from '../config.ts';
import { createRoadNetwork } from '../ground/network.ts';
import { attachGround } from '../ground/vehicles.ts';
import type { GroundRules, GroundState } from '../ground/types.ts';
import type { SimState } from '../types.ts';

/**
 * 把城市的地面配送内容表接到经营模式的状态上：路网和规则放进 state.ground，没有地面站，没有车，派单方式是按预计送达。
 * 内容表里有每天定时的限飞区时，也写进配置（dailyRestriction）。状态里已经有限飞或地面配送时抛错。
 */
export function attachCampaignGround(state: SimState, table: CityGroundV1): GroundState {
  if (state.campaign === null) throw new Error('ground delivery for players is only for the campaign mode');
  const { airspace } = table;
  if (airspace !== undefined) {
    const { flightRestriction, dailyRestriction } = state.config;
    if (flightRestriction !== undefined || dailyRestriction !== undefined) throw new Error('the state already has a flight restriction');
  }
  const ground = attachGround(state, { network: createRoadNetwork(table.roads), stations: [], vehicles: [], rules: table.rules });
  if (airspace !== undefined) {
    const config = { ...state.config, dailyRestriction: { ...airspace } };
    validateConfig(config);
    state.config = config;
  }
  return ground;
}

/** 玩家建站和买车的规则。短关里的地面配送没有，返回 undefined。 */
export function groundRulesOf(state: SimState): GroundRules | undefined {
  return state.ground?.rules;
}

/** 没有退回的地面站的编号，按编号从小到大。 */
export function liveGroundStations(ground: GroundState): number[] {
  const ids: number[] = [];
  ground.stations.forEach((station, id) => {
    if (station.removed !== true) ids.push(id);
  });
  return ids;
}

/** 没有退回的地面站数。 */
export function groundStationCount(ground: GroundState): number {
  return liveGroundStations(ground).length;
}

/** 路网节点 node 上的地面站的编号，没有为 -1。 */
export function groundStationAt(ground: GroundState, node: number): number {
  return ground.stations.findIndex((station) => station.removed !== true && station.node === node);
}

/** 归属这座地面站、没有退回的车数。车在路上也占着车位。 */
export function vehiclesOf(ground: GroundState, station: number): number {
  let n = 0;
  for (const vehicle of ground.vehicles) if (vehicle.removed !== true && vehicle.home === station) n++;
  return n;
}
