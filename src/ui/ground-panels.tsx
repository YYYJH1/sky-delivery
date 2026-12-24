// 山城谷地环路上的车库的部件：选址时的提示条，每个空路口上的价签，选中一座车库时旁边的小卡（买车、退车、退站、派单方式）。
// 部件只读 state.ts 里的界面数据和界面状态，点击交给 actions，不碰游戏状态。文字全部取自词表。
import { STR, fmt } from '../content/strings.ts';
import { cardPlacement } from './map-layout.ts';
import { useCardHold, useNoteBox } from './note-panels.tsx';
import { PanelClose, Sheet, TagText } from './sheets.tsx';
import { actions, buildMode, groundAnchor, groundNodeTags, selectedGround, upgradesOpen, windowView } from './state.ts';
import type { UiData } from './view-model.ts';

/** 选址时左下角的提示条：选一个路口，已建几座最多几座，取消。 */
export function GroundBuildMode({ d }: { d: UiData }) {
  const ground = d.ground;
  if (ground === null) return null;
  return (
    <Sheet kind="strip" seed={38} class="block paper pad-forecast" part="ground-build-mode">
      <div class="panel-heading">
        <span>{STR.hud.ground.prompt}</span>
        <PanelClose part="cancel-ground-build" label={STR.hud.cancelBuild} onClose={actions.cancelBuild} inline />
      </div>
      <div data-part="ground-build-limit">{fmt(STR.hud.ground.limit, { count: ground.build.count, limit: ground.build.limit })}</div>
    </Sheet>
  );
}

/** 选址时每个空路口上的价签：点哪个就在哪个路口建站。位置由 game.ts 按镜头算好。 */
export function GroundNodeTags() {
  const tags = groundNodeTags.value;
  const view = windowView.value;
  if (tags.length === 0) return null;
  return (
    <>
      {tags.map((tag) => (
        <Sheet key={tag.node} kind="tag" seed={40 + tag.node} class={tag.dim ? 'tag ground-node-tag dim' : 'tag ground-node-tag'} part={`ground-node-${tag.node}`}
          style={{ left: `${tag.x}px`, top: `${tag.y}px`, transform: `translate(-50%,-50%) scale(${view.scale})` }} button onClick={() => actions.clickGroundNode(tag.node)}>
          <span class="tag-text">
            <TagText text={fmt(STR.hud.ground.nodeTag, { price: tag.price })} />
          </span>
        </Sheet>
      ))}
    </>
  );
}

/**
 * 选中的车库的小卡：站号，车位，当日买的车和站可以退，派单方式两选一，买车。
 * 派单方式是全城的，每座车库的小卡里都能改。摆在小标记旁边，和站点小卡同一种摆法。
 */
export function GroundCardView({ d }: { d: UiData }) {
  const id = selectedGround.value;
  const at = groundAnchor.value;
  const ground = d.ground;
  const note = useNoteBox(id !== null);
  const card = ground === null ? undefined : ground.stations.find((station) => station.id === id);
  const shown = at !== null && ground !== null && card !== undefined && !buildMode.value;
  const hold = useCardHold(shown ? `ground:${card.id}` : null, note);
  if (!shown) return null;
  const view = windowView.value;
  const place = cardPlacement(at, view.width, view.height, view.scale, hold.height, upgradesOpen.value, hold.note);
  const style = {
    left: `${place.left}px`, top: `${place.top}px`, maxHeight: `${(place.floor - 16) / view.scale}px`,
    transform: `scale(${view.scale})${place.flip ? ' translateX(-100%)' : ''}`,
  };
  return (
    <Sheet key={card.id} kind="strip" seed={16} class="block paper card ground-card" part="ground-card" style={style} onSize={hold.onSize}>
      <div class="panel-heading card-title">
        <span>{card.title}</span>
        <PanelClose part="ground-card-close" onClose={actions.closeGround} inline />
      </div>
      <div class="card-scroll" data-part="ground-card-scroll" key={card.id}>
        <div data-part="ground-card-slots">{fmt(STR.hud.ground.slots, { count: card.vehicles, limit: card.slots })}</div>
        <div class="card-block ground-mode" data-part="ground-card-mode">
          {ground.shift && <div data-part="coordinator-duty">
            <strong>{ground.shift.title}</strong>
            <div>{ground.shift.counts}</div>
            {ground.shift.previous && <div data-part="coordinator-previous">{ground.shift.previous}</div>}
            <div>{ground.shift.hint}</div>
          </div>}
          <div class="card-block-title">{STR.hud.ground.mode}</div>
          {ground.modes.map((option) => (
            <div key={option.mode}>
              <button type="button" class="business-action ground-mode-option" data-part={`ground-mode-${option.mode}`} aria-pressed={ground.mode === option.mode}
                onClick={() => actions.setGroundMode(option.mode)}>
                {option.label}
              </button>
            </div>
          ))}
        </div>
        <div class="card-block" data-part="ground-card-buy">
          <div class="card-block-title">{STR.hud.ground.buyTitle}</div>
          <button type="button" class={card.buy.dim ? 'card-buy dim' : 'card-buy'} data-part="ground-buy-vehicle" onClick={() => actions.clickGroundVehicle(card.id)}>
            <span class="card-buy-text">
              <TagText text={card.buy.text} />
            </span>
            {card.buy.reason === null ? null : <span class="card-buy-reason">{card.buy.reason}</span>}
            <span class="card-buy-reason" data-part="ground-buy-spec">{card.buy.spec}</span>
          </button>
        </div>
        {/* 车开出去就不能退，这几行时有时无，放在最下面，不推动上面的按钮 */}
        {card.refunds.map((refund) => (
          <div key={refund.what} class="refund" data-part={`ground-refund-${refund.what}`} onClick={() => actions.clickGroundRefund(card.id, refund.what)}>
            {refund.text}
          </div>
        ))}
      </div>
    </Sheet>
  );
}
