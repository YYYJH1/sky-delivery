// 窄条界面的部件：左栏是资金、时刻、片区的星级和当前片区的条件，右栏上面一行是暂停和速度，下面一次放一样东西（strip.ts 的 stripBody）。
// 中间留给地图，地图上的站点和订单照常能点。别的事都回到完整的窗口里做。
// 购买用的几个按钮由 components.tsx 传进来，和站点小卡里是同一套。
import type { ComponentChildren } from 'preact';
import { STR, districtName, fmt, peakName, stationNumeral } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { starsText } from './note.ts';
import { MarkCircle, MarkUnderline, Sheet, Stars } from './sheets.tsx';
import {
  actions,
  activityDistrict,
  boardOpen,
  buildMode,
  businessOpen,
  cityTravel,
  dayEndOpen,
  demoEnd,
  dispatcherOpen,
  docked,
  endingOpen,
  forecastSheet,
  menuOpen,
  officeRoofPreview,
  operatingWeekOpen,
  pickingDistrict,
  procurementOpen,
  routeStrip,
  run,
  selected,
  selectedGround,
  selectedTransfer,
  serviceOpen,
  summaryPhase,
  titleOpen,
  titleView,
  upgradesOpen,
} from './state.ts';
import { stripBody } from './strip.ts';
import './strip.css';
import type { DayEndView, SummaryView, TicketRow } from './tickets.ts';
import type { StationCard, UiData } from './view-model.ts';

/** 词表里几栏之间的全角空格，按它拆成几段，各占各的位置。 */
const SPLIT = String.fromCodePoint(0x3000);

/** 有没有开着一页窄条里画不下的东西。 */
function pageElsewhere(): boolean {
  return menuOpen.value || boardOpen.value || endingOpen.value || forecastSheet.value !== null || pickingDistrict.value || officeRoofPreview.value
    || buildMode.value || upgradesOpen.value || businessOpen.value || procurementOpen.value || serviceOpen.value || dispatcherOpen.value
    || operatingWeekOpen.value || activityDistrict.value !== null || selectedGround.value !== null || selectedTransfer.value !== null
    || summaryPhase.value === 'open' || routeStrip.value !== null;
}

function Word({ name, on, seed, onClick, children }: { name: string; on: boolean; seed: number; onClick: () => void; children: ComponentChildren }) {
  return (
    <button type="button" class={on ? 'word on' : 'word'} data-part={name} aria-pressed={on} onClick={onClick}>
      {children}
      {on ? <MarkUnderline seed={seed} /> : null}
    </button>
  );
}

function StripButton({ part, onClick, children }: { part: string; onClick: () => void; children: ComponentChildren }) {
  return <button type="button" class="business-action strip-action" data-part={part} onClick={onClick}>{children}</button>;
}

function Undock() {
  return docked.value ? <StripButton part="strip-undock" onClick={() => actions.setDocked(false)}>{STR.strip.undock}</StripButton> : null;
}

/** 小票上靠缩进和上一行连着读的名称，排成两列以后换成单独也读得懂的。英文的「准时送达」太长，也换短的。 */
function shortLabel(label: string): string {
  if (label === STR.summary.rows.lateOpen) return STR.strip.lateOpen;
  return label === STR.summary.rows.onTime || label === STR.dayEnd.rows.onTime ? STR.strip.onTime : label;
}

/** 几个数，两列一行：名称在前，数在后。 */
function Figures({ rows, count }: { rows: readonly TicketRow[]; count: number }) {
  return (
    <div class="strip-figures">
      {rows.slice(0, count).map((row) => <div key={row.label}><span>{shortLabel(row.label)}</span><b>{row.value}</b></div>)}
    </div>
  );
}

/** 高峰里一个片区的计数。片区名后面的三个数连在一起，一行放不下时整个换到下一行。 */
function LiveCounts({ counts }: { counts: string }) {
  const [name, ...rest] = counts.split(SPLIT);
  return <div class="strip-live-counts"><span>{name}</span><span>{rest.join(SPLIT)}</span></div>;
}

