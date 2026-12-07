// 经营模式里的中转站：城市内容表里的候选位置和规则接到状态上。
// 状态里的 transfer 字段在没有建过中转站时与没有这个字段的行为和哈希完全相同，所以有中转站的城市从开局起就带着它。
import { attachTransfers } from '../transfer/stations.ts';
import type { TransferRules, TransferState } from '../transfer/types.ts';
import type { SimState } from '../types.ts';

/**
 * 把城市的中转站内容表接到经营模式的状态上：候选位置和规则放进 state.transfer，一座站也没有。状态里已经有中转站时抛错。
 * 内容表里的规则复制一份放进状态，改状态不改内容表。
 */
export function attachCampaignTransfer(state: SimState, rules: TransferRules): TransferState {
  if (state.campaign === null) throw new Error('transfer stations for players are only for the campaign mode');
  return attachTransfers(state, { stations: [], rules });
}

/** 玩家建中转站的规则。沙盒里直接给的中转站没有，返回 undefined。 */
export function transferRulesOf(state: SimState): TransferRules | undefined {
  return state.transfer?.rules;
}
