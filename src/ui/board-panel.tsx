// 调度台的白板。经营时从菜单和高峰小结打开，挑战时还会在右侧显示收起状态。
// 布局：每栏的磁贴排成两列，说明在磁贴下面，页签和标题在同一行。
// 部件只读 state.ts 里的界面数据，点击交给 actions。文字全部取自词表。
// 样式：白板白，铝框灰的边，圆角 6，标题和栏目名是手写体。磁贴圆角 3，选中的蓝黑实心配纸白手写字，没选中的白底细边，没开放的虚线边。
// 底部用一段胶带贴着一张小票条，写上一场同类高峰的结果。
import { STR } from '../content/strings.zh.ts';
import { actions, boardOpen, pickingDistrict } from './state.ts';
import type { BoardCard, BoardColumn, BoardView } from './board.ts';
import type { ForecastInfo } from './forecast.ts';
import { ForecastButton } from './forecast-panel.tsx';
import { paperImage } from './paper.ts';
import { MarkCircle, MarkUnderline, PanelClose, Sheet } from './sheets.tsx';
import type { UiData } from './view-model.ts';

/** 小票条的文字是一句话，几段之间隔着全角空格。第一段（昨日的高峰）写一行，后面几段合在第二行，全角空格留在页面里但不占位置。 */
const SPLIT = String.fromCodePoint(0x3000);

