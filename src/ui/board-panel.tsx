// 调度台的白板。经营时从菜单和高峰小结打开，挑战时还会在右侧显示收起状态。
// 布局：每栏的磁贴排成两列，说明在磁贴下面，页签和标题在同一行。
// 部件只读 state.ts 里的界面数据，点击交给 actions。文字全部取自词表。
// 样式：白板白，铝框灰的边，圆角 6，标题和栏目名是手写体。磁贴圆角 3，选中的蓝黑实心配纸白手写字，没选中的白底细边，没开放的虚线边。
// 底部用一段胶带贴着一张小票条，写上一场同类高峰的结果。
// 每张磁贴上有「演示」按钮，点了翻到背面：磁贴下面多出一幅循环播放的小图，画这张卡的规则（card-demo.ts 的脚本，card-demo-draw.ts 的画法）。
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.zh.ts';
import { themeFor } from '../render/look.ts';
import { actions, boardOpen, pickingDistrict } from './state.ts';
import type { BoardCard, BoardColumn, BoardView } from './board.ts';
import type { ForecastInfo } from './forecast.ts';
import { ForecastButton } from './forecast-panel.tsx';
import { drawDemoFrame } from './card-demo-draw.ts';
import { DEMO_HEIGHT, DEMO_WIDTH, REDUCED_MOTION_QUERY, runDemo, toggleShown } from './card-demo.ts';
import { demoOf } from './card-demo-scripts.ts';
import type { DemoScript } from './card-demo.ts';
import './card-demo.css';
import { paperImage } from './paper.ts';
import { MarkCircle, MarkUnderline, PanelClose, Sheet } from './sheets.tsx';
import type { UiData } from './view-model.ts';

/** 小票条的文字是一句话，几段之间隔着全角空格。第一段（昨日的高峰）写一行，后面几段合在第二行，全角空格留在页面里但不占位置。 */
const SPLIT = String.fromCodePoint(0x3000);

/** 演示画在两倍分辨率的画布上，界面放大到两倍时仍然清楚。 */
const DEMO_RESOLUTION = 2;
/** 演示画面用白天的色板，和地图上的画法一致，不跟着昼夜变。字体名同地图。 */
const DEMO_THEME = themeFor('day');
const DEMO_FONTS = { hand: 'SkyHand', pixel: 'SkyPixel', serif: 'SkySerif' } as const;
/** 翻面时卡从侧面转到正面用的时间，毫秒。 */
const TURN_MS = 260;

/** 系统是否设置了减少动态效果。 */
function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** 减少动态效果的设置，设置变了跟着变。 */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = (): void => setReduced(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

/**
 * 背面的小图。只在翻到背面时才有这个部件，翻回正面或者白板收起，部件卸掉，帧循环随之停掉。
 * 减少动态效果时只画最后一帧，不请求任何帧。字体没载入完时先画一遍，载入完再画一遍。
 */
function DemoCanvas({ script, part }: { script: DemoScript; part: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (element === null || ctx === null || ctx === undefined) return undefined;
    ctx.setTransform(DEMO_RESOLUTION, 0, 0, DEMO_RESOLUTION, 0, 0);
    const run = runDemo(
      script,
      reduced,
      (frame) => drawDemoFrame(ctx, DEMO_THEME, script, frame, DEMO_FONTS),
      { schedule: (callback) => requestAnimationFrame(callback), cancel: (handle) => cancelAnimationFrame(handle) },
      performance.now(),
    );
    if (typeof document.fonts?.load === 'function') {
      Promise.all([document.fonts.load('12px SkyHand', '0123456789'), document.fonts.load('12px SkyPixel', '0123456789'), document.fonts.load('700 25px SkySerif', '12')])
        .then(run.redraw)
        .catch(() => undefined);
    }
    return run.stop;
  }, [script, reduced]);
  return <canvas ref={canvas} class="demo-canvas" data-part={part} width={DEMO_WIDTH * DEMO_RESOLUTION} height={DEMO_HEIGHT * DEMO_RESOLUTION} aria-hidden="true" />;
}

