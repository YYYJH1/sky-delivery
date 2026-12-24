// 山城谷地四角的充电站的部件：选址时的提示条，每个空着的候选位置上的价签，选中一座充电站时旁边的小卡（充电位，排队，今日充电，退回）。
// 部件只读 state.ts 里的界面数据和界面状态，点击交给 actions，不碰游戏状态。文字全部取自词表。
import { STR, fmt } from '../content/strings.ts';
import { cardPlacement } from './map-layout.ts';
import { useCardHold, useNoteBox } from './note-panels.tsx';
import { PanelClose, Sheet, TagText } from './sheets.tsx';
import { actions, buildMode, selectedTransfer, transferAnchor, transferSpotTags, upgradesOpen, windowView } from './state.ts';
import type { UiData } from './view-model.ts';

/** 选址时左下角的提示条：选一处候选位置，已建几座最多几座，取消。 */
export function TransferBuildMode({ d }: { d: UiData }) {
  const transfer = d.transfer;
  if (transfer === null) return null;
  return (
    <Sheet kind="strip" seed={151} class="block paper pad-forecast" part="transfer-build-mode">
      <div class="panel-heading">
        <span>{STR.hud.transfer.prompt}</span>
        <PanelClose part="cancel-transfer-build" label={STR.hud.cancelBuild} onClose={actions.cancelBuild} inline />
      </div>
      <div data-part="transfer-build-limit">{fmt(STR.hud.transfer.limit, { count: transfer.build.count, limit: transfer.build.limit })}</div>
    </Sheet>
  );
}

/** 选址时每个空着的候选位置上的价签：点哪个就在哪个位置建充电站。位置由 game.ts 按镜头算好。 */
export function TransferSpotTags() {
  const tags = transferSpotTags.value;
  const view = windowView.value;
  if (tags.length === 0) return null;
  return (
    <>
      {tags.map((tag) => (
        <Sheet key={tag.spot} kind="tag" seed={152 + tag.spot} class={tag.dim ? 'tag transfer-spot-tag dim' : 'tag transfer-spot-tag'} part={`transfer-spot-${tag.spot}`}
          style={{ left: `${tag.x}px`, top: `${tag.y}px`, transform: `translate(-50%,-50%) scale(${view.scale})` }} button onClick={() => actions.clickTransferSpot(tag.spot)}>
          <span class="tag-text">
            <TagText text={fmt(STR.hud.transfer.spotTag, { price: tag.price })} />
          </span>
        </Sheet>
      ))}
    </>
  );
}

/**
 * 选中的充电站的小卡：站号，一句说明，充电位的占用，排队的无人机数（有才写），今日充电的次数，当日新建的可以退。
 * 现在退不了时（有无人机在用，或者有无人机在送远途订单、送完要来充电）退回一行变淡，下面写原因，点了也只是提示原因。
 * 摆在平台旁边，和站点小卡同一种摆法。
 */
export function TransferCardView({ d }: { d: UiData }) {
  const id = selectedTransfer.value;
  const at = transferAnchor.value;
  const transfer = d.transfer;
  const note = useNoteBox(id !== null);
  const card = transfer === null ? undefined : transfer.stations.find((station) => station.id === id);
  const shown = at !== null && card !== undefined && !buildMode.value;
  const hold = useCardHold(shown ? `transfer:${card.id}` : null, note);
  if (!shown) return null;
  const view = windowView.value;
  const place = cardPlacement(at, view.width, view.height, view.scale, hold.height, upgradesOpen.value, hold.note);
  const style = {
    left: `${place.left}px`, top: `${place.top}px`, maxHeight: `${(place.floor - 16) / view.scale}px`,
    transform: `scale(${view.scale})${place.flip ? ' translateX(-100%)' : ''}`,
  };
  const refund = card.refund;
  return (
    <Sheet key={card.id} kind="strip" seed={150} class="block paper card transfer-card" part="transfer-card" style={style} onSize={hold.onSize}>
      <div class="panel-heading card-title">
        <span>{card.title}</span>
        <PanelClose part="transfer-card-close" onClose={actions.closeTransfer} inline />
      </div>
      <div class="card-scroll" data-part="transfer-card-scroll" key={card.id}>
        <div data-part="transfer-card-desc">{STR.hud.transfer.desc}</div>
        <div data-part="transfer-card-slots">{fmt(STR.hud.transfer.slots, { count: card.charging, limit: card.slots })}</div>
        {card.queue > 0 ? <div data-part="transfer-card-queue">{fmt(STR.hud.transfer.queue, { count: card.queue })}</div> : null}
        <div data-part="transfer-card-visits">{fmt(STR.hud.transfer.visits, { count: card.visits })}</div>
        {refund === null ? null : (
          <>
            <div class={refund.dim ? 'refund dim' : 'refund'} data-part="transfer-refund" onClick={() => actions.clickTransferRefund(card.id)}>
              {refund.text}
            </div>
            {refund.reason === null ? null : <span class="card-buy-reason" data-part="transfer-refund-reason">{refund.reason}</span>}
          </>
        )}
      </div>
    </Sheet>
  );
}