function Picker({ board, info }: { board: BoardView; info: ForecastInfo | null }) {
  return (
    <div class="picker" data-part="picker">
      <div class="picker-prompt">{board.pickPrompt}</div>
      <div class="picker-choices">
        {board.picker.map((choice) => (
          <div key={choice.district} class="picker-choice">
            <button
              type="button"
              class={choice.selected ? 'word on' : 'word'}
              data-part={`pick-${choice.district}`}
              aria-pressed={choice.selected}
              onClick={() => actions.clickPickDistrict(choice.rule, board.shownPeak)}
            >
              {choice.name}
              {choice.selected ? <MarkCircle seed={70 + choice.district} /> : null}
            </button>
            <ForecastButton info={info} option={choice.forecast} host="board" part={`forecast-pick-${choice.district}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 一张磁贴：名称在贴上，说明和取舍在贴下面。没开放的画虚线框，说明的位置写开放的条件。
 * 数据员到岗之后，可直接切换的磁贴右边有「推演」按钮，推演把这一栏改成这张卡。
 */
function Magnet({ card, info }: { card: BoardCard; info: ForecastInfo | null }) {
  const cls = `magnet${card.selected ? ' on' : ''}${card.locked ? ' locked' : ''}`;
  const notesId = `strategy-notes-${card.key}`;
  return (
    <div class={card.wide ? 'magnet-wrap wide' : 'magnet-wrap'}>
      <div class={cls} data-part={`card-${card.key}`}>
        <button
          type="button"
          class="magnet-name"
          aria-describedby={notesId}
          aria-expanded={card.pick ? pickingDistrict.value : undefined}
          aria-pressed={card.pick || card.locked ? undefined : card.selected}
          onClick={() => actions.clickCard(card)}
        >
          {card.name}
        </button>
        <ForecastButton info={info} option={card.forecast} host="board" part={`forecast-board-${card.key}`} />
      </div>
      <div class="magnet-notes" id={notesId}>
        <div class={card.locked ? 'magnet-desc locked' : 'magnet-desc'}>{card.lockText ?? card.desc}</div>
        {card.locked ? null : <div class="magnet-cost" data-part={`cost-${card.key}`}>{card.cost}</div>}
      </div>
    </div>
  );
}

function Column({ column, board, index, info }: { column: BoardColumn; board: BoardView; index: number; info: ForecastInfo | null }) {
  return (
    <div class="board-col" data-part={`column-${column.key}`}>
      <div class="board-col-title">
        {column.title}
        <MarkUnderline seed={80 + index} />
      </div>
      {column.locked ? (
        <div class="magnet locked block-lock" data-part={`locked-${column.key}`}>
          {column.lockText}
        </div>
      ) : (
        <div class="cards">
          {column.cards.flatMap((card) => [
            <Magnet key={card.key} card={card} info={info} />,
            card.pick && pickingDistrict.value ? <Picker key={`${card.key}-picker`} board={board} info={info} /> : null,
          ])}
        </div>
      )}
    </div>
  );
}

/** 白板底部的小票条，一段胶带贴在上沿。 */
function BoardTicket({ text }: { text: string }) {
  const [first = '', ...rest] = text.split(SPLIT);
  return (
    <Sheet kind="slip" seed={51} depth={4} class="slip board-ticket" part="board-ticket">
      <span class="tape" style={{ backgroundImage: paperImage('tape', 68, 15, 0) }} />
      <span class="board-ticket-line">{first}</span>
      {rest.length === 0 ? null : (
        <>
          <span class="gap">{SPLIT}</span>
          <span class="board-ticket-line">{rest.join(SPLIT)}</span>
        </>
      )}
    </Sheet>
  );
}

function PeakTabs({ tabs }: { tabs: BoardView['tabs'] }) {
  if (tabs === null) return null;
  return (
    <div class="board-tabs" data-part="board-tabs">
      {tabs.map((tab) => (
        <button key={tab.peak} type="button" class={tab.on ? 'word on' : 'word'} data-part={`board-tab-${tab.peak}`}
          aria-pressed={tab.on} onClick={() => actions.clickBoardTab(tab.peak)}>
          {tab.name}
          {tab.on ? <MarkCircle seed={90} /> : null}
        </button>
      ))}
    </div>
  );
}

export function BoardPanel({ d, career }: { d: UiData; career: boolean }) {
  const board = d.board;
  if (board === null) return null;
  // 收起用按钮，展开用容器。换外壳时让纸面的尺寸监听接到新元素上。
  if (!boardOpen.value) {
    if (career) return null;
    return (
      <div class="corner rm">
        <Sheet key="collapsed" button kind="board" seed={41} class="block board collapsed" part="board" attrs={{ 'data-state': 'collapsed', 'aria-expanded': 'false' }} onClick={actions.clickBoard}>
          <span class="board-collapsed-head">
            <span class="board-title" data-part="board-title">{board.title}</span>
            <span class="board-open-hint" data-part="board-open-hint">{STR.hud.openPanel}</span>
          </span>
          <span class="board-sub" data-part="board-sub">
            {board.sub}
          </span>
          {board.picked.map((name) => (
            <span key={name} class="board-picked">
              {name}
            </span>
          ))}
        </Sheet>
      </div>
    );
  }
  return (
    <div class="corner rm open">
      <Sheet key="expanded" kind="board" seed={41} class="block board expanded" part="board" attrs={{ 'data-state': 'expanded' }}>
        <div class="board-head">
          {career ? <strong class="board-title" data-part="board-title">{STR.dispatchPlan.manualTab}</strong> : (
            <button type="button" class="board-title clickable" data-part="board-title" aria-expanded="true" onClick={actions.clickBoard}>
              {board.title}
            </button>
          )}
          {career ? null : <PeakTabs tabs={board.tabs} />}
          {career && d.dispatcher !== null ? <button type="button" class="business-action" data-part="board-dispatcher"
            onClick={() => actions.openDispatchSettings('plan')}>{STR.dispatchPlan.planTab}</button> : null}
          <PanelClose inline part="board-close" onClose={actions.clickBoard} />
        </div>
        {career ? <PeakTabs tabs={board.tabs} /> : null}
        {board.columns.map((column, index) => (
          <Column key={column.key} column={column} board={board} index={index} info={d.forecast} />
        ))}
        <BoardTicket text={board.ticket} />
      </Sheet>
    </div>
  );
}
