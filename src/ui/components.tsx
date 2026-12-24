// 常驻界面的部件：小票（高峰进行中下面跟着各片区的结果）、日程纸条（时间轴下面有运力占用带）、速度纸条、价签、改装面板、站点小卡、系统提示、菜单。
// 标题画面开着时只画标题画面和从它打开的面板（TitleLayer），试玩版的结束页同样只画它自己和从它打开的面板（DemoEndLayer）。
// 片区纸条、便签、地图上的开通价签、结局在 note-panels.tsx，调度台在 board-panel.tsx，高峰小结和日结在 ticket-panels.tsx，
// 数据员的「推演」按钮和推演单在 forecast-panel.tsx。
// 部件只读 state.ts 里的界面数据和界面状态，点击交给 actions，不碰游戏状态。文字全部取自词表。
// 物件是纸做的：小票是点阵字加锯齿的下沿，纸条是纸白底加蓝黑细边，价签切角打孔，都配一张代码画的背景图（Sheet）。
import { Fragment } from 'preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { BASE_COLORS } from '../content/palette.ts';
import { ROOF_ART } from '../content/roof-art.ts';
import { STR, fmt, peakName, reasonText, stationNumeral } from '../content/strings.ts';
import { BoardPanel } from './board-panel.tsx';
import { BusinessPanel } from './business-panel.tsx';
import { ChallengePanel } from './challenge-panel.tsx';
import { eastTrainsBuyLines, eastTrainsTagStation } from './challenge-east-trains.ts';
import { GroundBuildMode, GroundCardView, GroundNodeTags } from './ground-panels.tsx';
import { TransferBuildMode, TransferCardView, TransferSpotTags } from './transfer-panels.tsx';
import { twinFerriesTagStation, twinFerriesTags } from './challenge-twin-ferries.ts';
import { challengeIds } from './challenge-mode.ts';
import { CreditsPanel } from './credits-panel.tsx';
import { airspaceLabel } from './daily-airspace.ts';
import { DemoEndScreen } from './demo-end-screen.tsx';
import { DistrictActivitiesPanel } from './district-activities-panel.tsx';
import { DispatcherPanel } from './dispatcher-panel.tsx';
import { clauses } from './card.ts';
import type { BuyLine, StationRecent } from './card.ts';
import { chargesText, upgradeForecast } from './forecast.ts';
import type { ForecastInfo } from './forecast.ts';
import { ForecastButton, ForecastSheet } from './forecast-panel.tsx';
import { HandbookPanel } from './handbook-panel.tsx';
import { TOAST_BOTTOM, cardPlacement, toastPlacement } from './map-layout.ts';
import type { Rect, ToastPlace } from './map-layout.ts';
import { MapPicker } from './map-picker.tsx';
import { DistrictNote, EndingNote, OpenTags, TipNote, useCardHold, useNoteBox } from './note-panels.tsx';
import { OperatingWeekPanel } from './operating-week-panel.tsx';
import { ProcurementPanel } from './procurement-panel.tsx';
import { SavePanel } from './save-panel.tsx';
import { PEAK_BANDS, TICK_MARKS, airspaceNamePlace, centeredNameSpan, clockText, dayFraction, lowerNameLefts, peakClockRange } from './schedule.ts';
import type { LowerName, PeakKey } from './schedule.ts';
import { SettingsPanel } from './settings-panel.tsx';
import { StripHud } from './strip-panel.tsx';
import { shiftRecordRows } from './shift-records.ts';
import { MarkUnderline, PanelClose, Sheet, TagText } from './sheets.tsx';
import { TitleScreen } from './title-screen.tsx';
import { TutorialGuide } from './tutorial-panel.tsx';
import {
  actions,
  airspaceMap,
  anchor,
  blocked,
  buildKind,
  buildMode,
  cityTravel,
  padBundle,
  padFleetSize,
  businessOpen,
  challengePanel,
  challengeRecords,
  creditsOpen,
  dayEndOpen,
  demoEnd,
  dispatcherOpen,
  dockAvailable,
  forecastOptionsVisible,
  forecastReviewAvailable,
  guideOpen,
  handbookOpen,
  mapFailed,
  mapFocus,
  mapPickerOpen,
  menuOpen,
  miniWindowAvailable,
  operatingWeekOpen,
  orderSetRecords,
  procurementOpen,
  roofForecast,
  roofLabels,
  run,
  savePanel,
  serviceOpen,
  selected,
  settingsOpen,
  titleOpen,
  toast,
  tooltip,
  uiData,
  upgradesOpen,
  windowView,
} from './state.ts';
import type { StationAnchor } from './state.ts';
import type { UpgradeItem } from './tags.ts';
import { DayEndTicket, FleetSegments, RouteReplayStrip, SummaryTicket } from './ticket-panels.tsx';
import { refundLine, upgradeRows } from './view-model.ts';
import type { StationCard, UiData } from './view-model.ts';
import { ValleyNightNodes } from './valley-night-map.tsx';

// ---- 左上：小票，高峰进行中它下面是各片区的结果和这一场的目标 ----
// 小票的文字是一句话，几段之间隔着全角空格。这里按全角空格拆成几行：标签、金额（36 像素的大字）、今日收入。
// 全角空格仍然留在页面里（.gap，不占位置），所以整张小票的文字和原来的一句话一样。
const SPLIT = String.fromCodePoint(0x3000);

export function Ticket({ d }: { d: UiData }) {
  const challenge = challengePanel.value !== null;
  const parts = fmt(STR.hud.ticket, { balance: d.balance, earned: d.earned }).split(SPLIT);
  return (
    <div class="corner tl">
      <Sheet kind="slip" seed={11} depth={4} class="block slip receipt" part="ticket">
        {parts.map((text, i) => (
          <Fragment key={i}>
            {i === 0 ? null : <span class="gap">{SPLIT}</span>}
            <span class={i === 1 ? 'px-row px-big' : 'px-row'}>{text}</span>
          </Fragment>
        ))}
      </Sheet>
      {challenge ? null : <div class="tl-line">
        <button class="service-button block paper" type="button" data-part="service-score" aria-expanded={serviceOpen.value} onClick={actions.clickService}>
          <strong>{STR.service.page}</strong>
          <small>{d.service.score}</small>
          {d.service.pending > 0 ? <small>{fmt(STR.service.ready, { count: d.service.pending })}</small> : null}
        </button>
        {!d.demoLastDay ? null : <Sheet kind="strip" seed={14} class="block paper demo-last-day" part="demo-last-day">{STR.demo.lastDay}</Sheet>}
      </div>}
      {challenge ? null : serviceOpen.value ? <ServicePanel d={d} /> : <LivePanel d={d} />}
    </div>
  );
}

function ShiftComparison({ d }: { d: UiData }) {
  const [peak, setPeak] = useState<'noon' | 'evening' | null>(null);
  const s = d.shifts.find(row => row.peak === peak) ?? d.shifts[0];
  if (!s) return null;
  const words = STR.shiftReview;
  return (
    <section class="service-list" data-part="shift-review">
      <strong>{words.title}</strong>
      <div class="pad-counts">
        {d.shifts.map(r => <button key={r.peak} class="business-action" type="button"
          data-part={`shift-review-${r.peak}`} aria-pressed={r === s}
          onClick={() => setPeak(r.peak)}>{peakName(r.peak)}</button>)}
      </div>
      <div data-part="shift-heading">{s.title}</div>
      {s.rows.map(row => <div class="shift-scores" key={row.text}>
        <span>{row.text}</span><small>{row.previous}</small>
      </div>)}
      {s.tip && <p>{s.tip}</p>}
      {d.board && <button class="business-action" type="button" data-part="shift-board"
        onClick={() => actions.openDispatchSettings('manual', s.peak)}>
        {d.board.tabs ? fmt(words.open, { peak: peakName(s.peak) }) : words.shared}
      </button>}
    </section>
  );
}

