// 经营模式里的地面配送在画面取数里的表现：已退回的站和车不画，每天定时的限飞区里的收货点也标出来，车的位置按编号对得上。
import { describe, expect, it } from 'vitest';
import { vehiclePoint } from '../src/core/index.ts';
import { groundDropMarks, groundStationMarks, vehicleFrames, vehiclePositions } from '../src/render/ground.ts';
import { must } from './campaign-helpers.ts';
import { GROUND_TABLE, groundCampaign, orderOn, runTo } from './campaign-ground-helpers.ts';

describe('经营模式里的地面配送：画面取数', () => {
  it('没有地面站和车时什么也不画，收货点按每天定时的限飞区标出来', () => {
    const state = groundCampaign();
    expect(groundStationMarks(state)).toEqual([]);
    expect(vehicleFrames(state, undefined, 0, 0)).toEqual([]);
    // 限飞区盖住楼 0，它挂在 2 号节点上：只有车送得进去的收货点
    expect(groundDropMarks(state)).toEqual([{ x: 330, y: 220 }]);
  });

  it('已退回的站和车不画，没有退回的车仍按编号取上一步的位置', () => {
    const state = groundCampaign({ drone: 'near' });
    must(state, { type: 'buildGroundStation', node: 0 });
    must(state, { type: 'buildGroundStation', node: 3 });
    must(state, { type: 'buyVehicle', station: 0 });
    must(state, { type: 'buyVehicle', station: 1 });
    expect(groundStationMarks(state)).toHaveLength(2);
    expect(vehicleFrames(state, undefined, 0, 0).map((frame) => frame.id)).toEqual([0, 1]);
    must(state, { type: 'refundVehicle', vehicle: 0 });
    must(state, { type: 'refundGroundStation', station: 0 });
    expect(groundStationMarks(state)).toHaveLength(1);
    // 站 1 在节点 3，标记画在这个节点旁边
    const node = state.ground!.network.nodes[3]!;
    expect(Math.hypot(groundStationMarks(state)[0]!.x - node.x, groundStationMarks(state)[0]!.y - node.y)).toBeLessThan(40);
    const prev = vehiclePositions(state);
    expect(prev).toHaveLength(2);
    expect(prev[1]).toEqual(vehiclePoint(state.ground!.network, state.ground!.vehicles[1]!));
    const frames = vehicleFrames(state, prev, 0.5, 0);
    expect(frames.map((frame) => frame.id)).toEqual([1]);
    expect(frames[0]).toMatchObject({ x: prev[1]!.x, y: prev[1]!.y, cargo: 0 });
  });

  it('车在路上时按编号对上一步的位置插值', () => {
    const state = groundCampaign({ drone: 'far' });
    must(state, { type: 'buildGroundStation', node: 0 });
    must(state, { type: 'buyVehicle', station: 0 });
    must(state, { type: 'buyVehicle', station: 0 });
    orderOn(state, { merchant: 0, building: 0 });
    runTo(state, 30);
    const prev = vehiclePositions(state);
    runTo(state, 31);
    const now = vehiclePoint(state.ground!.network, state.ground!.vehicles[0]!);
    const [frame] = vehicleFrames(state, prev, 0.5, state.step).filter((f) => f.id === 0);
    expect(frame!.x).toBeCloseTo((prev[0]!.x + now.x) / 2, 9);
    expect(frame!.y).toBeCloseTo((prev[0]!.y + now.y) / 2, 9);
  });

  it('内容表没有限飞区时没有标出来的收货点', () => {
    const { airspace: _airspace, ...rest } = GROUND_TABLE;
    expect(groundDropMarks(groundCampaign({ table: rest }))).toEqual([]);
  });
});
