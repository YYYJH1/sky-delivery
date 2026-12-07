// 地面配送的公开接口：路网、车、派单、订单原因。关卡定义和界面从这里引用。
export { GROUND_CAPACITY, GROUND_SPEED_RATIO, GROUND_STEP_DIST, VehicleState } from './constants.ts';
export { ROAD_MODES, createRoadNetwork, edgeLength, nodeOfBuilding, nodeOfShop, pathLength, roadDistance, shortestPath } from './network.ts';
export type { RoadEdge, RoadEdgeSpec, RoadMode, RoadNetwork, RoadNetworkSpec, RoadNode, RoadNodeSpec, RoadPath } from './network.ts';
export {
  anchorOf, assignToVehicle, attachGround, createGround, dropFromVehicle, isGroundDispatchMode, legSteps, lockedStops, predictVehicleRoute,
  setGroundDispatchMode, stopNode, tickVehicles, vehiclePoint,
} from './vehicles.ts';
export type { GroundSpec, VehicleForecast } from './vehicles.ts';
export { bestRide, chooseRide, draftRide, makeVehicleDrafts, touchesRestrictedArea } from './dispatch.ts';
export type { GroundRide, VehicleDraft } from './dispatch.ts';
export { orderReason } from './reason.ts';
export type { GroundDispatchMode, GroundRules, GroundState, GroundStation, GroundVehicle, OrderReason } from './types.ts';