/**
 * 「演示」按钮，翻到这张卡的背面，再点翻回正面。用原生按钮：Tab 能拿到焦点，回车和空格由浏览器当作点击。
 * 游戏的按键处理遇到按钮上的空格不暂停（game.ts），所以空格在这里只翻卡。点击不再往外传，免得同时点中磁贴所在的那一行。
 */
function DemoToggle({ card, flipped, onFlip }: { card: BoardCard; flipped: boolean; onFlip: () => void }) {
  return (
    <button
      type="button"
      class={flipped ? 'demo-btn on' : 'demo-btn'}
      data-part={`demo-${card.key}`}
      aria-pressed={flipped}
      aria-label={fmt(STR.board.demoLabel, { card: card.name })}
      onClick={(event) => {
        event.stopPropagation();
        onFlip();
      }}
    >
      {STR.board.demo}
      {flipped ? <MarkCircle seed={95} /> : null}
    </button>
  );
}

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
 * 「演示」在磁贴上，在「推演」的左边。翻到背面：磁贴和说明之间多出一幅小图，说明和取舍仍然显示。
 * 翻面时整张卡从侧面转到正面，减少动态效果时直接换面。
 */
function Magnet({ card, info, flipped, onFlip }: { card: BoardCard; info: ForecastInfo | null; flipped: boolean; onFlip: () => void }) {
  const cls = `magnet${card.selected ? ' on' : ''}${card.locked ? ' locked' : ''}`;
  const notesId = `strategy-notes-${card.key}`;
  const script = demoOf(card.key);
  const wrap = useRef<HTMLDivElement>(null);
  const turned = useRef(flipped);
  useLayoutEffect(() => {
    if (turned.current === flipped) return;
    turned.current = flipped;
    if (reducedMotion()) return;
    wrap.current?.animate?.(
      [{ transform: 'perspective(520px) rotateY(86deg)' }, { transform: 'perspective(520px) rotateY(0deg)' }],
      { duration: TURN_MS, easing: 'ease-out' },
    );
  }, [flipped]);
  const wrapClass = `${card.wide ? 'magnet-wrap wide' : 'magnet-wrap'}${script === null ? '' : ' has-demo'}${flipped ? ' flipped' : ''}`;
  return (
    <div class={wrapClass} ref={wrap}>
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
        {script === null ? null : <DemoToggle card={card} flipped={flipped} onFlip={onFlip} />}
        <ForecastButton info={info} option={card.forecast} host="board" part={`forecast-board-${card.key}`} />
      </div>
      {flipped && script !== null ? (
        <div class="demo-back" data-part={`demo-back-${card.key}`} onClick={onFlip}>
          <DemoCanvas script={script} part={`demo-canvas-${card.key}`} />
        </div>
      ) : null}
      <div class="magnet-notes" id={notesId}>
        <div class={card.locked ? 'magnet-desc locked' : 'magnet-desc'}>{card.lockText ?? card.desc}</div>
        {card.locked ? null : <div class="magnet-cost" data-part={`cost-${card.key}`}>{card.cost}</div>}
      </div>
    </div>
  );
}

function Column({ column, board, index, info, shown, onShow }: { column: BoardColumn; board: BoardView; index: number; info: ForecastInfo | null; shown: string | null; onShow: (key: string) => void }) {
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
            <Magnet key={card.key} card={card} info={info} flipped={shown === card.key} onFlip={() => onShow(card.key)} />,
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

/**
 * 展开的白板。翻到背面的是哪一张卡记在这里：同一时间只翻一张，白板收起时整个部件卸掉，状态随之清空，
 * 再展开时每张卡都在正面。背面比正面高一幅小图，所以翻着的时候底部的小票条先收起，白板才不会长出窗口的下沿
 * （同时开着选片区的一行时，白板按 1920×1080 的设计尺寸排，不收起会超出 40 多个像素）。
 */
function ExpandedBoard({ d, board, career }: { d: UiData; board: BoardView; career: boolean }) {
  const [shown, setShown] = useState<string | null>(null);
  const onShow = (key: string): void => setShown((current) => toggleShown(current, key));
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
          <Column key={column.key} column={column} board={board} index={index} info={d.forecast} shown={shown} onShow={onShow} />
        ))}
        {shown === null ? <BoardTicket text={board.ticket} /> : null}
      </Sheet>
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
  return <ExpandedBoard d={d} board={board} career={career} />;
}
