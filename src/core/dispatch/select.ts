// 「调度策略」栏。
import { DROP_SECONDS, DT, PICK_SECONDS } from '../constants.ts';
import { orderPromiseSteps } from '../business-conditions.ts';
import { orderPatienceSteps } from '../campaign/patience.ts';
import { fleetFlightSpeed } from '../equipment.ts';
import { orderById } from '../systems/orders.ts';
import { settlement } from '../systems/settlement.ts';
import type { Order } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_OFFICE, DISTRICT_OLD } from '../world.ts';
import type { DispatchContext, SelectRule } from './types.ts';

function ordersOf(ctx: DispatchContext): Order[] {
  return ctx.pendingIds.map((id) => orderById(ctx.state, id) as Order);
}

function indices(n: number): number[] {
  return Array.from({ length: n }, (_, k) => k);
}

/** 先到先送：按下单时间排序。 */
export const fifoRule: SelectRule = {
  id: 'fifo',
  rank(ctx) {
    const orders = ordersOf(ctx);
    return indices(orders.length).sort((p, q) => {
      const a = orders[p] as Order;
      const b = orders[q] as Order;
      return a.tOrder - b.tOrder || a.id - b.id;
    });
  },
};

/**
 * 赶不赶得上承诺时间：group 0 是赶得上的，剩余时间在 slack 里，1 是已经赶不上的，2 是没有可用飞机能接的。
 * 取餐时刻是飞到店和出餐完成里较晚的一个。
 */
function deadlineKeys(ctx: DispatchContext, orders: readonly Order[]): { group: number[]; slack: number[] } {
  const nowSeconds = ctx.now * DT;
  const speed = fleetFlightSpeed(ctx.state);
  const pickSeconds = PICK_SECONDS * ctx.state.equipment.handlingFactor;
  const dropSeconds = DROP_SECONDS * ctx.state.equipment.handlingFactor;
  const group: number[] = [];
  const slack: number[] = [];
  orders.forEach((o, k) => {
    const fly = ctx.flyTime[k] as number;
    if (fly < Infinity) {
      const pickStart = Math.max(nowSeconds + fly, o.prepDone * DT);
      const timed = ctx.deliveryStep?.[k];
      const delivered = timed === undefined ? pickStart + pickSeconds + o.dMB / (ctx.legSpeed?.[k] ?? speed) + dropSeconds : timed * DT;
      const s = o.tOrder * DT + orderPromiseSteps(o) * DT - delivered;
      group.push(s >= 0 ? 0 : 1);
      slack.push(s >= 0 ? s : 0);
    } else {
      group.push(2);
      slack.push(0);
    }
  });
  return { group, slack };
}

/**
 * 时限优先：在还赶得上承诺时间的订单里，先送剩余时间最少的。
 * 已经赶不上的排在赶得上的后面，没有可用飞机的排在最后。
 */
export const deadlineRule: SelectRule = {
  id: 'deadline',
  rank(ctx) {
    const orders = ordersOf(ctx);
    const { group, slack } = deadlineKeys(ctx, orders);
    return indices(orders.length).sort((p, q) => {
      const a = orders[p] as Order;
      const b = orders[q] as Order;
      return (
        (group[p] as number) - (group[q] as number) ||
        (slack[p] as number) - (slack[q] as number) ||
        a.tOrder - b.tOrder ||
        a.id - b.id
      );
    });
  },
};

/**
 * 短程优先：先送整趟用时最短的订单。整趟是站到店、店到楼、楼回站，取各架可用飞机里最短的。
 * 没有可用飞机能接的订单排在最后，它们之间按店到楼的用时从短到长。用时相同时按下单时间，再按编号。
 */
export const roundtripRule: SelectRule = {
  id: 'roundtrip',
  rank(ctx) {
    const orders = ordersOf(ctx);
    const trip = ctx.tripTime();
    const speed = fleetFlightSpeed(ctx.state);
    const open = (k: number): boolean => (trip[k] as number) < Infinity;
    return indices(orders.length).sort((p, q) => {
      const a = orders[p] as Order;
      const b = orders[q] as Order;
      const lead = (open(p) ? 0 : 1) - (open(q) ? 0 : 1);
      if (lead !== 0) return lead;
      const timeP = open(p) ? (trip[p] as number) : a.dMB / (ctx.legSpeed?.[p] ?? speed);
      const timeQ = open(q) ? (trip[q] as number) : b.dMB / (ctx.legSpeed?.[q] ?? speed);
      return timeP - timeQ || a.tOrder - b.tOrder || a.id - b.id;
    });
  },
};