function ServicePanel({ d }: { d: UiData }) {
  const view = d.service;
  const scroll = useRef<HTMLDivElement>(null);
  const report = useRef<HTMLElement>(null);
  const regulars = useRef<HTMLElement>(null);
  const week = useRef<HTMLElement>(null);
  const routePeaks = useRef<HTMLElement>(null);
  const hasRoutes = d.routePeaks.length > 0 && !mapFailed.value;
  const hasForecast = forecastReviewAvailable.value;
  const forecastOptions = forecastOptionsVisible.value;
  const shifts = shiftRecordRows(challengeRecords.value, orderSetRecords.value);

  function jumpTo(event: MouseEvent, section: HTMLElement | null): void {
    event.preventDefault();
    if (scroll.current === null || section === null) return;
    scroll.current.scrollTop = section.offsetTop;
    section.focus({ preventScroll: true });
  }

  return (
    <Sheet kind="strip" seed={32} class="block paper service-page" part="service-page" attrs={{ role: 'region', 'aria-label': STR.service.page }}>
      <div class="business-head">
        <strong class="business-title">{STR.service.page}</strong>
        <PanelClose part="service-close" onClose={actions.clickService} inline />
      </div>
      {d.report === null && d.neighborhood === null && !d.hasDayEnd && d.ending === null && !hasForecast && d.forecast === null && !hasRoutes ? null : (
        <nav class="service-jumps" aria-label={STR.service.page}>
          {d.hasDayEnd ? <button type="button" class="business-action" data-part="service-open-day-end" onClick={actions.openDayEnd}>{STR.dayEnd.reopen}</button> : null}
          {d.ending === null ? null : <button type="button" class="business-action" data-part="service-open-ending" onClick={actions.openEnding}>{STR.service.endingReopen}</button>}
          {hasForecast ? <button type="button" class="business-action" data-part="service-open-forecast" onClick={actions.reopenForecast}>{STR.hud.forecast.reopen}</button> : null}
          {d.forecast === null ? null : <button type="button" class="business-action" data-part="service-forecast-options"
            aria-pressed={forecastOptions} onClick={actions.toggleForecastOptions}>
            {forecastOptions ? STR.hud.forecast.hideOptions : STR.hud.forecast.showOptions}
          </button>}
          {d.cityWeek && <a class="link" href="#service-city-week" data-part="service-jump-city-week"
            onClick={(event) => jumpTo(event, week.current)}>{STR.cityWeek.title}</a>}
          {hasRoutes ? (
            <a class="link" href="#service-route-peaks" data-part="service-jump-routes" onClick={(event) => jumpTo(event, routePeaks.current)}>{STR.routes.recent}</a>
          ) : null}
          {d.report === null ? null : (
            <a class="link" href="#service-weekly-report" data-part="service-jump-report" onClick={(event) => jumpTo(event, report.current)}>{STR.report.jump}</a>
          )}
          {d.neighborhood === null ? null : (
            <a class="link" href="#service-neighborhood" data-part="service-jump-regulars" onClick={(event) => jumpTo(event, regulars.current)}>{STR.cityLife.regulars}</a>
          )}
        </nav>
      )}
      <div class="service-scroll" data-part="service-scroll" ref={scroll}>
        {view.nearest === null ? null : <p data-part="service-nearest">{view.nearest}</p>}
        <p>{view.next}</p>
        <ShiftComparison d={d} />
        {d.cityWeek && <section id="service-city-week" ref={week} tabIndex={-1} class="service-list" data-part="city-week">
          <strong>{STR.cityWeek.title}</strong>
          <div>{d.cityWeek.title}</div>
          <div>{d.cityWeek.previous ?? STR.cityWeek.start}</div>
          <p>{d.cityWeek.goal}</p>
          <small>{d.cityWeek.legend}</small>
          {d.cityWeek.rows.map(r => <div class="shift-scores" key={r.day}>
            <span>{r.day}</span><small>{r.score}</small><span>{r.status}</span>
          </div>)}
        </section>}
        <p class="anniversary" data-part="service-anniversary">{view.anniversary}</p>
        {view.discounts > 0 ? <p>{fmt(STR.service.discounts, { count: view.discounts })}</p> : null}
        {view.milestones.length > 0 ? (
          <section class="service-list">
            <strong>{STR.service.milestones}</strong>
            {view.milestones.map((item) => (
              <div class="service-row" key={item.id} data-part={`milestone-${item.id}`}>
                <div>{item.title} <small>{item.date}</small></div>
                {item.reward === null ? item.options.map((option) => (
                  <div class="reward-choice" key={option.label}>
                    <button type="button" class="business-action" data-part={`reward-${item.id}-${option.command.reward}`} onClick={() => actions.claimService(option.command)}>
                      {option.label}
                    </button>
                    {option.note === null ? null : <small class="service-reward-note" data-part={`reward-note-${item.id}-${option.command.reward}`}>{option.note}</small>}
                  </div>
                )) : <span class="service-earned">{item.reward}</span>}
              </div>
            ))}
          </section>
        ) : null}
        <section class="service-list">
          <strong>{STR.service.recent}</strong>
          {view.days.length === 0 ? <div>{STR.service.firstDay}</div> : view.days.map((day) => <div key={day}>{day}</div>)}
        </section>
        {hasRoutes ? (
          <section class="service-list" id="service-route-peaks" data-part="route-peaks" ref={routePeaks} tabIndex={-1} aria-labelledby="service-route-peaks-title">
            <strong id="service-route-peaks-title">{STR.routes.recent}</strong>
            {d.routePeaks.map((entry) => (
              <div class="service-row" key={entry.index} data-part={`route-peak-${entry.index}`}>
                <div>{entry.label}</div>
                <button type="button" class="business-action" data-part={`route-peak-open-${entry.index}`} onClick={() => actions.openRoutes(entry.index)}>{STR.routes.open}</button>
              </div>
            ))}
          </section>
        ) : null}
        <section class="service-list" data-part="shift-records">
          <strong>{STR.service.shiftRecords}</strong>
          {shifts.length === 0 ? <div data-part="shift-records-empty">{STR.service.shiftRecordsEmpty}</div> : shifts.map((row) => (
            <div class="service-row" key={row.id} data-part={`shift-record-${row.id}`}>
              <div>{row.title} <small data-part={`shift-record-${row.id}-date`}>{row.passedOn}</small></div>
              <div data-part={`shift-record-${row.id}-best`}>
                {row.best}
                {row.advanced === null ? null : <span class="shift-advanced" data-part={`shift-record-${row.id}-advanced`}>{row.advanced}</span>}
              </div>
              {(row.orders ?? []).map((text) => <div key={text} class="shift-orders" data-part={`shift-record-${row.id}-orders`}>{text}</div>)}
            </div>
          ))}
        </section>
        {d.report === null ? null : (
          <section class="service-list" id="service-weekly-report" data-part="weekly-report" ref={report} tabIndex={-1} aria-labelledby="service-weekly-report-title">
            <strong id="service-weekly-report-title">{STR.report.title}</strong>
            {d.report.period === null ? null : <div>{d.report.period} {d.report.totals}</div>}
            {d.report.change === null ? null : <div>{d.report.change}</div>}
            <div class="report-districts" data-part="district-achievements">
              <strong>{STR.report.district}</strong>
              {d.report.achievements.map((district) => <details key={district.name}>
                <summary>{district.name}</summary>
                {district.lines.map((achievement) => <div key={achievement.text}>{achievement.text}
                  <small>{achievement.day === undefined ? STR.report.open : fmt(STR.report.date, { day: achievement.day })}</small>
                </div>)}
              </details>)}
            </div>
          </section>
        )}
        {d.neighborhood === null ? null : (
          <section class="service-list" id="service-neighborhood" data-part="neighborhood" ref={regulars} tabIndex={-1} aria-labelledby="service-neighborhood-title">
            <strong id="service-neighborhood-title">{STR.cityLife.regulars}</strong>
            <p>{d.neighborhood.intro}</p>
            {!d.neighborhood.enabled ? (
              <button type="button" class="business-action" data-part="enable-regulars"
                onClick={() => actions.runNeighborhood({ type: 'enableRegulars' })}>{STR.cityLife.enable}</button>
            ) : d.neighborhood.entries.length === 0 ? <p>{STR.cityLife.none}</p>
              : d.neighborhood.entries.map((entry) => <p key={entry}>{entry}</p>)}
          </section>
        )}
      </div>
    </Sheet>
  );
}

// 高峰进行中各片区已有的结果和这一场的目标：每个开通的片区一行，目标写在下面一行的小字里。
// 离目标线最远的一行加粗，下面画一道手写的线。
// 放在左上角的小票下面：那里没有地图，三个片区都开通时也不会盖住屋顶和店。高峰之外不显示。
export function LivePanel({ d }: { d: UiData }) {
  const live = d.live;
  if (live === null) return null;
  return (
    <Sheet kind="strip" seed={12} class="block paper live" part="live">
      {live.rows.map((r) => (
        <div key={r.district} class={r.farthest ? 'live-row far' : 'live-row'} data-part={`live-${r.name}`}>
          <span class="live-counts">
            {r.counts}
            {r.farthest ? <MarkUnderline seed={30 + r.district} /> : null}
          </span>
          {r.goal === null ? null : <span class="live-goal">{r.goal}</span>}
          {r.hint ? <span class="live-goal" data-part="live-hint">{r.hint}</span> : null}
        </div>
      ))}
    </Sheet>
  );
}

// ---- 顶部正中：日程纸条 ----
// 时间轴下面有一条细带，24 格，涂的深浅是前一天各时段占用的无人机的比例。带铺满整条时间轴，每格 30 个游戏分钟，
// 位置和刻度、高峰区段用同一个比例（schedule.ts 的 PEAK_BANDS、TICK_MARKS、busyCells）。没有前一天的记录时不画这条带。
// 急送、跨片区专线、赶集和一次性大单的名字不写在时间轴上方，写在时刻数字下面单独一行（schedule.ts 的 lowerNameLefts）。
// 当天有这样的名字时才有这一行，带和纸条跟着往下让。时钟下面多一行集市时段或限飞时段时，时钟整块靠上放。
// 上方正中是一列纸条：日程纸条在最上面，children 依次摆在它下面（航线回放条）。纸条的高度随段名那一行和下面的预告行变，下面的纸条跟着它走，不按固定的高度留空。
const RULER_WIDTH = 520;
const RULER_HEIGHT = 62;
/** 运力占用带：顶边的位置，高度，带下面留的余量。带的起点左边写小字，鼠标停在带上显示说明。 */
const BUSY_TOP = 61;
const BUSY_HEIGHT = 8;
const BUSY_MARGIN = 2;
/** 时刻数字下面那一行段名的基线。时刻数字的基线在 57，这一行在数字下面，不压数字和当前时刻的三角标记。 */
const LOWER_NAME_Y = 73;
/** 多出这一行时，运力占用带和纸条往下让的高度。 */
const LOWER_NAME_ROW = 16;
/** 纸条上沿离窗口上边的距离，同样式表里 .tc 的上边距。 */
const STRIP_TOP = 20;

/** 纸条量出了大小：把下沿的位置写进 --strip-bottom，单位是布局像素。在纸条正下方的面板，样式表里都按它往下让。 */
function markStripBottom(size: { readonly h: number }): void {
  document.getElementById('hud')?.style.setProperty('--strip-bottom', `${STRIP_TOP + size.h}px`);
}

