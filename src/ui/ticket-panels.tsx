// 高峰小结用固定标题和操作区，依次显示本场结果、片区目标和两个口径的用时。日结沿用点阵字长小票。
// 高峰小结生成时从右侧送出，只露出标题和时段，不打断游戏。点一下展开并暂停，「继续」恢复，十几秒不点就收起，
// 收起之后右边缘留一个小标签，日结出现之前都可以再点开。日结一出现就展开，游戏照常走，点「继续」收起。
// 高峰小结比窗口高时内容滚动，底部的操作固定在小票下沿。部件只读 state.ts 里的界面数据，点击交给 actions。
// 小结底部的「看这场的航线」收起小结，在地图上叠这场高峰的航线，地图上方的回放条（RouteReplayStrip）在这里，游戏照常走。
import { Fragment } from 'preact';
import { STR } from '../content/strings.ts';
import { MarkCircle, PanelClose, Sheet } from './sheets.tsx';
import { actions, boardOpen, dayEndOpen, demoEnd, dispatcherOpen, firstShiftOffer, lunchOffer, mapFailed, routeClock, routeStrip, summaryPhase } from './state.ts';
import { sentenceLines } from './tickets.ts';
import type { CompareBlock, FleetBlock, RecordNote, RewardView, SummaryDistrictLine, TicketRow } from './tickets.ts';
import type { UiData } from './view-model.ts';

/**
 * 名称和数，一行一个。高峰小结里纪录的小字写在数的后面，有一行带纪录时所有行都留出放它的一列，数还是对齐的。
 * 日结小票窄（below），数后面放不下能看清的字，纪录和说明各自另起一行，和正文一样大。
 */
function Rows({ rows, below = false }: { rows: readonly TicketRow[]; below?: boolean }) {
  const withRecord = !below && rows.some((r) => r.record !== null);
  return (
    <>
      {rows.map((r) => (
        <Fragment key={r.label}>
          <div class={`trow${r.indent ? ' indent' : ''}${withRecord ? ' rec' : ''}`}>
            <span>{r.label}</span>
            <span class="tval">{r.value}</span>
            {withRecord ? <RecordText note={r.record} /> : null}
          </div>
          {r.note === undefined ? null : <div class="tnote" data-part="row-note">{r.note}</div>}
          {below && r.record !== null ? <div class="tnote under-value"><RecordText note={r.record} /></div> : null}
        </Fragment>
      ))}
    </>
  );
}

/** 数后面的纪录。新破的纪录加下划线。 */
function RecordText({ note }: { note: RecordNote | null }) {
  if (note === null) return <span class="record" />;
  return (
    <span class={note.fresh ? 'record fresh' : 'record'} data-part={note.fresh ? 'record-new' : 'record-best'}>
      {note.text}
    </span>
  );
}

function Sep() {
  return <div class="sep" />;
}