/** 左栏：资金、时刻、各片区的星级，当前片区升星或保星还差什么。点片区名换一个片区看。 */
function StatusColumn({ d }: { d: UiData }) {
  // 和左上角的小票是同一句：资金，余额，今日收入
  const [, balance, earned] = fmt(STR.hud.ticket, { balance: d.balance, earned: d.earned }).split(SPLIT);
  return (
    <Sheet kind="strip" seed={11} class="block paper strip-col strip-status" part="strip-status">
      <div class="strip-money">{balance}</div>
      <div class="strip-small">{earned}</div>
      <div class="strip-when">
        <span>{fmt(STR.hud.schedule.dayTime, { day: d.day, time: d.clock })}</span>
        {d.peak === null ? null : <b>{peakName(d.peak)}</b>}
      </div>
      <div class="strip-districts">
        {d.districtStars.map((row) => (
          <button type="button" key={row.district} class={row.district === d.note.district ? 'strip-district on' : 'strip-district'}
            data-part={`strip-district-${row.district}`} aria-pressed={row.district === d.note.district} onClick={() => actions.pickNoteDistrict(row.district)}>
            <span>{row.name}</span>
            <Stars filled={row.star} label={starsText(row.star)} />
          </button>
        ))}
      </div>
      {/* 试玩已经走完，后面没有日结了，不再写升星还差什么 */}
      {demoEnd.value === null ? <div class="strip-goal" data-part="strip-goal">{d.note.rest.trim()}</div> : null}
    </Sheet>
  );
}

/** 只列现在买得到的和只差钱的。没有空停机位、已到上限这些原因，完整窗口的站点小卡里写着。 */
function offers(card: StationCard): StationCard {
  // 有几个空闲停机位写在上面停机位一行，购买的一项里不再写
  return { ...card, buy: card.buy.filter((line) => line.reason === null).map((line) => {
    if (line.key !== 'drone') return line;
    const { spec, ...rest } = line;
    return rest;
  }) };
}

function StationBody({ d, card, buy }: { d: UiData; card: StationCard; buy: (card: StationCard) => ComponentChildren }) {
  const picked = selected.value === card.id;
  const text = STR.hud.card;
  // 能开新片区比买什么都要紧，写在最上面，这座站的现状让给它。点开了站点就看站点
  const next = picked ? undefined : d.openTags.find((tag) => tag.ok);
  return (
    <>
      {next === undefined ? null : (
        <div class="strip-small" data-part="strip-open">
          {fmt(docked.value ? STR.strip.openDistrict : STR.strip.openDistrictWeb, { district: districtName(next.district as DistrictIndex, cityTravel.value.current) })}
        </div>
      )}
      <div class="strip-title">
        <span>{fmt(card.landingPad ? text.padTitle : text.title, { station: stationNumeral(card.number) })}</span>
        {picked ? <button type="button" class="link" data-part="strip-station-close" onClick={actions.closeStation}>{STR.hud.closePanel}</button> : null}
      </div>
      {next !== undefined ? null : (
        <>
          <div class="strip-small">
            {card.freeBays === 0
              ? fmt(text.bays, { count: card.bays, limit: card.bayLimit })
              : fmt(text.baysFree, { count: card.bays, free: card.freeBays, limit: card.bayLimit })}
          </div>
          <div class="strip-small strip-pair">
            <span>{fmt(text.drones, { count: card.drones })}</span>
            <span>{fmt(text.gate, { level: card.gateLevel })}</span>
          </div>
        </>
      )}
      {card.buySoon === null ? null : <div class="strip-small" data-part="strip-buy-soon">{card.buySoon}</div>}
      {d.tagsShown ? <div class="strip-buy">{buy(offers(card))}</div> : null}
    </>
  );
}

function DayEndBody({ e }: { e: DayEndView }) {
  const { reward } = e;
  return (
    <>
      <div class="strip-title">
        <span class="strip-pair"><span>{e.title}</span><span>{e.day}</span></span>
        <button type="button" class="link" data-part="strip-dayend-continue" onClick={actions.clickDayEndContinue}>{e.next}</button>
      </div>
      <Figures rows={e.rows} count={reward === null ? 6 : 4} />
      <div class="strip-small strip-lines">{e.lines.slice(0, reward === null ? 2 : 1).map((line) => <div key={line}>{line}</div>)}</div>
      {reward === null ? null : reward.cards.map((card, index) => {
        const chosen = index === reward.selected;
        return (
          <Sheet key={card.kind} kind="sticky" seed={140 + index} class="strip-reward" part={`strip-reward-${card.kind}`} button disabled={reward.locked}
            onClick={() => actions.clickRewardCard(index)} attrs={{ 'aria-pressed': String(chosen) }}>
            <b>{card.name}{chosen ? <MarkCircle seed={120 + index} /> : null}</b>
            <span>{card.effect}</span>
          </Sheet>
        );
      })}
    </>
  );
}