export function Schedule({ d, children }: { d: UiData; children?: ComponentChildren }) {
  const markerX = d.dayFraction * RULER_WIDTH;
  const busy = d.busy;
  const market = d.marketBand;
  const businessMarks = d.businessPanel?.lines.flatMap((line) => line?.mark == null ? [] : [{ line: line.line, ...line.mark }]) ?? [];
  const expansion = d.businessPanel?.expansion;
  // 结局之前的事件不经业务面板，结局之后的事件在业务扩展里，两处不会同时有
  const eventMark = expansion === undefined ? d.events?.mark : expansion.eventMark;
  // 雨天练习用固定订单，不能沿用经营模式的加单和保星提示。
  const practice = challengePanel.value?.practice;
  const eventNotices = practice === 'rainEarly' || practice === 'rainLate'
    ? [STR.challenge.rainPracticeNotice]
    : expansion === undefined ? d.events?.notices ?? [] : expansion.notices;
  const largeMark = expansion?.offer?.marker;
  const mealBatches = challengePanel.value?.mealBatches ?? [];
  // 挑战里取开班纸条给的限飞时段，经营模式里取每天定时的限飞（山城的夜市限飞）
  const challengeAirspace = challengePanel.value?.airspace ?? null;
  const airspace = challengeAirspace ?? d.dailyAirspace;
  // 段名按关卡取：谷地夜市和山城每天定时的限飞都写「夜市限飞」，广场接驳和广场地面配送写「广场限飞」
  const airspaceName = airspaceLabel(challengeAirspace === null ? null : challengePanel.value?.id ?? null);
  const airspaceFocused = mapFocus.value !== null;
  const airspaceRange = airspace === null ? null : fmt(STR.challenge.airspace.range, { start: clockText(airspace.start), end: clockText(airspace.end) });
  const airspaceLeft = airspace === null ? 0 : dayFraction(airspace.start) * RULER_WIDTH;
  const airspaceWidth = airspace === null ? 0 : dayFraction(airspace.end) * RULER_WIDTH - airspaceLeft;
  // 业务段名正对的位置：时段的中点。只有一个时刻时就是它
  const markCenter = (mark: (typeof businessMarks)[number]): number => ((mark.at + (mark.endAt ?? mark.splitAt ?? mark.at)) * RULER_WIDTH) / 2;
  // 时间轴上方一行字：午、晚高峰的段名居中在各自的区段上，业务的段名居中在标记上，限飞段名挪到不压它们的地方。
  // 放不下全名时写短名。短名也放不下就不写。纸条左侧时钟下面那一行仍写限飞的时段
  const takenNames = [
    ...PEAK_BANDS.map((band) => centeredNameSpan(((band.from + band.to) / 2) * RULER_WIDTH, peakName(band.key))),
    ...businessMarks.filter((mark) => mark.line <= 3).map((mark) => centeredNameSpan(markCenter(mark), mark.text)),
  ];
  const airspaceNameAt = airspace === null ? null
    : airspaceNamePlace(airspaceLeft + airspaceWidth / 2, { full: airspaceName, short: STR.hud.schedule.airspaceShort }, takenNames, RULER_WIDTH);
  const fairMark = d.southFair?.mark;
  const districtActivity = d.districtActivities?.marker;
  // 时刻数字下面一行的段名：急送和跨片区专线（业务序号大于 3）、赶集、一次性大单。key 是业务序号、fair 或 large
  const lowerNames: (LowerName & { readonly key: number | string })[] = [
    ...businessMarks.filter((mark) => mark.line > 3).map((mark) => ({ key: mark.line, center: markCenter(mark), text: mark.text })),
    ...(fairMark == null ? [] : [{ key: 'fair', center: fairMark.at * RULER_WIDTH, text: fairMark.name }]),
    ...(largeMark == null ? [] : [{ key: 'large', center: largeMark * RULER_WIDTH, text: STR.business.lines.at(-1)! }]),
  ];
  const lowerLefts = lowerNameLefts(lowerNames, RULER_WIDTH);
  const lowerAt = new Map(lowerNames.map(({ key }, i) => [key, lowerLefts[i]!]));
  const lowerRow = lowerNames.length === 0 ? 0 : LOWER_NAME_ROW;
  const busyTop = BUSY_TOP + lowerRow;
  const height = (busy === null ? RULER_HEIGHT : BUSY_TOP + BUSY_HEIGHT + BUSY_MARGIN) + lowerRow;
  return (
    <div class="corner tc">
      <Sheet kind="strip" seed={13} class="block paper schedule" part="schedule" onSize={markStripBottom}>
        <div class={market === null && airspace === null ? 'clock' : 'clock two-line'}>
          {fmt(STR.hud.schedule.dayTime, { day: d.day, time: d.clock })}
          {market === null ? null : (
            <div class="market-clock" data-part="schedule-water-market-text">
              {fmt(STR.hud.schedule.marketWindow, { start: market.start, end: market.end })}
            </div>
          )}
          {airspace === null ? null : <div class="market-clock">{STR.challenge.airspace[airspace.phase]} {airspaceRange}</div>}
        </div>
        <div class="ruler-box">
          <svg class="ruler" width={RULER_WIDTH} height={height} viewBox={`0 0 ${RULER_WIDTH} ${height}`}>
            <defs>
              <pattern id="peak-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line class="hatch-line" x1="0" y1="0" x2="0" y2="6" />
              </pattern>
            </defs>
            {PEAK_BANDS.map((band) => (
              <g key={band.key}>
                <rect
                  class={d.peak === band.key ? 'band on' : 'band'}
                  x={band.from * RULER_WIDTH}
                  y="18"
                  width={(band.to - band.from) * RULER_WIDTH}
                  height="12"
                />
                <text class="band-name" x={((band.from + band.to) / 2) * RULER_WIDTH} y="13" text-anchor="middle">
                  {peakName(band.key)}
                </text>
              </g>
            ))}
            {market === null ? null : (
              <g data-part="schedule-water-market">
                <title>{fmt(STR.hud.schedule.marketPeak, { start: market.start, end: market.end })}</title>
                <rect class="water-market-band" x={market.from * RULER_WIDTH} y="18" width={(market.to - market.from) * RULER_WIDTH} height="4" />
              </g>
            )}
            {airspace === null ? null : (
              <g aria-hidden="true" class="ruler-airspace" data-phase={airspace.phase} data-part={challengeAirspace === null ? 'schedule-night-market' : undefined}>
                {challengeAirspace === null ? <title>{`${airspaceName} ${airspaceRange}`}</title> : null}
                <rect x={airspaceLeft} y="18" width={airspaceWidth} height="12" />
                {/* 限飞时段常落在晚高峰里，段名按 airspaceNamePlace 挪到不压「晚高峰」和业务段名的地方，颜色同限飞的色块。放不下全名时写短名。短名也放不下就不写 */}
                {airspaceNameAt === null ? null : <text class="band-name airspace-name" x={airspaceNameAt.left} y="13" text-anchor="start">{airspaceNameAt.text}</text>}
              </g>
            )}
            <line class="ruler-line" x1="0" y1="33" x2={RULER_WIDTH} y2="33" />
            {TICK_MARKS.map((t) => (
              <g key={t.hour}>
                <line class="ruler-line" x1={t.at * RULER_WIDTH} y1="33" x2={t.at * RULER_WIDTH} y2="38" />
                <text class="tick-name" x={t.at * RULER_WIDTH} y="57" text-anchor="middle">
                  {t.hour}
                </text>
              </g>
            ))}
            {businessMarks.map((mark) => (
              <g key={mark.line} data-part={mark.line === 0 ? 'business-schedule' : `business-schedule-${mark.line}`}>
                {mark.endAt === undefined
                  ? <line class="business-tick" x1={mark.at * RULER_WIDTH} y1="18" x2={mark.at * RULER_WIDTH} y2="33" />
                  : <line class="business-tick" x1={mark.at * RULER_WIDTH} y1="25" x2={mark.endAt * RULER_WIDTH} y2="25" />}
                {mark.splitAt === undefined ? null : <g data-part="week-meal-second-marker">
                  <title>{mark.splitLabel}</title>
                  <line class="business-tick" x1={mark.splitAt * RULER_WIDTH} y1="18" x2={mark.splitAt * RULER_WIDTH} y2="33" />
                </g>}
                <text class="band-name" x={lowerAt.get(mark.line) ?? markCenter(mark)} y={mark.line > 3 ? LOWER_NAME_Y : 13} text-anchor={mark.line > 3 ? 'start' : 'middle'}>{mark.text}</text>
              </g>
            ))}
            {mealBatches.map((batch) => {
              const x = dayFraction(batch.step) * RULER_WIDTH;
              return <g key={batch.batchNumber} data-part={`schedule-meal-${batch.batchNumber}`}>
                <title>{fmt(STR.challenge.mealBatch, { batchNumber: batch.batchNumber, time: clockText(batch.step), count: batch.count })}</title>
                <line class="business-tick" x1={x} y1="18" x2={x} y2="33" />
              </g>;
            })}
            {eventMark == null ? null : <line data-part="business-event-mark" class="business-tick"
              x1={eventMark.at * RULER_WIDTH} y1="30" x2={eventMark.endAt * RULER_WIDTH} y2="30" />}
            {fairMark == null ? null : <g data-part="south-fair-mark">
              <title>{fairMark.label}</title>
              <line class="business-tick" x1={fairMark.at * RULER_WIDTH} y1="18" x2={fairMark.at * RULER_WIDTH} y2="33" />
              <text class="band-name" x={lowerAt.get('fair')} y={LOWER_NAME_Y} text-anchor="start">{fairMark.name}</text>
            </g>}
            {districtActivity == null ? null : <g data-part="district-activity-mark">
              <title>{districtActivity.label}</title>
              {districtActivity.at.map((tick) => <line class="business-tick" key={tick} x1={tick * RULER_WIDTH} y1="18" x2={tick * RULER_WIDTH} y2="33" />)}
            </g>}
            {largeMark == null ? null : (
              <g data-part="business-large-mark">
                <line class="business-tick" x1={largeMark * RULER_WIDTH} y1="18" x2={largeMark * RULER_WIDTH} y2="32" />
                <text class="band-name" x={lowerAt.get('large')} y={LOWER_NAME_Y} text-anchor="start">{STR.business.lines.at(-1)}</text>
              </g>
            )}
            <line class="now-line" x1={markerX} y1="17" x2={markerX} y2="35" />
            <polygon class="now-mark" points={`${markerX - 6},46 ${markerX + 6},46 ${markerX},35`} />
            {busy === null ? null : (
              <g data-part="busy-band">
                <text class="busy-label" x="-8" y={busyTop + BUSY_HEIGHT - 1} text-anchor="end" data-part="busy-label">
                  {STR.hud.schedule.busyLabel}
                </text>
                {busy.map((cell, i) => (
                  <rect
                    key={i}
                    class="busy-cell"
                    data-part={`busy-cell-${i}`}
                    data-pct={cell.pct}
                    x={cell.from * RULER_WIDTH}
                    y={busyTop}
                    width={(cell.to - cell.from) * RULER_WIDTH}
                    height={BUSY_HEIGHT}
                    style={`fill-opacity:${cell.opacity}`}
                  />
                ))}
                <rect class="busy-frame" x="0.5" y={busyTop + 0.5} width={RULER_WIDTH - 1} height={BUSY_HEIGHT - 1} />
              </g>
            )}
          </svg>
          {challengeAirspace === null ? null : <button class="ruler-airspace-action" type="button" data-part="schedule-airspace" data-phase={challengeAirspace.phase}
            disabled={mapFailed.value || (challengeAirspace.phase === 'cleared' && !airspaceFocused)} aria-pressed={airspaceFocused}
            aria-label={airspaceFocused ? STR.challenge.airspace.overview : STR.challenge.airspace.focus}
            title={`${airspaceName} ${airspaceRange}`}
            style={{ left: `${airspaceLeft}px`, width: `${airspaceWidth}px` }}
            onClick={actions.focusAirspace} />}
          {busy === null ? null : (
            <div class="busy-zone" data-part="busy-zone" style={`top:${busyTop - 3}px;height:${BUSY_HEIGHT + 6}px`}>
              <div class="busy-hint" data-part="busy-hint">
                {STR.hud.schedule.busyHint}
              </div>
            </div>
          )}
        </div>
        {districtActivity == null && eventNotices.length === 0 ? null : (
          <div class="schedule-notices">
            {districtActivity == null ? null : <div data-part="district-activity-announcement">{districtActivity.label}</div>}
            {eventNotices.map((notice, index) => <div key={index} data-part="business-notice">{notice}</div>)}
          </div>
        )}
      </Sheet>
      {children}
    </div>
  );
}