function DistrictLines({ lines, part }: { lines: readonly SummaryDistrictLine[]; part: string }) {
  return (
    <>
      {lines.map((line) => (
        <div key={line.name} class="dblock" data-part={`${part}-${line.name}`}>
          <div class="drow">
            <span class="dname">{line.name}</span>
            {line.noOrders ? (
              <span class="dpct none">{line.pct}</span>
            ) : (
              <>
                <span class="dpct">{line.pct}</span>
                <span class="dgoal">{line.goal}</span>
                {line.mark === null ? null : (
                  <span class={line.mark.met ? 'dmark met' : 'dmark missed'}>
                    {line.mark.text}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

/** 与开局策略的对照：开局策略下的结果，比它多准时或少准时几单，各片区一行。 */
function Compare({ block }: { block: CompareBlock }) {
  return (
    <div class="review-compare" data-part="summary-compare">
      <div class="dgoal">{block.cards}</div>
      <div>{block.row}</div>
      <div class="gain-row">
        <span data-part="summary-gain">{block.gain}</span>
        {block.record === null ? null : (
          <span class={block.record.fresh ? 'record fresh' : 'record'} data-part={block.record.fresh ? 'record-new' : 'record-best'}>
            {block.record.text}
          </span>
        )}
      </div>
      <DistrictLines lines={block.districts} part="compare-district" />
    </div>
  );
}

/** 拼成横杠的一段：单均耗时构成的四段和机队时间构成的五段都用它。longest 为真时是最长的一段，画圈。 */
interface BarItem {
  readonly id: string;
  readonly text: string;
  /** 这一段占的百分数，各段加起来是 100。横杠按它分宽度。 */
  readonly share: number;
  readonly longest: boolean;
}

/** 一段用哪种密度：实心，竖线密，竖线疏，点，空白（只有外框）。 */
type Fill = 'ink' | 'dense' | 'sparse' | 'dots' | 'blank';

/**
 * 单均耗时构成：等无人机实心，起降排队竖线密，等出餐竖线疏，在途是点。
 * 机队时间构成：载货飞行实心，空载飞行竖线密，作业竖线疏，排队是点，停放空白。
 */
const FILL_OF: Readonly<Record<string, Fill>> = {
  waitDrone: 'ink',
  waitGate: 'dense',
  waitPrep: 'sparse',
  road: 'dots',
  loaded: 'ink',
  empty: 'dense',
  work: 'sparse',
  queue: 'dots',
  parked: 'blank',
};

/** 拼成的横杠的宽高，宽度按百分数分。 */
const BAR_WIDTH = 356;
const BAR_HEIGHT = 12;

/** prefix 是这条横杠里密度图案的名字前缀：同一页里有几条横杠时，各用各的图案名，不重名。 */
function SegmentBar({ items, prefix, part }: { items: readonly BarItem[]; prefix: string; part: string }) {
  let x = 0;
  const pattern = (name: string): string => `${prefix}-${name}`;
  return (
    <svg class="segbar" data-part={part} width="100%" viewBox={`0 0 ${BAR_WIDTH} ${BAR_HEIGHT}`}>
      <defs>
        <pattern id={pattern('dense')} width="4" height="4" patternUnits="userSpaceOnUse">
          <rect class="ink" width="2" height="4" />
        </pattern>
        <pattern id={pattern('sparse')} width="4" height="4" patternUnits="userSpaceOnUse">
          <rect class="ink" width="1" height="4" />
        </pattern>
        <pattern id={pattern('dots')} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle class="ink" cx="2" cy="2" r="0.9" />
        </pattern>
      </defs>
      {items.map((item) => {
        const width = (item.share * BAR_WIDTH) / 100;
        const left = x;
        x += width;
        const fill = FILL_OF[item.id] ?? 'blank';
        if (fill === 'blank') return null;
        return fill === 'ink' ? (
          <rect key={item.id} class="ink" x={left} y="0" width={width} height={BAR_HEIGHT} />
        ) : (
          <rect key={item.id} x={left} y="0" width={width} height={BAR_HEIGHT} fill={`url(#${pattern(fill)})`} />
        );
      })}
      <rect class="frame" x="0.5" y="0.5" width={BAR_WIDTH - 1} height={BAR_HEIGHT - 1} />
    </svg>
  );
}

/**
 * 几段时间：上面是各段的文字，两列排，下面是拼成的横杠。part 是 data-part 的前缀，
 * 每段叫「前缀-段名」，横杠叫「前缀-bar」。marks 为假时不给最长的一段画圈（站点小卡里不画红圈）。
 */
export function Segments({ items, prefix, part, marks = true }: { items: readonly BarItem[]; prefix: string; part: string; marks?: boolean }) {
  return (
    <>
      <div class="segs">
        {items.map((item) => (
          <span key={item.id} class={marks && item.longest ? 'seg longest' : 'seg'} data-part={`${part}-${item.id}`}>
            {item.text}
            {marks && item.longest ? <MarkCircle red seed={110} /> : null}
          </span>
        ))}
      </div>
      <SegmentBar items={items} prefix={prefix} part={`${part}-bar`} />
    </>
  );
}

/**
 * 机队时间构成的五段文字和拼成的横杠（标题由调用的地方写）。小结和站点小卡各用各的前缀和部件名，
 * 两处同时在页面上时图案名不重名，测试也分得清。
 */
export function FleetSegments({ block, marks, prefix, part }: { block: FleetBlock; marks: boolean; prefix: string; part: string }) {
  return <Segments items={block.items} prefix={prefix} part={part} marks={marks} />;
}

/** 两组用时各自注明范围。最长的项目加粗。 */
function ReviewShares({ items, part, explain }: { items: readonly BarItem[]; part: string; explain: string }) {
  return (
    <>
      <p class="review-hint">{explain}</p>
      <div class="review-shares">
        {items.map((item) => (
          <div key={item.id} class={item.longest ? 'review-share longest' : 'review-share'} data-part={`${part}-${item.id}`}>{item.text}</div>
        ))}
      </div>
    </>
  );
}

function ticketCorner(): string {
  if (dispatcherOpen.value) return 'corner rt beside-dispatcher';
  return boardOpen.value ? 'corner rt beside' : 'corner rt';
}

export function SummaryTicket({ d }: { d: UiData }) {
  const s = d.summary;
  if (s === null) return null;
  const phase = summaryPhase.value;
  const corner = ticketCorner();
  if (phase === 'closed') {
    return (
      <div class={corner}>
        <Sheet
          key="summary-tab"
          kind="slip"
          seed={63}
          depth={4}
          class="block slip ticket-tab"
          part="summary-tab"
          button
          onClick={() => actions.clickSummary()}
        >
          {s.title}
        </Sheet>
      </div>
    );
  }
  if (phase === 'peek') {
    return (
      <div class={corner}>
        <Sheet key="summary-peek" kind="slip" seed={62} depth={4} class="block slip ticket-peek" part="summary-peek" button onClick={actions.clickSummary}>
          <span class="ticket-title">{s.title}</span>
          <span class="ticket-sub">{s.period}</span>
          <span class="ticket-open" data-part="summary-peek-open">{STR.summary.open}</span>
        </Sheet>
      </div>
    );
  }
  return (
    <div class={corner}>
      <Sheet key="summary-full" kind="slip" seed={61} depth={5} class="block long-ticket scrolls peak-review" part="summary" attrs={{ role: 'region', 'aria-labelledby': 'summary-heading' }}>
        <div class="panel-heading review-heading">
          <div>
            <h2 id="summary-heading" data-part="summary-title">{s.title}</h2>
            <div class="review-hint">{s.period}</div>
          </div>
          <PanelClose inline part="summary-close" onClose={actions.clickSummaryContinue} />
        </div>
        <div class="ticket-scroll" data-part="summary-scroll" tabIndex={0} aria-label={s.title}>
          <Rows rows={s.rows} />
          {s.night ? <section class="review-section" data-part="summary-night">
            <h3>{STR.summary.night.title}</h3>
            {s.night.map(line => <div key={line}>{line}</div>)}
            <p class="review-hint">{STR.summary.night.hint}</p>
          </section> : null}
          {s.bay ? <section class="review-section" data-part="summary-bay">
            <h3>{STR.summary.bay.title}</h3>
            {s.bay.map(line => <div key={line}>{line}</div>)}
          </section> : null}
          {s.campus ? <section class="review-section" data-part="summary-campus">
            <h3>{STR.summary.campus.title}</h3>
            {s.campus.map(line => <div key={line}>{line}</div>)}
          </section> : null}
          <section class="review-section">
            <h3>{s.districtHeader}</h3>
            <p class="review-hint">{STR.summary.districtExplain}</p>
            <DistrictLines lines={s.districts} part="summary-district" />
            {s.cleared === null ? null : <div class="review-cleared" data-part="summary-cleared">{s.cleared}</div>}
            {s.streak === null ? null : <div class="review-hint" data-part="summary-streak">{s.streak}</div>}
          </section>
          <div class="review-notes" data-part="summary-sentences">
            {s.sentences.map((line) => <p key={line}>{line}</p>)}
          </div>
          {s.segments === null ? null : (
            <section class="review-section" data-part="summary-order-time">
              <h3>{s.timeHeader}</h3>
              <ReviewShares items={s.segments} part="segment" explain={STR.summary.timeExplain} />
            </section>
          )}
          {s.fleet === null ? null : (
            <section class="review-section" data-part="summary-fleet">
              <h3 data-part="summary-fleet-header">{s.fleet.header}</h3>
              <ReviewShares items={s.fleet.items} part="fleet" explain={STR.summary.fleetExplain} />
            </section>
          )}
          {s.compare === null ? null : (
            <details class="review-section" data-part="summary-compare-toggle">
              <summary>{s.compare.header}</summary>
              <Compare block={s.compare} />
            </details>
          )}
        </div>
        <div class="actions">
          {s.openRoutes === null || mapFailed.value ? null : (
            <button type="button" data-part="summary-routes" onClick={() => actions.openRoutes(s.index)}>
              {s.openRoutes}
            </button>
          )}
          {s.openBoard === null ? null : (
            <button type="button" data-part="summary-board" onClick={actions.clickSummaryBoard}>
              {s.openBoard}
            </button>
          )}
          <button type="button" class="primary" data-part="summary-continue" onClick={actions.clickSummaryContinue}>
            {s.next}
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/** 回放条量出了大小：把高度写进 --replay-height，单位是布局像素。样式表里加上它，算出上方正中那一列纸条的下沿。 */
function markReplayHeight(size: { readonly h: number }): void {
  document.getElementById('hud')?.style.setProperty('--replay-height', `${size.h}px`);
}

/**
 * 航线回放条：地图上叠着一场高峰的航线时，贴在日程纸条下面，和它放在上方正中的同一列里（Schedule 的 children），
 * 所以总在纸条实际的底边下面，纸条下面有没有预告行都不压。上一行是标题、画到的游戏时刻、「重放」和「收起」，
 * 下一行是各站的趟数和单数，站名前的色块是这座站的航线的颜色，末尾一句图例。回看时游戏照常走，所以这条纸只占上方正中，不压右边的小票。
 * 派单设置开着时，分时预案和让到左边的小票、标签在这条纸的下面，按它的高度往下让。
 */
export function RouteReplayStrip() {
  const view = routeStrip.value;
  if (view === null) return null;
  return (
    <Sheet kind="strip" seed={65} class="block paper route-strip" part="route-replay" onSize={markReplayHeight} attrs={{ role: 'region', 'aria-label': view.title }}>
      <div class="route-head">
        <strong class="route-title" data-part="route-title">{view.title}</strong>
        <span class="route-clock" data-part="route-clock">{routeClock.value}</span>
        <button type="button" class="business-action" data-part="route-restart" onClick={actions.replayRoutes}>{STR.routes.replay}</button>
        <button type="button" class="business-action" data-part="route-close" onClick={actions.closeRoutes}>{STR.routes.close}</button>
      </div>
      <div class="route-stations" data-part="route-stations">
        {view.stations.map((row, i) => (
          <span key={row.text} class="route-station" data-part={`route-station-${i}`}>
            <i class="route-swatch" style={{ background: row.color }} aria-hidden="true" />
            {row.text}
          </span>
        ))}
        <span class="route-legend" data-part="route-legend">{view.legend}</span>
      </div>
    </Sheet>
  );
}

/**
 * 日结小票下面的两张奖励卡：每张是一张便签，点一下选中，选中的一张圈上名称，写「已选」，没挑过时第一张写「预选」。
 * 午高峰开始之后奖励已经生效，卡不能再点，只留选中的标记。
 */
function RewardCards({ reward }: { reward: RewardView }) {
  return (
    <section class="reward" data-part="dayend-reward">
      <h3 class="reward-heading">{reward.heading}</h3>
      <p class="reward-hint" data-part="dayend-reward-hint">{reward.hint}</p>
      {reward.cards.map((card, index) => {
        const chosen = index === reward.selected;
        const mark = chosen ? (reward.picked ? STR.dayEnd.reward.chosen : STR.dayEnd.reward.defaulted) : null;
        return (
          <Sheet
            key={card.kind}
            kind="sticky"
            seed={140 + index}
            class={chosen ? 'reward-card chosen' : 'reward-card'}
            part={`dayend-reward-${card.kind}`}
            button
            disabled={reward.locked}
            onClick={() => actions.clickRewardCard(index)}
            attrs={{ 'aria-pressed': chosen ? 'true' : 'false' }}
          >
            <span class="reward-name">
              {card.name}
              {chosen ? <MarkCircle seed={120 + index} /> : null}
            </span>
            <span class="reward-effect">{card.effect}</span>
            <span class="reward-when">{card.when}</span>
            {mark === null ? null : <span class="reward-mark" data-part="dayend-reward-mark">{mark}</span>}
          </Sheet>
        );
      })}
      {reward.note === null ? null : <p class="reward-note" data-part="dayend-reward-note">{reward.note}</p>}
    </section>
  );
}

export function DayEndTicket({ d }: { d: UiData }) {
  const e = d.dayEnd;
  if (!dayEndOpen.value || e === null) return null;
  // 试玩版最后一次日结的小票收起之后就是结束页，看不到写字楼区的纸条，所以不给「查看写字楼区」，说明照写。
  // 这时午餐练习的按钮也不因为写字楼区要查看而让开
  const last = demoEnd.value !== null;
  return (
    <div class={ticketCorner()}>
      <Sheet kind="slip" seed={61} depth={5} class="block slip long-ticket scrolls" part="dayend">
        <PanelClose part="day-end-close" onClose={actions.clickDayEndContinue} />
        <div class="ticket-scroll" data-part="dayend-scroll">
          <div class="ticket-title" data-part="dayend-title">
            {e.title}
          </div>
          {e.anniversary ? <div class="ticket-sub anniversary" data-part="dayend-anniversary">{e.anniversary}</div>
            : <div class="ticket-sub">{e.day}</div>}
          <Sep />
          <Rows rows={e.rows} below />
          <Sep />
          <div class="sentences" data-part="dayend-lines">
            {e.lines.map((line) => (
              <div key={line}>{line}</div>
            ))}
            {e.officeReview === null ? null : (
              <div data-part="dayend-office-review">
                {e.officeReview.reasons.map((reason) => <div key={reason}>{reason}</div>)}
              </div>
            )}
          </div>
          {lunchOffer.value && !e.officeReview && d.mealProgress ? (
            <div class="sentences" data-part="dayend-meal-progress">{d.mealProgress}</div>
          ) : null}
          {e.business.length === 0 ? null : (
            <>
              <Sep />
              <div class="sentences" data-part="dayend-business">
                {e.business.map((line) => <div key={line}>{line}</div>)}
              </div>
            </>
          )}
          {e.effects.length === 0 ? null : (
            // 效果记录接在星级的几行后面，同一段里，隔一点距离。每笔按句分行：名称一行，现在的数和不购买时的数一行
            <div class="sentences effects" data-part="dayend-effects">
              {e.effects.map((line) => (
                <div key={line} class="effect">
                  {sentenceLines(line).map((part) => (
                    <div key={part}>{part}</div>
                  ))}
                </div>
              ))}
            </div>
          )}
          {e.metrics.length === 0 ? null : (
            <>
              <Sep />
              <div class="sentences" data-part="dayend-metrics">
                {e.metrics.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            </>
          )}
          {e.reward === null ? null : (
            <>
              <Sep />
              <RewardCards reward={e.reward} />
            </>
          )}
        </div>
        <div class="actions">
          {e.officeReview === null || last ? null : (
            <button type="button" class="link" data-part="dayend-inspect-office" onClick={() => actions.clickDayEndInspectOffice()}>
              {e.officeReview.action}
            </button>
          )}
          {firstShiftOffer.value ? (
            <button type="button" class="link" data-part="dayend-first-shift" onClick={() => actions.clickDayEndFirstShift()}>
              {STR.challenge.firstShiftEntry}
            </button>
          ) : null}
          {lunchOffer.value && (!e.officeReview || last) ? (
            <button type="button" class="link" data-part="dayend-lunch" onClick={actions.openLunch}>{STR.challenge.lunch.title}</button>
          ) : null}
          <button type="button" class="link" data-part="dayend-continue" onClick={actions.clickDayEndContinue}>
            {e.next}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
