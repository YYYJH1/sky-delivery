// 数据员的推演在界面上的两样东西：入口处的「推演」按钮，和点了之后打开的推演单。
// 在配送数据打开推演按钮后，可以从改装单、站点小卡和调度策略中比较方案。
// 推演单是一张纸条：标题、结论、每套订单序列一个记号（更好是实心的向上三角，更差是空心的向下三角，持平是一小段横线，
// 一行最多 MARKS_PER_ROW 个，套数多时排成几行，纸条的宽度不变），更好和更差的次数，准时订单一行，收入一行，
// 最后一行小字写统计范围。
// 推演单贴在按钮所在的物件旁边，不压住改装单、站点小卡、调度台和别的纸条，贴的办法与便签相同（note-panels.tsx）。
// 用收起按钮、点击纸面、右键或 Esc 收起。部件只读 state.ts 里的界面数据，点击交给 actions。文字全部取自词表。
import { useLayoutEffect, useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.zh.ts';
import { MARKS_PER_ROW, forecastButton, forecastOptionName, markRows } from './forecast.ts';
import type { ForecastInfo, ForecastMark, ForecastPlan, ForecastSheetState } from './forecast.ts';
import type { Rect } from './map-layout.ts';
import { hudRects } from './note-panels.tsx';
import { usePaper } from './paper-use.ts';
import { PanelClose } from './sheets.tsx';
import { actions, cityTravel, forecastOptionsVisible, forecastSheet, windowView } from './state.ts';
import type { WindowView } from './state.ts';
import { placeTip } from './tip-anchor.ts';
import type { UiData } from './view-model.ts';

/**
 * 一个「推演」按钮。option 为 null（这个入口没有可推演的选项）或数据员没到岗（info 为 null）时不画。
 * 推演进行中所有按钮都写「推演中」，不能再点。次数用完时按钮变淡，点了提示推演次数不足。
 * 点击不再往外传，免得同时点中按钮所在的那一行（买东西、换卡）。host 是推演单要贴在哪个物件旁边。
 */
export function ForecastButton({ info, option, host, part }: { info: ForecastInfo | null; option: ForecastPlan | null; host: string; part: string }) {
  if (!forecastOptionsVisible.value) return null;
  const busy = forecastSheet.value?.view.phase === 'running';
  const view = forecastButton(info, option, busy);
  if (view === null || option === null) return null;
  const cls = `forecast-btn${view.dim ? ' dim' : ''}${view.busy ? ' busy' : ''}`;
  const optionName = forecastOptionName(option, cityTravel.value.current);
  return (
    <button
      type="button"
      class={cls}
      data-part={part}
      aria-label={fmt(STR.hud.forecast.title, { option: optionName })}
      title={fmt(STR.hud.forecast.hint, { option: optionName })}
      disabled={view.busy}
      onClick={(event) => {
        event.stopPropagation();
        actions.clickForecast(option, host);
      }}
    >
      {view.text}
    </button>
  );
}

// ---- 推演单 ----

/** 记号的间隔（列距）和高度（也是行距），设计像素。 */
const MARK_STEP = 18;
const MARK_HEIGHT = 18;

/** 一个记号的路径，cx 是它的中心。更好是向上的三角，更差是向下的三角，持平是一小段横线。 */
function markPath(mark: ForecastMark, cx: number): string {
  switch (mark) {
    case 'better':
      return `M${cx - 6},14 L${cx},3 L${cx + 6},14 Z`;
    case 'worse':
      return `M${cx - 6},4 L${cx + 6},4 L${cx},15 Z`;
    case 'tie':
      return `M${cx - 5},9 L${cx + 5},9`;
  }
}

/**
 * 每套订单序列一个记号。一行最多 MARKS_PER_ROW 个，套数多时排成几行，次序从左到右、从上到下，每一行是一个 g，行距等于记号的高度。
 * 形状和填充不同，不靠颜色区分。
 */
function Marks({ marks }: { marks: readonly ForecastMark[] }) {
  const rows = markRows(marks);
  const width = Math.min(marks.length, MARKS_PER_ROW) * MARK_STEP;
  const height = rows.length * MARK_HEIGHT;
  return (
    <svg class="forecast-marks" data-part="forecast-marks" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {rows.map((row, r) => (
        <g key={r} data-row={r} transform={`translate(0 ${r * MARK_HEIGHT})`}>
          {row.map((mark, i) => (
            <path key={i} class={`mk ${mark}`} data-mark={mark} d={markPath(mark, i * MARK_STEP + MARK_STEP / 2)} />
          ))}
        </g>
      ))}
    </svg>
  );
}

function SheetBody({ state }: { state: ForecastSheetState }) {
  const v = state.view;
  return (
    <>
      <div class="forecast-heading">
        <div class="forecast-title" data-part="forecast-title">{v.title}</div>
        <PanelClose part="forecast-close" onClose={actions.closeForecast} inline />
      </div>
      {v.phase === 'running' ? (
        <div class="forecast-line" data-part="forecast-running">
          {v.running}
        </div>
      ) : null}
      {v.phase === 'failed' ? (
        <div class="forecast-line" data-part="forecast-failed">
          {v.failed}
        </div>
      ) : null}
      {v.phase === 'done' ? (
        <>
          <div class="forecast-verdict" data-part="forecast-verdict">{v.verdict}</div>
          <Marks marks={v.marks} />
          <div class="forecast-line" data-part="forecast-tally">
            {v.tally}
          </div>
          <div class="forecast-line" data-part="forecast-ontime">
            {v.onTime}
          </div>
          <div class="forecast-line" data-part="forecast-revenue">
            {v.revenue}
          </div>
          {v.incomeNote === null ? null : (
            <div class="forecast-scope" data-part="forecast-income-note">{v.incomeNote}</div>
          )}
          {v.districts.length === 0 ? null : (
            <div class="forecast-districts" data-part="forecast-districts">
              <div class="forecast-district-title">{STR.hud.forecast.districtTitle}</div>
              {v.districts.map(({ district, text }) => <div key={district} data-part={`forecast-district-${district}`}>{text}</div>)}
            </div>
          )}
          <div class="forecast-scope" data-part="forecast-scope">
            {v.scope}
          </div>
          {v.canApply ? (
            <button
              type="button"
              class="forecast-btn forecast-apply"
              data-part="forecast-apply"
              onClick={(event) => {
                event.stopPropagation();
                actions.applyForecast(state.id);
              }}
            >
              {STR.hud.forecast.apply}
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** 推演单在窗口里的位置，左上角。 */
interface Place {
  readonly left: number;
  readonly top: number;
}

const FORECAST_RINGS = [24, 48, 90, 144, 220, 324, 480, 680];

/**
 * 推演单现在该在哪里：贴在按钮所在的物件旁边，不压页面上别的纸条、小票、白板、价签和小卡（包括按钮所在的那个物件）。
 * 那个物件不在页面上时（关掉了改装单或取消了选中的站），贴在日程纸条旁边。位置夹在窗口里。
 */
function placeSheet(el: HTMLElement, host: string | null, view: WindowView): Place | null {
  const hud = el.parentElement;
  if (hud === null) return null;
  const origin = hud.getBoundingClientRect();
  const s = view.scale;
  const w = el.offsetWidth * s;
  const h = el.offsetHeight * s;
  if (w <= 0 || h <= 0) return null;
  const target = (host === null ? null : hud.querySelector(`[data-part="${host}"]`)) ?? hud.querySelector('[data-part="schedule"]');
  if (target === null) return { left: Math.max(12, (view.width - w) / 2), top: 110 * s };
  const r = target.getBoundingClientRect();
  const anchor: Rect = { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height };
  const bounds: Rect = { x: 12, y: 12, w: view.width - 24, h: view.height - 24 };
  // 纸条的投影在框外面，留出这一圈再挑位置
  const grow = 8 * s;
  // 改装单旁边已有一张站点卡时，推演单继续向外找空位。
  const p = placeTip(w + grow, h + grow, anchor, hudRects(hud, origin, [el]), [], bounds, 10, FORECAST_RINGS);
  return { left: p.left, top: p.top };
}

function ForecastPaper({ sheet }: { sheet: ForecastSheetState; d: UiData }) {
  const view = windowView.value;
  const paper = usePaper<HTMLDivElement>('strip', 32);
  const [place, setPlace] = useState<Place | null>(null);
  // 每次渲染之后重新量：改装单、小卡、调度台变了大小或位置，推演单跟着让开
  useLayoutEffect(() => {
    const el = paper.ref.current;
    if (el === null) return;
    const next = placeSheet(el, sheet.host, view);
    setPlace((prev) => (prev !== null && next !== null && prev.left === next.left && prev.top === next.top ? prev : next));
  });
  const style: Record<string, string> = {
    ...paper.style,
    left: `${place === null ? 0 : place.left}px`,
    top: `${place === null ? 0 : place.top}px`,
    transform: `scale(${view.scale})`,
    visibility: place === null ? 'hidden' : 'visible',
  };
  return (
    <div class="block paper forecast sheet" data-part="forecast" data-phase={sheet.view.phase} ref={paper.ref} style={style} onClick={actions.closeForecast}>
      <SheetBody state={sheet} />
    </div>
  );
}

/**
 * 开着的推演单。界面数据 d（每秒最多更新十次）也作为属性传进去：它每次都是新的，推演单就每次都重新量一遍位置，
 * 买了东西、小卡变高、调度台展开之后它会让开。
 */
export function ForecastSheet({ d }: { d: UiData }) {
  const sheet = forecastSheet.value;
  if (sheet === null) return null;
  return <ForecastPaper key={sheet.id} sheet={sheet} d={d} />;
}