/** 高峰开始的一行字在日程纸条下面摆多久，毫秒。 */
const PEAK_START_MS = 4000;

/** 高峰开始时在日程纸条下面写一行：哪一场，到几点。几秒后收起。读档或者换回画面时高峰已经在进行，不写。 */
function PeakStart({ peak }: { peak: PeakKey | null }) {
  const last = useRef(peak);
  const [shown, setShown] = useState<PeakKey | null>(null);
  useEffect(() => {
    const started = last.current === null && peak !== null;
    last.current = peak;
    setShown(started ? peak : null);
    if (!started) return undefined;
    const timer = setTimeout(() => setShown(null), PEAK_START_MS);
    return () => clearTimeout(timer);
  }, [peak]);
  if (shown === null) return null;
  return (
    <Sheet kind="strip" seed={18} class="block paper peak-start" part="peak-start">
      {fmt(STR.hud.schedule.peakStart, { peak: peakName(shown), end: peakClockRange(shown).end })}
    </Sheet>
  );
}

// ---- 右上：速度纸条 ----
export function SpeedStrip() {
  const { paused, speed } = run.value;
  const challenge = challengePanel.value;
  const playable = challenge === null || challenge.phase === 'running';
  const item = (name: string, label: string, on: boolean, onClick: () => void, seed: number) => (
    <button type="button" class={on ? 'word on' : 'word'} data-part={name} onClick={onClick}
      aria-expanded={name === 'menu' ? on : undefined} aria-pressed={name === 'menu' ? undefined : on}>
      {label}
      {on ? <MarkUnderline seed={seed} /> : null}
    </button>
  );
  return (
    <div class="corner tr">
      <Sheet kind="strip" seed={14} class="block paper speed" part="speed">
        {playable ? <>
          {item('pause', STR.hud.speed.pause, paused, () => actions.togglePause(), 41)}
          {item('x1', STR.hud.speed.x1, !paused && speed === 1, () => actions.setSpeed(1), 42)}
          {item('x2', STR.hud.speed.x2, !paused && speed === 2, () => actions.setSpeed(2), 43)}
          {item('x3', STR.hud.speed.x3, !paused && speed === 3, () => actions.setSpeed(3), 44)}
        </> : null}
        {item('menu', STR.hud.speed.menu, menuOpen.value, () => (menuOpen.value ? actions.closeMenu() : actions.openMenu()), 45)}
      </Sheet>
    </div>
  );
}

// ---- 左下：价签和改装面板，右边紧跟着片区纸条 ----
// 价签的价格越买越高，四张价签合起来的宽度会变。片区纸条排在价签后面（同一行，底边对齐），价签变宽时它跟着往右让，不会被压住。
function Tag(props: { part: string; text: string; seed: number; dim?: boolean; on?: boolean; onClick: () => void }) {
  const cls = `tag${props.dim === true ? ' dim' : ''}${props.on === true ? ' on' : ''}`;
  return (
    <Sheet kind="tag" seed={props.seed} class={cls} part={props.part} onClick={props.onClick} button
      attrs={props.on === undefined ? undefined : { 'aria-expanded': String(props.on) }}>
      <span class="tag-text">
        <TagText text={props.text} />
        {props.on === true ? <MarkUnderline seed={props.seed} /> : null}
      </span>
    </Sheet>
  );
}

/** 挑战中没有选中站点时，两张价签参照编号最小的站。东站两班车只有东站和南岸能补机，选中别的站时没有这两张价签。 */
function targetCard(d: UiData): StationCard | undefined {
  const sel = selected.value;
  const twin = challengePanel.value?.twinFerries ?? null;
  // 双渡口：选中的站或者唯一新建的站，开局的站不能买
  if (twin !== null) return d.stations.find((s) => s.id === twinFerriesTagStation(sel, twin));
  const id = challengePanel.value?.id === 'east-trains' ? eastTrainsTagStation(sel, d.fallbackStation) : sel ?? d.fallbackStation;
  return d.stations.find((s) => s.id === id);
}

export function PriceTags({ d }: { d: UiData }) {
  if (!d.tagsShown) return null; // 核心里价签还没开放，整排价签都不出现
  const challenge = challengePanel.value;
  if (challenge?.phase === 'complete' || challenge?.id === 'meal-rush' || challenge?.id === 'plaza-ground' || challenge?.id === 'valley-night') return null;
  const buying = challenge === null || challenge.phase === 'setup';
  const fleet = buying && challenge !== null && challenge.id !== 'rain-shift';
  const upgrading = buying && challenge?.id !== 'water-market' && challenge?.id !== 'first-shift' && challenge?.id !== 'east-trains' && challenge?.id !== 'twin-ferries';
  const card = fleet ? targetCard(d) : undefined;
  // 双渡口开班前的建站价签：还有允许的屋顶才有。停机位和飞机两张价签只列小卡里能买的项
  const twinTags = card !== undefined && challenge?.twinFerries != null ? twinFerriesTags(card) : null;
  const twinBuild = challenge?.id === 'twin-ferries' && buying && d.build.candidates.length > 0;
  return (
    <div class="tags" data-part="tags">
      {challenge === null || twinBuild ? <Tag
        part="tag-build"
        text={fmt(STR.hud.price.buildStation, { price: d.build.tag.price })}
        seed={20}
        dim={d.build.tag.dim}
        on={buildMode.value && buildKind.value === 'buildStation'}
        onClick={() => actions.clickBuild()}
      /> : null}
      {d.padBuild === null ? null : (
        <Tag
          part="tag-pad"
          text={fmt(padBundle.value && cityTravel.value.current === 'harbor' ? STR.hud.districtNote.allPads : STR.hud.price.buildLandingPad, { price: d.padBuild.tag.price })}
          seed={26}
          dim={d.padBuild.tag.dim}
          on={buildMode.value && buildKind.value === 'buildLandingPad'}
          onClick={() => actions.clickBuild('buildLandingPad')}
        />
      )}
      {challenge !== null || d.ground === null ? null : (
        <Tag
          part="tag-ground"
          text={fmt(STR.hud.price.buildGroundStation, { price: d.ground.build.tag.price })}
          seed={37}
          dim={d.ground.build.tag.dim}
          on={buildMode.value && buildKind.value === 'buildGroundStation'}
          onClick={() => actions.clickBuild('buildGroundStation')}
        />
      )}
      {challenge !== null || d.transfer === null ? null : (
        <Tag
          part="tag-transfer"
          text={fmt(STR.hud.price.buildTransferStation, { price: d.transfer.build.tag.price })}
          seed={153}
          dim={d.transfer.build.tag.dim}
          on={buildMode.value && buildKind.value === 'buildTransferStation'}
          onClick={() => actions.clickBuild('buildTransferStation')}
        />
      )}
      {card === undefined || (twinTags !== null && twinTags.bay === null) ? null : (
        <Tag
          part="tag-bay"
          text={fmt(STR.hud.price.addBay, { price: card.tags.addBay.price })}
          seed={21}
          dim={twinTags?.bay?.dim ?? card.tags.addBay.dim}
          onClick={() => actions.clickAddBay()}
        />
      )}
      {card === undefined || (twinTags !== null && twinTags.drone === null) ? null : (
        <Tag
          part="tag-drone"
          text={fmt(STR.hud.price.addDrone, { price: card.tags.addDrone.price })}
          seed={22}
          dim={twinTags?.drone?.dim ?? card.tags.addDrone.dim}
          onClick={() => actions.clickAddDrone()}
        />
      )}
      {upgrading ? <Tag part="tag-upgrades" text={STR.hud.price.upgrades} seed={23} on={upgradesOpen.value} onClick={() => actions.clickUpgrades()} /> : null}
      {challenge !== null || d.businessPanel === null ? null : (
        <Tag
          part="tag-business"
          text={d.businessActionCount > 0 ? fmt(STR.business.titleWithActions, { count: d.businessActionCount }) : STR.business.title}
          seed={24}
          on={businessOpen.value}
          onClick={() => actions.clickBusiness()}
        />
      )}
      {challenge !== null || d.procurement === null ? null : (
        <Tag part="tag-procurement" text={STR.procurement.title} seed={25} on={procurementOpen.value} onClick={() => actions.clickProcurement()} />
      )}
      {challenge === null || challenge.id === 'water-market' || challenge.id === 'twin-ferries' || challenge.id === 'east-trains' || d.dispatcher === null || (!buying && d.dispatcher.periods === null) ? null : (
        <Tag part="tag-dispatcher" text={STR.dispatchPlan.title} seed={35} on={dispatcherOpen.value} onClick={() => actions.clickDispatcher()} />
      )}
      {challenge !== null || d.operatingWeek === null ? null : (
        <Tag part="tag-operating-week" text={STR.operatingWeek.title} seed={54} on={operatingWeekOpen.value} onClick={actions.clickOperatingWeek} />
      )}
    </div>
  );
}

