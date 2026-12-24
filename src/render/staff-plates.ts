// 地图人物的名牌上写什么：哪个人物，姓名，职务。没有职务的只写一行。
// 画名牌（textures.ts）用这张表。纯数据，不碰画布。
import type { STR } from '../content/strings.ts';
import type { StaffRole } from './draw/objects.ts';

type Words = Pick<typeof STR, 'staff' | 'procurement' | 'business' | 'dispatchPlan'>;

export function staffPlates({ staff, procurement, business, dispatchPlan }: Words): readonly (readonly [role: StaffRole, name: string, title: string | null])[] {
  return [
    ['clerk', staff.dataClerk, null],
    ['mechanic', staff.mechanicName, staff.mechanic],
    ['procurement', procurement.name, procurement.role],
    ['specialist', business.specialistName, null],
    ['dispatcher', dispatchPlan.name, null],
    ['stationAttendant', staff.stationAttendantName, staff.stationAttendant],
    ['mealPacker', staff.mealPackerName, staff.mealPacker],
    ['eastContact', staff.eastContactName, staff.eastContact],
    ['coordinator', staff.coordinatorName, staff.coordinator],
  ];
}