/** 整趟用时的下限（秒），防止除数为 0。 */
const MIN_TRIP_SECONDS = 1e-6;

/**
 * 预计收入：按预计送达时刻结算的收入，含打赏。超过承诺时间的订单按超时折扣算（见 settlement）。
 * 预计取餐时刻晚于订单的取消时限时，订单在取走之前就会取消，收入按 0 算。
 * 取消时限取这张订单现在实际的，经营模式里随送往片区的星级变短（见 campaign/patience.ts）。
 * 预计取餐和送达时刻的算法与时限优先相同：取餐时刻是飞到店和出餐完成里较晚的一个，在没有限飞的空域里再加取餐、店到楼和送达的用时。
 */
function expectedIncome(ctx: DispatchContext, order: Order, k: number, fleetSpeed: number): number {
  const speed = ctx.legSpeed?.[k] ?? fleetSpeed;
  const handling = ctx.state.equipment.handlingFactor;
  const pickStart = Math.max(ctx.now * DT + (ctx.flyTime[k] as number), order.prepDone * DT);
  if (pickStart - order.tOrder * DT > orderPatienceSteps(ctx.state, order) * DT) return 0;
  const timed = ctx.deliveryStep?.[k];
  const delivered = timed === undefined ? pickStart + PICK_SECONDS * handling + order.dMB / speed + DROP_SECONDS * handling : timed * DT;
  const { pay, tip } = settlement(order.amount, delivered / DT - order.tOrder, orderPromiseSteps(order));
  return pay + tip;
}

/**
 * 收入优先：先送单位用时预计收入最高的订单。
 * 所有有可用飞机能接的订单一起，按「预计收入 / 整趟用时」从高到低排，整趟用时的算法与短程优先相同。
 * 预计收入随预计送达时刻变化，所以已经快赶不上或预计会被取消的订单自然排到后面，大单和价格倍数高的业务订单排到前面。
 * 没有可用飞机能接的订单排在最后。用时相同时按下单时间，再按编号。承诺时间不受这张卡影响。
 */
export const incomeRule: SelectRule = {
  id: 'income',
  rank(ctx) {
    const orders = ordersOf(ctx);
    const trip = ctx.tripTime();
    const speed = fleetFlightSpeed(ctx.state);
    const rate = orders.map((o, k) => {
      const seconds = trip[k] as number;
      return seconds < Infinity ? expectedIncome(ctx, o, k, speed) / Math.max(seconds, MIN_TRIP_SECONDS) : -1;
    });
    return indices(orders.length).sort((p, q) => {
      const a = orders[p] as Order;
      const b = orders[q] as Order;
      return (rate[q] as number) - (rate[p] as number) || a.tOrder - b.tOrder || a.id - b.id;
    });
  },
};

/**
 * {片区}优先：送到指定片区的订单排在最前，各自内部按「时限优先」排。
 * 核心里每个片区登记一张卡，界面把它们合成一张带参数的卡。
 */
function prioDistrictRule(id: string, district: number): SelectRule {
  return {
    id,
    rank(ctx) {
      const orders = ordersOf(ctx);
      const { group, slack } = deadlineKeys(ctx, orders);
      return indices(orders.length).sort((p, q) => {
        const a = orders[p] as Order;
        const b = orders[q] as Order;
        return (
          (a.district === district ? 0 : 1) - (b.district === district ? 0 : 1) ||
          (group[p] as number) - (group[q] as number) ||
          (slack[p] as number) - (slack[q] as number) ||
          a.tOrder - b.tOrder ||
          a.id - b.id
        );
      });
    },
  };
}

export const prioOldRule = prioDistrictRule('prioOld', DISTRICT_OLD);
export const prioOfficeRule = prioDistrictRule('prioOffice', DISTRICT_OFFICE);
export const prioCampusRule = prioDistrictRule('prioCampus', DISTRICT_CAMPUS);

export const SELECT_RULES: Readonly<Record<string, SelectRule>> = {
  [fifoRule.id]: fifoRule,
  [deadlineRule.id]: deadlineRule,
  [roundtripRule.id]: roundtripRule,
  [prioOldRule.id]: prioOldRule,
  [prioOfficeRule.id]: prioOfficeRule,
  [prioCampusRule.id]: prioCampusRule,
  [incomeRule.id]: incomeRule,
};