function PadForecast({ d }: { d: UiData }) {
  const pad = d.padBuild;
  if (!buildMode.value || buildKind.value !== 'buildLandingPad' || pad === null) return null;
  const assessment = roofForecast.value;
  const busy = assessment === 'running';
  const bayBundle = padBundle.value && cityTravel.value.current === 'harbor';
  const canForecast = !bayBundle && d.forecast !== null && challengePanel.value === null;
  return (
    <Sheet kind="strip" seed={27} class="block paper pad-forecast" part="pad-forecast">
      <div class="pad-actions">
        <span>{fmt(STR.hud.pad.limit, { count: pad.count, limit: pad.limit })}</span>
        {!canForecast ? null : (
          <button
            type="button"
            class={d.forecast.charges === 0 ? 'forecast-btn dim' : 'forecast-btn'}
            disabled={busy}
            data-part="pad-forecast-run"
            onClick={() => actions.clickRoofForecast()}
          >
            {busy ? STR.hud.forecast.running : STR.hud.pad.forecast}
          </button>
        )}
        <PanelClose part="cancel-pad-build" label={STR.hud.cancelBuild} onClose={actions.cancelBuild} inline />
      </div>
      {bayBundle ? <div data-part="bay-pad-order">
        <div class="pad-counts">
          {[0, 1, 2, 3, 4].map(count => <button key={count} type="button" class="business-action"
            data-part={`pad-count-${count}`} aria-pressed={padFleetSize.value === count}
            onClick={() => actions.choosePadFleet(count)}>
            {count === 0 ? STR.hud.districtNote.padEmpty : fmt(STR.hud.districtNote.padCount, { count })}
          </button>)}
        </div>
        {STR.hud.districtNote.bayPadOrder}
      </div> : null}
      {canForecast ? <div>{fmt(STR.hud.pad.scope, { drones: pad.drones, sequences: pad.sequences })}</div> : null}
      {assessment === null || assessment === 'running' ? null : (
        <div aria-live="polite">
          {fmt(STR.hud.pad.result, { count: assessment.length })}
          {assessment.every(({ quality }) => quality === 'plain') ? <div>{STR.hud.pad.noDifference}</div> : null}
        </div>
      )}
    </Sheet>
  );
}

/** 买下之后变成开关的改装：就近降落和返程接单，开关的文字取自词表里各自的一项。 */
type ToggleText = Readonly<Record<'ownedName' | 'ownedOn' | 'ownedOff' | 'turnOn' | 'turnOff', string>>;

function toggleText(item: UpgradeItem): ToggleText {
  return item.key === 'airPickup' ? STR.upgrades.airPickup : STR.upgrades.nearbyLanding;
}

/**
 * 改装的第二行：说明，已经买过，没开放的提示，或者要先选一座站。文字都取自词表。
 * 就近降落和返程接单买下之后第二行是开关，由 UpgradeRow 自己画，不走这里。
 */
function upgradeLine(item: UpgradeItem): string {
  switch (item.note) {
    case 'desc':
      return STR.upgrades[item.key].desc;
    case 'owned':
      return reasonText('alreadyOwned');
    case 'locked':
      return item.lockText ?? (item.key === 'gate3' ? STR.upgrades.gate3.locked : STR.upgrades.nearbyLanding.locked);
    case 'needStation':
      return reasonText('noStationSelected');
    case 'toggle':
      return item.on === true ? toggleText(item).ownedOn : toggleText(item).ownedOff;
  }
}

/**
 * 改装单里的一个节点：名称和价格，第二行是说明或者状态，下面是适用条件和对应指标两行小字。
 * 已经买过的节点也写这两行。就近降落和返程接单买下之后名称不带价格，第二行写已开启或已关闭，旁边的按钮是切换的文字，只有按钮能点。
 * 起降口 3 级在这座站还没到 2 级时不能点。
 */
function UpgradeRow({ item, info }: { item: UpgradeItem; info: ForecastInfo | null }) {
  const toggle = item.note === 'toggle';
  const name = toggle ? toggleText(item).ownedName : fmt(STR.upgrades[item.key].name, { price: item.price });
  const quiet = item.note !== 'desc' && !toggle;
  const still = toggle || item.click.kind === 'none';
  const cls = `upgrade${quiet ? ' quiet' : ''}${item.dim ? ' dim' : ''}${still ? ' still' : ''}`;
  const node = STR.upgrades[item.key];
  return (
    <div class="upgrade-wrap">
      <div class={cls} data-part={`upgrade-${item.key}`} onClick={toggle ? undefined : () => actions.clickUpgrade(item)}>
        <div class="upgrade-name">{name}</div>
        <div class="upgrade-line">
          {upgradeLine(item)}
          {toggle ? (
            <span class="upgrade-toggle" data-part={`upgrade-${item.key}-toggle`} onClick={() => actions.clickUpgrade(item)}>
              {item.on === true ? toggleText(item).turnOff : toggleText(item).turnOn}
            </span>
          ) : null}
        </div>
        {item.lockText === undefined ? null : <div class="upgrade-detail">{node.desc}</div>}
        {item.pause === undefined ? null : <div class="upgrade-when" data-part={`upgrade-${item.key}-pause`}>{item.pause}</div>}
        <div class="upgrade-when" data-part={`upgrade-${item.key}-when`}>
          {fmt(STR.hud.upgradeLines.when, { text: node.when })}
        </div>
        <div class="upgrade-metric" data-part={`upgrade-${item.key}-metric`}>
          {fmt(STR.hud.upgradeLines.metric, { text: node.metric })}
        </div>
      </div>
      {/* 「推演」按钮在这一行的外面：行因为钱不够变淡时，按钮不跟着变淡（资金不足的节点也能推演），点按钮也不会同时买东西 */}
      <ForecastButton info={info} option={upgradeForecast(item)} host="upgrades" part={`forecast-upgrade-${item.key}`} />
    </div>
  );
}

/**
 * 改装单将机队改装与站点配置并排。挑战只显示题面允许的站点项目。
 */