function SummaryBody({ s }: { s: SummaryView }) {
  return (
    <>
      <div class="strip-title strip-pair"><span>{s.title}</span><span>{s.period}</span></div>
      <Figures rows={s.rows} count={6} />
      {s.cleared === null ? null : <div class="strip-small">{s.cleared}</div>}
    </>
  );
}

function Body({ d, buy }: { d: UiData; buy: (card: StationCard) => ComponentChildren }) {
  const card = d.stations.find((s) => s.id === (selected.value ?? d.fallbackStation));
  const kind = stripBody({
    title: titleOpen.value,
    elsewhere: pageElsewhere(),
    demoEnd: demoEnd.value !== null && !dayEndOpen.value,
    picked: selected.value !== null && card !== undefined,
    dayEnd: dayEndOpen.value && d.dayEnd !== null,
    opening: d.manualDispatch,
    live: d.live !== null,
    summary: summaryPhase.value === 'peek' && d.summary !== null,
    shop: d.tagsShown && card !== undefined,
  });
  const text = STR.strip;
  switch (kind) {
    case 'title': return (
      <>
        {titleView.value.lines.map((line) => <div key={line}>{line}</div>)}
        <StripButton part="strip-start" onClick={actions.titleEnter}>{titleView.value.hasCareer ? STR.shell.title.resume : STR.shell.title.start}</StripButton>
      </>
    );
    case 'elsewhere': return (
      <>
        <div>{docked.value ? text.elsewhere : text.elsewhereWeb}</div>
        <StripButton part="strip-back" onClick={actions.stepBack}>{text.back}</StripButton>
      </>
    );
    case 'demoEnd': return <div>{docked.value ? text.ended : text.endedWeb}</div>;
    case 'dayEnd': return d.dayEnd === null ? null : <DayEndBody e={d.dayEnd} />;
    // 完整的界面里这句写在便签上，窄条里不画便签
    case 'opening': return (
      <>
        <div>{STR.tips.firstOrder}</div>
        <div class="strip-small">{text.map}</div>
      </>
    );
    case 'live': return (
      <>
        {d.live?.rows.map((row) => (
          <div key={row.district} class={row.farthest ? 'strip-live far' : 'strip-live'} data-part={`strip-live-${row.district}`}>
            <LiveCounts counts={row.counts} />
            {row.goal === null ? null : <div class="strip-small">{row.goal}</div>}
          </div>
        ))}
      </>
    );
    case 'summary': return d.summary === null ? null : <SummaryBody s={d.summary} />;
    case 'station': return card === undefined ? null : <StationBody d={d} card={card} buy={buy} />;
    case 'idle': return (
      <>
        <div>{text.pick}</div>
        <div class="strip-small">{text.map}</div>
      </>
    );
  }
}

/** 整套窄条界面。d 还没有算出来时只画空的两栏。buy 画一座站点可以购买的几项。 */
export function StripHud({ d, buy }: { d: UiData; buy: (card: StationCard) => ComponentChildren }) {
  const { paused, speed } = run.value;
  const words = STR.hud.speed;
  // 停在标题画面，或者试玩已经走完，时钟不走，暂停和倍速点了也没有用
  const clock = !titleOpen.value && demoEnd.value === null;
  return (
    <>
      <StatusColumn d={d} />
      <Sheet kind="strip" seed={14} class="block paper strip-col strip-panel" part="strip-panel">
        <div class="strip-bar">
          {!clock ? null : (
            <>
              <Word name="pause" on={paused} seed={41} onClick={actions.togglePause}>{words.pause}</Word>
              <Word name="x1" on={!paused && speed === 1} seed={42} onClick={() => actions.setSpeed(1)}>{words.x1}</Word>
              <Word name="x2" on={!paused && speed === 2} seed={43} onClick={() => actions.setSpeed(2)}>{words.x2}</Word>
              <Word name="x3" on={!paused && speed === 3} seed={44} onClick={() => actions.setSpeed(3)}>{words.x3}</Word>
            </>
          )}
          <Undock />
        </div>
        <div class="strip-body" data-part="strip-body"><Body d={d} buy={buy} /></div>
      </Sheet>
    </>
  );
}
