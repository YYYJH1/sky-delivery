// 地面配送车的常量。时间一律用整数步，一步 100 毫秒，和无人机相同。
import { STEP_DIST } from '../constants.ts';

/**
 * 车速与无人机的比值：车每步走的路是无人机每步飞行距离的一半。
 * 车沿路网走，路比直线长，所以同一张订单的路上用时，车比无人机多出的往往超过一倍。
 */
export const GROUND_SPEED_RATIO = 0.5;

/** 车每步沿路走的距离：无人机每步飞行距离 STEP_DIST（11）的一半，即 5.5。 */
export const GROUND_STEP_DIST = STEP_DIST * GROUND_SPEED_RATIO;

/** 一辆车最多装几份。订单的份量为 1 或 2。 */
export const GROUND_CAPACITY = 2;

/**
 * 车的状态。取餐和送达的动作用时、出餐等待都沿用无人机的：
 * 到了店，等订单出餐完成（order.prepDone）再取，取餐用 PICK_STEPS 步；到了送达点，送达用 DROP_STEPS 步。
 */
export const VehicleState = {
  Idle: 0, // 停在地面站上，可以接单
  ToShop: 1, // 沿路去店里取餐
  Prep: 2, // 到了店里，等出餐
  Pick: 3, // 取餐动作
  ToDoor: 4, // 沿路去送达点
  Drop: 5, // 送达动作
  Return: 6, // 手上没有任务，沿路回地面站。回站的路上可以接新单，直接改道去取
} as const;