export function UpgradePanel({ d }: { d: UiData }) {
  if (!d.tagsShown || !upgradesOpen.value) return null;
  const challenge = challengePanel.value;
  if (challenge !== null && (challenge.phase !== 'setup' || challenge.id === 'water-market' || challenge.id === 'twin-ferries' || challenge.id === 'first-shift' || challenge.id === 'east-trains' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night')) return null;
  const rows = upgradeRows(d, selected.value).filter((item) => challenge === null || item.key === 'gate2'
    || (challenge.id === 'double-peak' && item.key === 'gate3') || (challenge.id === 'rain-shift' && item.key === 'nearbyLanding'));
  const isStationUpgrade = (item: UpgradeItem) => item.key === 'gate2' || item.key === 'gate3' || item.key === 'nearbyLanding';
  const starterSpeed = rows.find((item) => item.key === 'flightSpeed1');
  const battery = rows.find((item) => item.key === 'battery');
  const line = STR.hud.upgradeLines;
  return (
    <Sheet kind="strip" seed={15} class="block paper upgrades" part="upgrades">
      <div class="panel-heading upgrade-heading">
        <strong>{STR.hud.price.upgrades}</strong>
        {/* 写在标题这一行里：用完半价以后它消失，面板不变矮，「关闭」和下面的按钮不挪位 */}
        {d.service.discounts === 0 ? null : (
          <span class="upgrade-discounts" data-part="upgrade-discounts">{fmt(STR.service.discounts, { count: d.service.discounts })}</span>
        )}
        <PanelClose part="upgrades-close" onClose={actions.clickUpgrades} inline />
      </div>
      {d.forecast === null || !forecastOptionsVisible.value ? null : (
        <div class="forecast-head" data-part="forecast-charges">
          {chargesText(d.forecast)}
        </div>
      )}
      <div class={challenge === null ? 'upgrade-list upgrade-columns' : 'upgrade-list'} data-part="upgrade-list">
        {challenge === null ? <section class="upgrade-section" aria-labelledby="upgrade-aircraft-title">
          <h2 class="upgrade-section-title" id="upgrade-aircraft-title" data-part="upgrade-aircraft">{line.aircraft}</h2>
          <div class="upgrade-specs" data-part="upgrade-specs">
            <span>{fmt(line.cruise, { pct: d.equipment.speedPct })}</span>
            <span>{fmt(line.battery, { pct: d.equipment.rangePct })}</span>
            <span>{fmt(line.capacity, { count: d.equipment.capacity })}</span>
          </div>
          {starterSpeed === undefined ? null : <UpgradeRow item={starterSpeed} info={d.forecast} />}
          {d.mechanic === null ? null : (
            <div class="mechanic-offer" data-part="mechanic-offer">
              <div>
                <div class="upgrade-name">{fmt(STR.staff.nameBadge, { role: STR.staff.mechanic, name: STR.staff.mechanicName })}</div>
                <div class="upgrade-when" data-part="mechanic-work">{d.mechanicWork ?? STR.staff.desc}</div>
              </div>
              {d.mechanic.hired ? <div data-part="mechanic-hired">{STR.staff.hired}</div> : (
                <button
                  type="button"
                  class={d.mechanic.dim ? 'business-action dim' : 'business-action'}
                  data-part="hire-mechanic"
                  onClick={actions.hireMechanic}
                >
                  {fmt(STR.staff.hire, { price: d.mechanic.price })}
                </button>
              )}
            </div>
          )}
          {battery === undefined ? null : <UpgradeRow item={battery} info={d.forecast} />}
          {rows.filter((item) => !isStationUpgrade(item) && item !== starterSpeed && item !== battery).map((item) => (
            <UpgradeRow key={item.key} item={item} info={d.forecast} />
          ))}
        </section> : null}
        <section class="upgrade-section" aria-labelledby="upgrade-station-title">
          <h2 class="upgrade-section-title" id="upgrade-station-title" data-part="upgrade-station">{line.station}</h2>
          {rows.filter(isStationUpgrade).map((item) => <UpgradeRow key={item.key} item={item} info={d.forecast} />)}
        </section>
      </div>
    </Sheet>
  );
}

// ---- 站点小卡 ----
// 上面是站号和停机位、无人机、起降口、等待起飞、等待降落几行，下面两块：最近一场高峰里这座站的一行（起降排队、等待降落、
// 派出架次、机队时间构成），本站可购买的三项。小卡的高度每次不同，量出来之后放进 cardHeight，摆放按 useCardHold 记下的高度算。

/** 最近一场高峰这一块：没有这座站的记录时只写一句话。机队时间构成不画红圈，红色只用在小结上。 */
function CardRecent({ recent }: { recent: StationRecent }) {
  if (recent.kind === 'none') {
    return (
      <div class="card-block" data-part="card-recent">
        <div data-part="card-none">{recent.text}</div>
      </div>
    );
  }
  return (
    <div class="card-block" data-part="card-recent">
      <div class="card-block-title" data-part="card-recent-title">
        {recent.title}
      </div>
      <div data-part="card-gate-wait">{recent.gateWait}</div>
      <div data-part="card-land-wait">{recent.landWait}</div>
      <div data-part="card-sorties">{recent.sorties}</div>
      {recent.fleet === null ? null : (
        <div class="card-fleet" data-part="card-fleet">
          <div class="card-block-title">{recent.fleet.header}</div>
          <FleetSegments block={recent.fleet} marks={false} prefix="cardfleet" part="card-fleet" />
        </div>
      )}
    </div>
  );
}

/** 小卡「本站可购买」列哪几项。调度挑战里按关卡少列几项。 */
function shownBuyLines(card: StationCard): readonly BuyLine[] {
  const challenge = challengePanel.value;
  return challenge?.id === 'east-trains' ? eastTrainsBuyLines(card.id, card.buy)
    : card.buy.filter((line) => challenge?.id === 'water-market' || challenge?.id === 'first-shift' ? line.key !== 'gate'
      : challenge?.id !== 'rain-shift' || line.key === 'gate');
}

/**
 * 本站可购买：名称加价格，钱不够时变淡，不是钱的原因不能买时下面写原因。点击与价签和改装单相同。
 * 数据员到岗之后，能买的项右边有「推演」按钮，不是钱的原因买不了的项没有。按钮在这一项的外面，点它不会同时买东西。
 */
function CardBuy({ card, info }: { card: StationCard; info: ForecastInfo | null }) {
  const lines = shownBuyLines(card);
  // 加停机位和无人机一起买。调度挑战里不出现
  const expansion = challengePanel.value === null ? card.fleetExpansion : undefined;
  if (lines.length === 0 && expansion === undefined) return null;
  const click = (line: BuyLine): void => {
    if (line.key === 'bay') actions.clickAddBay();
    else if (line.key === 'drone') actions.clickAddDrone();
    else if (line.key === 'cargo') actions.clickAddCargo();
    else actions.clickUpgrade(card.gate);
  };
  return (
    <div class="card-block" data-part="card-buy">
      <div class="card-block-title">{STR.hud.card.buyTitle}</div>
      {lines.map((line) => (
        <div key={line.key} class="card-buy-row">
          <button type="button" class={line.dim ? 'card-buy dim' : 'card-buy'} data-part={`card-buy-${line.key}`} onClick={() => click(line)}>
            <span class="card-buy-text">
              <TagText text={line.text} />
            </span>
            {line.reason === null ? null : <span class="card-buy-reason">{line.reason}</span>}
            {line.spec === undefined ? null : <span class="card-buy-reason" data-part={`card-buy-${line.key}-spec`}>{line.spec}</span>}
          </button>
          <ForecastButton info={info} option={line.forecast} host="card" part={`forecast-card-${line.key}`} />
        </div>
      ))}
      {expansion === undefined ? null : (
        <div class="card-buy-row" data-part="card-fleet-expansion">
          <button type="button" class={expansion.shortfall === 0 ? 'card-buy' : 'card-buy dim'} data-part="card-buy-expandFleet"
            onClick={() => actions.clickExpandFleet(card.id)}>
            <span class="card-buy-text" data-part="card-fleet-expansion-price">
              <TagText text={fmt(STR.hud.card.expandFleet, { price: expansion.price })} />
            </span>
            {expansion.shortfall === 0 ? null : (
              <span class="card-buy-reason" data-part="card-fleet-expansion-shortfall">
                {fmt(STR.reasons.notEnoughMoney, { shortfall: expansion.shortfall })}
              </span>
            )}
          </button>
          <ForecastButton info={info} option={{ kind: 'expandFleet', station: card.id }} host="card" part="forecast-card-expandFleet" />
        </div>
      )}
    </div>
  );
}

function CardView({ card, at, buyShown, info }: { card: StationCard; at: StationAnchor; buyShown: boolean; info: ForecastInfo | null }) {
  const challenge = challengePanel.value !== null;
  const view = windowView.value;
  const hold = useCardHold(`station:${card.id}`, useNoteBox());
  // 有几个空闲停机位只写一处：购买列表里有「购买无人机」就写在它下面，没有时写在停机位一行
  const freeInList = buyShown && shownBuyLines(card).some((line) => line.key === 'drone');
  const place = cardPlacement(at, view.width, view.height, view.scale, hold.height, upgradesOpen.value, hold.note);
  const style = {
    left: `${place.left}px`, top: `${place.top}px`, maxHeight: `${(place.floor - 16) / view.scale}px`,
    transform: `scale(${view.scale})${place.flip ? ' translateX(-100%)' : ''}`,
  };
  return (
    <Sheet key={card.id} kind="strip" seed={16} class="block paper card" part="card" style={style} onSize={hold.onSize}>
      <div class="panel-heading card-title">
        <span>{fmt(card.landingPad ? STR.hud.card.padTitle : STR.hud.card.title, { station: stationNumeral(card.number) })}</span>
        <PanelClose part="card-close" onClose={actions.closeStation} inline />
      </div>
      <div class="card-scroll" data-part="card-scroll" key={card.id}>
        <div class="card-bays">
          {clauses(card.freeBays === 0 || freeInList ? fmt(STR.hud.card.bays, { count: card.bays, limit: card.bayLimit })
            : fmt(STR.hud.card.baysFree, { count: card.bays, free: card.freeBays, limit: card.bayLimit })).map((part) => <span key={part}>{part}</span>)}
        </div>
        <div>{fmt(STR.hud.card.drones, { count: card.drones })}</div>
        {card.cargo > 0 ? <div data-part="card-cargo">{fmt(STR.hud.card.cargo, { count: card.cargo })}</div> : null}
        <div>{fmt(STR.hud.card.gate, { level: card.gateLevel })}</div>
        {card.extensionSize === undefined ? null : (
          <div data-part="card-roof-extension">{STR.hud.extension.installed} · {STR.hud.extension.traits[card.extensionSize]}</div>
        )}
        {challenge || card.extensionCandidates === undefined ? null : (
          <button class="business-action" type="button" data-part="extend-station" onClick={() => actions.clickBuild('extendStation')}>
            {STR.hud.extension.choose}
          </button>
        )}
        <div data-part="card-takeoff">{fmt(STR.hud.takeoffQueue, { count: card.takeoffWaiting })}</div>
        <div data-part="card-holding">{fmt(STR.hud.holding, { count: card.holding })}</div>
        {challenge || card.decorations === null ? null : (
          <details class="card-block" data-part="card-decoration">
            <summary>{STR.cityLife.decoration}</summary>
            {card.decorations.souvenirs.length > 0 && <>
              <small data-part="souvenir-terms">{fmt(STR.cityLife.souvenirTerms, { balance: card.decorations.balance })}</small>
              {card.decorations.souvenirs.map(({ id }) => {
                const selected = card.decorations?.selected === id;
                return <div class="decoration-choice souvenir" key={id}>
                  <svg width="64" height="32" aria-hidden="true" viewBox="0 0 24 12" shape-rendering="crispEdges">
                    {ROOF_ART[id].map(([x, y, width, height, color], i) =>
                      <rect key={i} x={x} y={y} width={width} height={height} fill={BASE_COLORS[color]} />)}
                  </svg>
                  <button type="button" class="business-action" data-part={`souvenir-${id}`} aria-pressed={selected} disabled={selected}
                    onClick={() => actions.runNeighborhood({ type: 'decorateStation', station: card.id, decoration: id })}>
                    {fmt(selected ? STR.cityLife.souvenirOn : STR.cityLife.souvenirWear, { name: STR.cityLife.decorations[id] })}
                  </button>
                </div>;
              })}
            </>}
            {card.decorations.choices.map((choice) => (
              <div class="decoration-choice" key={choice.id}>
                <button type="button" class="business-action" data-part={`decorate-${choice.id}`}
                  disabled={choice.locked !== null} title={choice.locked ?? undefined} aria-pressed={choice.id === card.decorations?.selected}
                  aria-describedby={choice.locked === null ? undefined : `decorate-${choice.id}-lock`}
                  onClick={() => actions.runNeighborhood({ type: 'decorateStation', station: card.id, decoration: choice.id })}>{choice.label}</button>
                {choice.locked === null ? null : <small class="decoration-lock" id={`decorate-${choice.id}-lock`} data-part={`decorate-${choice.id}-lock`}>{choice.locked}</small>}
              </div>
            ))}
          </details>
        )}
        <CardRecent recent={card.recent} />
        {card.buySoon === null ? null : <div class="card-block" data-part="card-buy-soon">{card.buySoon}</div>}
        {buyShown ? <CardBuy card={card} info={info} /> : null}
        {/* 飞机飞出去就不能退，这一行时有时无。放在最下面，它出现和消失时上面的购买按钮不动 */}
        {challenge || card.refund === null ? null : (
          <div class="refund" data-part="refund" onClick={() => actions.clickRefund()}>
            {refundLine(card.refund)}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function StationCardView({ d }: { d: UiData }) {
  const challenge = challengePanel.value;
  const sel = selected.value;
  const at = anchor.value;
  if (sel === null || at === null || buildMode.value) return null; // 选屋顶时不显示小卡，免得盖住候选屋顶
  const card = d.stations.find((s) => s.id === sel);
  if (card === undefined) return null;
  // 价签开放之前整排价签都不出现，小卡里的「本站可购买」也一样：开放之前什么都不能买
  const buyShown = d.tagsShown && (challenge === null || (challenge.id !== 'meal-rush' && challenge.id !== 'plaza-ground' && challenge.id !== 'valley-night' && challenge.phase === 'setup'));
  return <CardView card={card} at={at} buyShown={buyShown} info={d.forecast} />;
}

// ---- 地图上：选屋顶时候选屋顶旁边的几行字，鼠标停在小票上的提示 ----
// 位置由 game.ts 算好，放在窗口坐标里，不挡鼠标：点击穿过它们落到地图上。文字离开屋顶时，一条细线连回屋顶。
export function RoofLabels() {
  const list = roofLabels.value;
  if (list.length === 0) return null;
  return (
    <>
      <svg class="roof-leaders" data-part="roof-leaders">
        {list.map((label) =>
          label.leader === null ? null : (
            <g key={label.roof} data-part={`roof-leader-${label.roof}`}>
              <line class="roof-leader" x1={label.leader.x1} y1={label.leader.y1} x2={label.leader.x2} y2={label.leader.y2} />
              <circle class="roof-leader-dot" cx={label.leader.x1} cy={label.leader.y1} r="2.5" />
            </g>
          ),
        )}
      </svg>
      {list.map((label) => (
        <div
          key={label.roof}
          class={label.ok ? 'roof-label' : 'roof-label dim'}
          data-part={`roof-label-${label.roof}`}
          style={`left:${label.x}px;top:${label.y}px;font-size:${label.px}px`}
        >
          {label.lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      ))}
    </>
  );
}

export function OrderTooltip() {
  const t = tooltip.value;
  if (t === null) return null;
  return (
    <div class="map-tooltip" data-part="order-tooltip" style={`left:${t.left}px;top:${t.top}px;font-size:${t.px}px`}>
      {t.text}
    </div>
  );
}

// ---- 下方：系统提示 ----
/** 一个元素在界面里的框，没有这个元素时为 null。页面滚动过时要减去 #hud 的原点，才和摆放用的坐标一致。 */
function boxIn(hud: Element, el: Element | null): Rect | null {
  const r = el?.getBoundingClientRect();
  if (r === undefined || r.width <= 0) return null;
  const origin = hud.getBoundingClientRect();
  return { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height };
}

export function Toast() {
  const t = toast.value;
  const view = windowView.value;
  const corner = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ToastPlace>({ bottom: TOAST_BOTTOM, dx: 0 });
  // 提示和片区纸条、小卡常常同时变：开通片区时纸条多出几行，买了东西小卡变高。提示显示着的时候跟着界面数据重新量
  if (t !== null) void uiData.value;
  useLayoutEffect(() => {
    const hud = corner.current?.closest('#hud') ?? null;
    const size = hud === null || view.strip ? null : boxIn(hud, corner.current?.firstElementChild ?? null);
    if (hud === null || size === null) return;
    const note = boxIn(hud, hud.querySelector('[data-part="district-note"]'));
    const card = boxIn(hud, hud.querySelector('[data-part="card"], [data-part="ground-card"], [data-part="transfer-card"]'));
    const next = toastPlacement(size, note, card, view.width, view.height, view.scale);
    setPlace((prev) => (prev.bottom === next.bottom && prev.dx === next.dx ? prev : next));
  });
  if (t === null) return null;
  return (
    <div class="corner bc" ref={corner} style={view.strip ? undefined : { left: `calc(50% + ${place.dx}px)`, paddingBottom: `${place.bottom}px` }}>
      <Sheet key={t.id} kind="strip" seed={17} class="block paper toast" part="toast">
        {t.text}
      </Sheet>
    </div>
  );
}

// ---- 菜单 ----
export function Menu({ d }: { d: UiData }) {
  const pickerOpen = mapPickerOpen.value;
  const guide = guideOpen.value;
  const saves = savePanel.value;
  const saveMode = saves?.mode ?? null;
  const mapsButton = useRef<HTMLButtonElement>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const savesButton = useRef<HTMLButtonElement>(null);
  const newGameButton = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const handbookButton = useRef<HTMLButtonElement>(null);
  const settings = settingsOpen.value;
  const handbook = handbookOpen.value;
  const pickerWasOpen = useRef(false);
  const guideWasOpen = useRef(false);
  const settingsWasOpen = useRef(false);
  const handbookWasOpen = useRef(false);
  const previousSaveMode = useRef<typeof saveMode>(null);
  useLayoutEffect(() => {
    if (!pickerOpen && pickerWasOpen.current) mapsButton.current?.focus();
    pickerWasOpen.current = pickerOpen;
  }, [pickerOpen]);
  useLayoutEffect(() => {
    if (!guide && guideWasOpen.current) guideButton.current?.focus();
    guideWasOpen.current = guide;
  }, [guide]);
  useLayoutEffect(() => {
    if (!settings && settingsWasOpen.current) settingsButton.current?.focus();
    settingsWasOpen.current = settings;
  }, [settings]);
  useLayoutEffect(() => {
    if (!handbook && handbookWasOpen.current) handbookButton.current?.focus();
    handbookWasOpen.current = handbook;
  }, [handbook]);
  useLayoutEffect(() => {
    if (saveMode === null && previousSaveMode.current === 'saves') savesButton.current?.focus();
    if (saveMode === null && previousSaveMode.current === 'new') newGameButton.current?.focus();
    previousSaveMode.current = saveMode;
  }, [saveMode]);
  if (!menuOpen.value) return null;
  if (settings) return <SettingsPanel />;
  // 结局纸条的「制作人员」：菜单开着（游戏停着），制作人员页代替菜单
  if (creditsOpen.value) return <CreditsPanel />;
  const challenge = challengePanel.value;
  if (challenge !== null) {
    return (
      <div class="menu-corner">
        <Sheet kind="strip" seed={18} class="block paper menu" part="menu-panel">
          <div class="panel-heading menu-heading">
            <strong>{STR.hud.speed.menu}</strong>
            <PanelClose part="menu-close" onClose={actions.closeMenu} inline />
          </div>
          <div class="menu-list">
            <button type="button" class="menu-item city-menu-item" data-part="menu-resume" onClick={actions.closeMenu}>{STR.hud.menu.resume}</button>
            <button type="button" class="menu-item city-menu-item" data-part="menu-challenge-retry" onClick={actions.retryChallenge}>{STR.challenge.retry}</button>
            <button type="button" class="menu-item city-menu-item" data-part="menu-challenge-return" onClick={actions.returnFromChallenge}>{STR.challenge.return}</button>
            <button type="button" class="menu-item city-menu-item" data-part="menu-settings" ref={settingsButton} onClick={actions.openSettings}>
              {STR.shell.menu.settings}
            </button>
          </div>
        </Sheet>
      </div>
    );
  }
  // 成就：菜单开着，成就代替菜单。内容在成就打开之后下一次算界面数据时到，这一刻还没有就先显示菜单
  if (handbook && d.handbook !== null) return <HandbookPanel view={d.handbook} />;
  if (pickerOpen) return <MapPicker />;
  if (guide) return <TutorialGuide />;
  if (saves !== null) return <SavePanel view={saves} />;
  return (
    <div class="menu-corner">
      <Sheet kind="strip" seed={18} class="block paper menu" part="menu-panel">
        <div class="panel-heading menu-heading">
          <strong>{STR.hud.speed.menu}</strong>
          <PanelClose part="menu-close" onClose={actions.closeMenu} inline />
        </div>
        <div class="menu-list">
          <button type="button" class="menu-item city-menu-item" data-part="menu-title" onClick={actions.backToTitle}>{STR.shell.menu.backToTitle}</button>
          <button type="button" class="menu-item city-menu-item" data-part="menu-resume" onClick={actions.closeMenu}>{STR.hud.menu.resume}</button>
          <button type="button" class="menu-item city-menu-item" data-part="menu-new-game" ref={newGameButton} onClick={actions.openNewGame}>
            {STR.savePanel.newGame.title}
          </button>
          <button type="button" class="menu-item city-menu-item" data-part="menu-maps" ref={mapsButton} onClick={actions.openMapPicker}>
            {STR.mapPicker.title}
          </button>
          {d.board === null ? null : <button type="button" class="menu-item city-menu-item" data-part="menu-dispatch-settings"
            onClick={() => actions.openDispatchSettings('manual')}>{STR.hud.menu.dispatchSettings}</button>}
          {!d.handbookShown ? null : (
            <button type="button" class="menu-item city-menu-item" data-part="menu-handbook" ref={handbookButton} onClick={actions.openHandbook}>
              {STR.handbook.title}
            </button>
          )}
          <button type="button" class="menu-item city-menu-item" data-part="menu-guide" ref={guideButton} onClick={actions.openGuide}>
            {STR.hud.menu.guide}
          </button>
          <button type="button" class="menu-item city-menu-item" data-part="menu-saves" ref={savesButton} onClick={actions.openSavePanel}>
            {STR.savePanel.title}
          </button>
          <button type="button" class="menu-item city-menu-item" data-part="menu-settings" ref={settingsButton} onClick={actions.openSettings}>
            {STR.shell.menu.settings}
          </button>
          {!miniWindowAvailable.value ? null : (
            <button type="button" class="menu-item city-menu-item" data-part="menu-mini-window" onClick={actions.openMiniWindow}>{STR.cityLife.miniWindow}</button>
          )}
          {!dockAvailable.value ? null : (
            <button type="button" class="menu-item city-menu-item" data-part="menu-dock" onClick={() => actions.setDocked(true)}>{STR.strip.dock}</button>
          )}
          <button type="button" class="menu-item city-menu-item" data-part="menu-quit" onClick={actions.quit}>
            {STR.hud.menu.quit}
          </button>
        </div>
      </Sheet>
    </div>
  );
}

// ---- 同一个浏览器里另有页面在运行 ----
export function BlockedNotice() {
  return (
    <div class="blocked">
      <Sheet kind="strip" seed={19} class="block paper toast" part="blocked">
        {STR.system.otherPage}
      </Sheet>
    </div>
  );
}

// ---- 地图画不出来 ----
export function MapFailedNotice() {
  return (
    <div class="blocked">
      <Sheet kind="strip" seed={19} class="block paper toast" part="map-failed">
        {STR.system.noWebGl}
      </Sheet>
    </div>
  );
}

// ---- 试玩版结束页显示着时：结束页，从它打开的存档面板，系统提示 ----
function DemoEndLayer() {
  const saves = savePanel.value;
  return (
    <>
      <DemoEndScreen />
      {saves === null ? null : <SavePanel view={saves} />}
      <Toast />
      {mapFailed.value ? <MapFailedNotice /> : null}
    </>
  );
}

// ---- 标题画面开着时：标题画面，从它打开的面板，系统提示 ----
function TitleLayer() {
  const saves = savePanel.value;
  return (
    <>
      <TitleScreen />
      {mapPickerOpen.value ? <MapPicker /> : null}
      {saves === null ? null : <SavePanel view={saves} />}
      {settingsOpen.value ? <SettingsPanel /> : null}
      {creditsOpen.value ? <CreditsPanel /> : null}
      <Toast />
      {mapFailed.value ? <MapFailedNotice /> : null}
    </>
  );
}

// ---- 全部 ----
function AirspaceMap() {
  const view = airspaceMap.value;
  if (view === null) return null;
  const points = view.outline.map(({ x, y }) => `${x},${y}`).join(' ');
  return (
    <svg class="airspace-overlay" data-part="airspace-overlay" data-phase={view.phase} aria-hidden="true">
      <defs>
        <pattern id="airspace-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="10" />
        </pattern>
      </defs>
      <polygon class="airspace-edge" points={points} />
      <polygon class="airspace-zone" points={points} />
    </svg>
  );
}

/** 窄条界面（strip-panel.tsx）：标题画面和试玩版的结束页也在它的右栏里，不另开一页。 */
function StripLayer() {
  const d = uiData.value;
  if (d === null) return null;
  return (
    <>
      <StripHud d={d} buy={(card) => <CardBuy card={card} info={null} />} />
      <OrderTooltip />
      <Toast />
      {mapFailed.value ? <MapFailedNotice /> : null}
    </>
  );
}

export function Hud() {
  if (blocked.value) return <BlockedNotice />;
  if (windowView.value.strip) return <StripLayer />;
  if (titleOpen.value) return <TitleLayer />;
  // 试玩版停在最后一次日结之后，日结小票收起就换成结束页。完整版里 demoEnd 一直是 null
  if (demoEnd.value !== null && !dayEndOpen.value) return <DemoEndLayer />;
  const d = uiData.value;
  if (d === null) return null;
  const challenge = challengePanel.value;
  const career = challenge === null;
  const active = challenge?.phase !== 'complete';
  return (
    <>
      <AirspaceMap />
      <ValleyNightNodes />
      {career ? <OpenTags d={d} /> : null}
      <Ticket d={d} />
      <Schedule d={d}>{career ? <><RouteReplayStrip /><PeakStart peak={d.peak} /></> : null}</Schedule>
      <SpeedStrip />
      <div class="corner bl">
        <div class="bl-stack">
          <UpgradePanel d={d} />
          {career ? <BusinessPanel d={d} /> : null}
          {career ? <ProcurementPanel view={d.procurement} /> : null}
          {career || d.dispatcher === null || !dispatcherOpen.value || !active ? null
            : <DispatcherPanel view={d.dispatcher} initialPeriod={challenge?.id === 'rain-shift' ? 3 : 0} />}
          {career && operatingWeekOpen.value && d.operatingWeek !== null ? <OperatingWeekPanel view={d.operatingWeek} /> : null}
          {career && d.districtActivities !== null ? <DistrictActivitiesPanel view={d.districtActivities} south={d.southFair} /> : null}
          <PadForecast d={d} />
          {buildMode.value && buildKind.value === 'extendStation' ? (
            <Sheet kind="strip" seed={34} class="block paper pad-forecast" part="roof-extension-mode">
              <div class="panel-heading">
                <span>{STR.hud.extension.prompt}</span>
                <PanelClose part="cancel-extension" label={STR.hud.cancelBuild} onClose={actions.cancelBuild} inline />
              </div>
            </Sheet>
          ) : null}
          {buildMode.value && buildKind.value === 'buildStation' ? (
            <Sheet kind="strip" seed={33} class="block paper pad-forecast" part={d.lastStationSlot ? 'last-station-slot' : 'build-mode'}>
              <div class="panel-heading">
                <span>{d.lastStationSlot ? STR.hud.price.lastStationSlot : d.buildPrompt}</span>
                <PanelClose part="cancel-build" label={STR.hud.cancelBuild} onClose={actions.cancelBuild} inline />
              </div>
            </Sheet>
          ) : null}
          {career && buildMode.value && buildKind.value === 'buildGroundStation' ? <GroundBuildMode d={d} /> : null}
          {career && buildMode.value && buildKind.value === 'buildTransferStation' ? <TransferBuildMode d={d} /> : null}
          <PriceTags d={d} />
        </div>
        {career ? <DistrictNote d={d} /> : null}
      </div>
      <RoofLabels />
      {career ? <GroundNodeTags /> : null}
      {career ? <TransferSpotTags /> : null}
      {active ? <StationCardView d={d} /> : null}
      {career ? <GroundCardView d={d} /> : null}
      {career ? <TransferCardView d={d} /> : null}
      {active && (career || challenge.id === 'double-peak' || challenge.id === 'plaza-relay' || (challenge.id === 'first-shift' && challenge.phase === 'setup'))
        ? <BoardPanel d={d} career={career} /> : null}
      {career && dispatcherOpen.value && d.dispatcher !== null ? (
        <div class="corner rm open plan">
          <DispatcherPanel view={d.dispatcher} onShowManual={() => actions.openDispatchSettings('manual')} />
        </div>
      ) : null}
      {career ? <>
        <SummaryTicket d={d} />
        <DayEndTicket d={d} />
        <ForecastSheet d={d} />
        <TipNote d={d} />
        <EndingNote d={d} />
      </> : <ChallengePanel view={challenge} onStart={actions.startChallenge} onPlan={actions.planChallenge}
        onRetry={actions.retryChallenge} onReturn={actions.returnFromChallenge}
        onBuildPad={challenge.id === 'water-market' && d.padBuild !== null ? () => actions.clickBuild('buildLandingPad') : undefined}
        onOpenDispatcher={challenge.id === 'rain-shift' ? actions.clickDispatcher : undefined}
        onOpenUpgrades={challenge.id === 'rain-shift' ? actions.clickUpgrades : undefined}
        onPrioritizeMealBatch={challenge.id === 'meal-rush' ? actions.prioritizeChallengeMeal : undefined}
        onEastPlan={challenge.id === 'east-trains' ? actions.setEastTrainsPlan : undefined}
        onBuildStation={challenge.id === 'twin-ferries' ? () => actions.clickBuild() : undefined}
        onPlazaPlan={challenge.id === 'plaza-ground' ? actions.setPlazaGroundPlan : undefined}
        onValleyPlan={challenge.id === 'valley-night' ? actions.setValleyNightPlan : undefined}
        focusedDistrict={mapFocus.value} onFocusDistrict={mapFailed.value ? undefined : actions.focusChallengeDistrict}
        airspaceFocused={mapFocus.value !== null} onFocusAirspace={mapFailed.value ? undefined : actions.focusAirspace}
        onOpenOfficeStation={challenge.id === 'plaza-relay' ? actions.clickOfficeStation : undefined}
        onPractice={actions.selectShiftPractice} onSwitchOrders={actions.switchChallengeOrders} onOriginalOrders={actions.restoreChallengeOrders} onCopyCode={actions.copyChallengeCode}
        onNext={challenge.id === 'first-shift' || challenge.id === 'twin-ferries' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night' || challenge.id === challengeIds.at(-1) ? undefined : actions.nextChallenge} />}
      <OrderTooltip />
      <Toast />
      <Menu d={d} />
      {mapFailed.value ? <MapFailedNotice /> : null}
    </>
  );
}
