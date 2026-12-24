// 片区纸条、便签、结局的提示、地图上的开通价签。
// 部件只读 state.ts 里的界面数据，点击交给 actions。文字全部取自词表。
import { Fragment } from 'preact';
import { useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { LANGUAGE } from '../content/language.ts';
import { STR, fmt } from '../content/strings.ts';
import { starsText } from './note.ts';
import { CARD_SPARE, cardHoldKey, holdCardHeight, holdNote } from './map-layout.ts';
import type { Rect } from './map-layout.ts';
import { MarkUnderline, PanelClose, Sheet, Stars, TagText } from './sheets.tsx';
import { usePaper } from './paper-use.ts';
import { actions, activityDistrict, buildDistrict, buildKind, buildMode, cardHeight, cardHold, cityTravel, creditsOpen, dayEndOpen, districtAnchors, endingOpen, guideOpen, mapFocus, menuOpen, noteBox, officeRoofPreview, summaryPhase, tutorialView, windowView } from './state.ts';
import { OFFICE_STARTER_FLEET } from './tags.ts';
import type { OpenDistrictTag } from './tags.ts';
import type { WindowView } from './state.ts';
import { campusGroupText, openDistrictLabel } from './tags.ts';
import { placeTip, tipSpot, tipTarget, tipTilt, tipWidth } from './tip-anchor.ts';
import type { TipSpot } from './tip-anchor.ts';
import { endingLines } from './tips.ts';
import type { UiData } from './view-model.ts';

/** 纸条正文的几段之间空一个全角空格。 */
const SPLIT = String.fromCodePoint(0x3000);

/** 英文一段一个元素，一行放不下时从两段之间折行（style.css 的 .note-part）。中文照旧是一整段文字。 */
function NoteParts({ text }: { text: string }) {
  if (LANGUAGE === 'zh') return <>{text}</>;
  return <>{text.split(SPLIT).map((part, i) => <Fragment key={i}>{i === 0 ? null : SPLIT}<span class="note-part">{part}</span></Fragment>)}</>;
}

function CampusSetup({ d }: { d: UiData }) {
  const fleet = d.note.campusFleet;
  if (fleet === null) return null;
  const { action } = fleet;
  const text = STR.hud.campus;
  const bundle = action?.kind === 'roof' && action.bundle;
  const choosing = bundle && buildMode.value && buildKind.value === action.build && buildDistrict.value === d.note.district;
  const padText = bundle ? STR.hud.districtNote.bayPadCost : text.padStart;
  const padButton = bundle ? STR.hud.districtNote.bayPadChoose : STR.hud.districtNote.padRoofs;
  const next = action?.kind === 'station' ? action.next : null;
  const gap = action?.kind === 'roof' ? action.shortfall : next?.shortfall ?? 0;
  const budget = action?.kind === 'roof' ? fmt(action.build === 'buildLandingPad' ? padText : text.stationStart, { price: action.total }) : null;
  const short = <GapSlot part="note-campus-gap" sample={fmt(text.gap, { amount: 9999 })} line={gap === 0 || choosing ? null : fmt(text.gap, { amount: gap })} />;
  return (
    <div class="note-extra note-local-setup">
      <span data-part="note-campus-fleet">{fleet.text}</span>
      {/* 选屋顶时不写预算，位置还留着，后面的按钮不挪 */}
      {budget === null ? null : choosing ? <span class="note-held" aria-hidden="true">{budget}</span>
        : <span data-part="note-campus-budget">{budget}</span>}
      {action?.kind === 'roof' ? (
        <span class="note-buy">
          <button type="button" class="note-pad-roofs" data-part={action.build === 'buildLandingPad' ? 'note-campus-pad-roofs' : 'note-campus-roofs'}
            aria-pressed={buildMode.value && buildKind.value === action.build && buildDistrict.value === d.note.district}
            onClick={() => actions.clickBuild(action.build, d.note.district)}>
            {choosing ? STR.hud.cancelBuild : action.build === 'buildLandingPad' ? padButton : text.chooseStation}
          </button>
          {short}
        </span>
      ) : action?.kind === 'station' ? (
        <>
          <button type="button" class="note-pad-roofs" data-part="note-campus-station" onClick={actions.clickCampusStation}>
            {cityTravel.value.current === 'harbor' ? STR.hud.districtNote.islandStation : STR.hud.districtNote.campusStation}
          </button>
          {next === null ? null : (
            <span class="note-buy">
              <button type="button" class="business-action" data-part="note-campus-buy" disabled={gap > 0}
                onClick={() => actions.clickCampusPurchase(action.station, next.type)}>
                {fmt(next.type === 'buyDrone' ? STR.hud.price.addDrone : STR.hud.price.addBay, { price: next.price })}
              </button>
              {short}
            </span>
          )}
        </>
      ) : <span>{text.noSite}</span>}
    </div>
  );
}

/**
 * 按钮右边写还差多少的位置。line 为 null 时也占着同样的宽，这行字出现和消失都不推动按钮。
 * sample 是一个够大的数目写出来的样子，样式按它留宽（style.css 的 .note-gap）。
 */
function GapSlot({ part, sample, line }: { part: string; sample: string; line: string | null }) {
  return (
    <span class="note-gap" data-size={sample}>
      {line === null ? null : <span data-part={part}>{line}</span>}
    </span>
  );
}

function OfficeSetup({ d }: { d: UiData }) {
  const setup = d.officeSetup;
  if (d.note.district !== 1 || setup === null) return null;
  const text = STR.hud.office;
  const placing = buildMode.value && buildKind.value === 'buildStation' && buildDistrict.value === 1;
  return (
    <div class="note-extra note-local-setup" data-part="note-office-setup">
      <span data-part="note-office-setup-budget">{setup.kind === 'roof'
        ? fmt(text.buildFrom, { price: setup.total })
        : fmt(text.fleet, { count: setup.count, target: OFFICE_STARTER_FLEET, price: setup.total })}</span>
      <span class="note-buy">
        {setup.kind === 'roof' ? (
          <button type="button" class="note-pad-roofs" data-part="note-office-build" aria-pressed={placing}
            onClick={() => actions.clickBuild('buildStation', 1)}>{text.chooseRoof}</button>
        ) : setup.buy.ok || setup.buy.reason === 'notEnoughMoney' ? (
          <button type="button" class="business-action" data-part="note-office-buy" disabled={!setup.buy.ok}
            onClick={actions.clickOfficeDrone}>{fmt(text.buyDrone, { price: setup.buy.price })}</button>
        ) : (
          <button type="button" class="note-pad-roofs" data-part="note-office-station" onClick={actions.clickOfficeStation}>{text.viewStation}</button>
        )}
        <GapSlot part="note-office-setup-gap" sample={fmt(text.shortfall, { amount: 9999 })}
          line={setup.shortfall === 0 ? null : fmt(text.shortfall, { amount: setup.shortfall })} />
      </span>
    </div>
  );
}

// ---- 底部：片区纸条，排在价签的右边 ----
// 一行字从片区名写起，片区名和五颗手画的星画在一起，后面接升星的条件和当前值。有几个片区开通时，点片区名换看下一个。
// 有余量或还差几单可写时，下面再加一行小字。星的文字写法留在页面里（看不见），给读屏和复制用。
// 位置由左下角那一行（components.tsx 的 .bl）排，这里只管纸条本身。
export function DistrictNote({ d }: { d: UiData }) {
  const [expanded, setExpanded] = useState(true);
  const n = d.note;
  const canSwitch = d.noteChoices.length > 1;
  const copy = STR.hud.districtNote;
  return (
    <Sheet kind="strip" seed={24} class={expanded ? 'block paper note' : 'block paper note note-collapsed'}
      part={expanded ? 'district-note' : 'district-note-tab'}>
      <div class="note-heading">
        {expanded ? (
          <div data-part="note-line">
            <span class={canSwitch ? 'note-name switch' : 'note-name'} data-part="note-name" onClick={canSwitch ? () => actions.clickNoteName() : undefined}>
              {n.name}
              {canSwitch ? <MarkUnderline seed={60 + n.district} /> : null}
            </span>
            <span class="stars" data-part="stars">
              <Stars filled={n.star} label={starsText(n.star)} />
            </span>
            {STR.common.wordGap}
            <span data-part="note-text"><NoteParts text={n.rest} /></span>
          </div>
        ) : null}
        <button type="button" class="panel-close inline" data-part={expanded ? 'district-note-close' : 'district-note-open'}
          aria-expanded={expanded} onClick={(event) => {
            event.stopPropagation();
            setExpanded((open) => !open);
          }}>{expanded ? copy.collapse : copy.expand}</button>
      </div>
      {expanded ? <DistrictNoteDetails d={d} /> : null}
    </Sheet>
  );
}

/**
 * 小卡打开时量片区纸条在哪里：纸条写几行、排在哪里跟着片区和价签变，小卡按量到的框停在它上方。
 * 三种小卡都在自己的部件里调用，返回上一次量到的框。纸条收起时只剩一个小标签，不用让，为 null。open 为假时小卡没有打开，不量。
 */
export function useNoteBox(open = true): Rect | null {
  useLayoutEffect(() => {
    if (!open) return;
    const note = document.querySelector('[data-part="district-note"]');
    const r = note?.getBoundingClientRect();
    // 量到的是窗口坐标，减去 #hud 的原点才和小卡摆放用的坐标一致，页面滚动过也对得上
    const origin = note?.closest('#hud')?.getBoundingClientRect();
    const next = r === undefined || r.width <= 0 ? null : { x: r.x - (origin?.x ?? 0), y: r.y - (origin?.y ?? 0), w: r.width, h: r.height };
    const prev = noteBox.peek();
    if (next?.x !== prev?.x || next?.y !== prev?.y || next?.w !== prev?.w || next?.h !== prev?.h) noteBox.value = next;
  });
  return noteBox.value;
}

/**
 * 小卡摆放用的高度、要让开的片区纸条和量大小的回调。card 说是哪一张小卡，没有打开时为 null。note 是片区纸条现在的框。
 * 高度和纸条占的地方都只增不减（map-layout.ts 的 holdCardHeight 和 holdNote），关掉再开还是同一张卡时接着用，
 * 按钮留在原处，照着刚才的位置点不会点到旁边一行。换卡和窗口大小变化时重新算，关着的时候到了日结也作废（game.ts 的 checkNotices）。
 * 三种小卡都在自己的部件里调用，并用卡的编号给纸做 key，换卡时重新量。
 */
export function useCardHold(card: string | null, note: Rect | null): { readonly height: number; readonly note: Rect | null; readonly onSize: (size: { readonly h: number }) => void } {
  const view = windowView.value;
  const key = card === null ? null : cardHoldKey(card, view);
  useLayoutEffect(() => {
    const now = cardHold.peek();
    if (now === null || now.key !== key) return;
    const next = holdNote(now, note);
    if (next !== now) cardHold.value = next;
  });
  const held = cardHold.value !== null && cardHold.value.key === key ? cardHold.value : null;
  return {
    height: held === null ? cardHeight.value + CARD_SPARE : held.height,
    note: held === null ? note : holdNote(held, note).note,
    onSize: (size) => {
      // cardHeight 是小卡实际的高度，地图上躲开小卡的字按它算
      if (cardHeight.peek() !== size.h) cardHeight.value = size.h;
      if (key === null) return;
      const next = holdCardHeight(cardHold.peek(), key, size.h);
      if (next !== cardHold.peek()) cardHold.value = next;
    },
  };
}

function DistrictNoteDetails({ d }: { d: UiData }) {
  const n = d.note;
  const showingPadRoofs = buildMode.value && buildKind.value === 'buildLandingPad';
  return (
    <>
      {n.extra === null && !n.padRoofs ? null : (
        <div class="note-extra">
          {/* 按钮在前：后面的余量和缺口文字变长变短时按钮不挪 */}
          {n.padRoofs ? (
            <button type="button" class="note-pad-roofs" data-part="note-pad-roofs"
              aria-pressed={showingPadRoofs && buildDistrict.value === null}
              onClick={() => actions.clickBuild('buildLandingPad')}>
              {STR.hud.districtNote.padRoofs}
            </button>
          ) : null}
          {n.extra === null ? null : <span data-part="note-extra"><NoteParts text={n.extra} /></span>}
        </div>
      )}
      {n.opening === null ? null : <div class="note-extra" data-part="note-opening">{n.opening}</div>}
      <OfficeSetup d={d} />
      {d.southMarketSetup === null ? null : (
        <div class="note-extra" data-part="south-market-setup">
          <span>{fmt(STR.southMarket.buildBudget, { price: d.southMarketSetup.total })}</span>
          <button type="button" class="note-pad-roofs" data-part="south-market-roofs"
            aria-pressed={buildMode.value && buildKind.value === 'buildStation' && buildDistrict.value === n.district}
            onClick={() => actions.clickBuild('buildStation', n.district)}>{STR.southMarket.chooseRoof}</button>
        </div>
      )}
      {d.eastStationSetup === null ? null : (
        <div class="note-extra" data-part="east-station-setup">
          <span>{fmt(STR.southMarket.buildBudget, { price: d.eastStationSetup.total })}</span>
          <button type="button" class="note-pad-roofs" data-part="east-station-roofs"
            aria-pressed={buildMode.value && buildKind.value === 'buildStation' && buildDistrict.value === n.district}
            onClick={() => actions.clickBuild('buildStation', n.district)}>{STR.eastStation.chooseRoof}</button>
        </div>
      )}
      {d.districtGuide === null || mapFocus.value !== n.district ? null : (
        <div class="note-extra" data-part="district-guide">{d.districtGuide}</div>
      )}
      {!d.canFocusDistricts ? null : (
        <div class="note-map-actions">
          <button type="button" class="note-pad-roofs" data-part="district-focus" aria-pressed={mapFocus.value === n.district}
            onClick={() => actions.focusMapDistrict(n.district)}>{STR.southMarket.focus}</button>
          {!d.districtActivities?.tabs.some((tab) => tab.district === n.district) ? null : (
            <button type="button" class="note-pad-roofs" data-part={n.district === d.southFair?.district ? 'south-fair-open' : 'district-activities-open'}
              aria-expanded={activityDistrict.value === n.district} onClick={() => {
                if (activityDistrict.value === n.district) actions.closeDistrictActivities();
                else actions.openDistrictActivities(n.district);
              }}>
              {n.district !== d.southFair?.district ? STR.districtActivities.entry
                : d.southFair.entry}
            </button>
          )}
          {/* 看全城排在最后：点了看本区它才出现，前面的按钮不挪 */}
          {mapFocus.value === null ? null : <button type="button" class="note-pad-roofs" data-part="district-overview"
            onClick={() => actions.focusMapDistrict(null)}>{STR.southMarket.overview}</button>}
        </div>
      )}
      <CampusSetup d={d} />
    </>
  );
}

// ---- 便签：贴在它说的东西旁边 ----
// 同一时刻只贴一张。业务通知可以点掉，操作提示有单独的跳过按钮。
// 点订单和订单变红的便签贴在地图上那张小票旁边（位置由地图场景给，见 tip-anchor.ts），
// 调度台、价签、开通价签的便签贴在页面上那个物件旁边，用它排出来的位置。找不到要贴的东西时，贴在日程纸条右端的下面。
export function TipNote({ d }: { d: UiData }) {
  const view = tutorialView.value;
  if (view === null) return null;
  const notice = view.notice;
  if (notice !== null) return <TipSticky key={`${notice.id}-${notice.step}`} id={notice.id} text={notice.text} d={d} />;
  if (guideOpen.value || menuOpen.value || summaryPhase.value === 'open' || dayEndOpen.value || endingOpen.value) return null;
  const coach = view.coach;
  return coach === null ? null : <>
    <CoachTarget id={coach.id} />
    <TipSticky key={coach.id} id={coach.id} text={coach.text} coach d={d} />
  </>;
}

function CoachTarget({ id }: { id: string }) {
  if (id !== 'firstOrder' && id !== 'firstRedOrder' && id !== 'canAddBay' && id !== 'gateBusy') return null;
  const box = tipSpot.value?.anchor;
  if (box === undefined) return null;
  const inset = 6 * windowView.value.scale;
  return <span aria-hidden="true" class="coach-target" data-part="coach-target" style={{
    left: `${box.x - inset}px`, top: `${box.y - inset}px`, width: `${box.w + 2 * inset}px`, height: `${box.h + 2 * inset}px`,
  }} />;
}

/** 便签在窗口里的位置，左上角。 */
interface TipPlace {
  readonly left: number;
  readonly top: number;
}

/** 页面上能挡住便签和推演单的物件：纸条、小票、白板、价签、小卡，位置相对 #hud。skip 里的元素，以及包含它们或被它们包含的元素不算。 */
export function hudRects(hud: HTMLElement, origin: DOMRect, skip: readonly Element[]): Rect[] {
  const out: Rect[] = [];
  for (const node of hud.querySelectorAll('.block, .tag')) {
    if (skip.some((s) => s === node || node.contains(s) || s.contains(node))) continue;
    const r = node.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height });
  }
  return out;
}

/** 目标是纸条上的一个按钮时，同一张纸条上的其余按钮：hudRects 不算目标所在的纸条，便签压到纸条的空白处没有关系，按钮要留着能点。 */
function siblingButtons(part: Element, origin: DOMRect): Rect[] {
  const sheet = part.parentElement?.closest('.block') ?? null;
  if (sheet === null) return [];
  return [...sheet.querySelectorAll('button')].filter((button) => button !== part && !button.contains(part) && !part.contains(button)).map((button) => {
    const r = button.getBoundingClientRect();
    return { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height };
  });
}

/** 便签现在该在哪里：贴在目标旁边，目标不在页面上时贴在日程纸条右端的下面。 */
function placeTipNote(el: HTMLElement, id: string, spot: TipSpot | null, view: WindowView): TipPlace | null {
  const hud = el.parentElement;
  if (hud === null) return null;
  const origin = hud.getBoundingClientRect();
  const s = view.scale;
  const w = el.offsetWidth * s;
  const h = el.offsetHeight * s;
  if (w <= 0 || h <= 0) return null;
  // 便签歪着放，占的地方比它的框大一圈，投影也在框外面：留出这一圈再挑位置
  const grow = 14 * s;
  const near = (anchor: Rect, avoid: readonly Rect[], soft: readonly Rect[], bounds: Rect): TipPlace => {
    const p = placeTip(w + grow, h + grow, anchor, avoid, soft, bounds);
    return { left: p.left + grow / 2, top: p.top + grow / 2 };
  };
  const target = tipTarget(id);
  if (target !== null && (target.kind === 'order' || target.kind === 'station') && spot !== null) {
    // 地图上的小票：不压站和别的小票，不钻到顶部和底部的纸条下面
    const bounds: Rect = { x: 12, y: 104 * s, w: view.width - 24, h: view.height - 104 * s - 96 * s };
    return near(spot.anchor, [...spot.avoid, ...hudRects(hud, origin, [el])], spot.soft, bounds);
  }
  if (target !== null && target.kind === 'part') {
    const part = hud.querySelector(`[data-part="${target.part}"]`);
    const r = part === null ? null : part.getBoundingClientRect();
    if (part !== null && r !== null && r.width > 0 && r.height > 0) {
      const anchor: Rect = { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height };
      const bounds: Rect = { x: 12, y: 12, w: view.width - 24, h: view.height - 24 };
      return near(anchor, [...hudRects(hud, origin, [el, part]), ...siblingButtons(part, origin)], [], bounds);
    }
  }
  const schedule = hud.querySelector('[data-part="schedule"]');
  if (schedule !== null) {
    const r = schedule.getBoundingClientRect();
    return { left: r.right - origin.x - 80 * s - w, top: r.bottom - origin.y + 10 * s };
  }
  return { left: view.width - w - 24 * s, top: 110 * s };
}

/**
 * 一张便签。读了信号的部件只在信号或属性变了时才重新渲染，所以界面数据 d（每秒最多更新十次）也作为属性传进来，
 * 它每次都是新的，便签就每次都重新量一遍位置。
 */
function TipSticky({ id, text, coach = false }: { id: string; text: string; coach?: boolean; d: UiData }) {
  const view = windowView.value;
  const spot = tipSpot.value;
  // 开通价签跟着镜头挪，它旁边的便签也要重新贴
  void districtAnchors.value;
  const paper = usePaper<HTMLDivElement>('sticky', 31);
  const [place, setPlace] = useState<TipPlace | null>(null);
  // 小结小票从右边滑进来的半秒里，便签量到的是它半路上的位置。滑完再量一次，游戏暂停着也会挪到该在的地方
  const [, remeasure] = useReducer((count: number, _event: Event) => count + 1, 0);
  useLayoutEffect(() => {
    const hud = paper.ref.current?.parentElement;
    if (hud == null) return undefined;
    hud.addEventListener('animationend', remeasure);
    return () => hud.removeEventListener('animationend', remeasure);
  }, []);
  // 每次渲染之后重新量：调度台展开收起，价签变宽，窗口变了大小，字体载入完了，便签都跟着挪
  useLayoutEffect(() => {
    const el = paper.ref.current;
    if (el === null) return;
    const next = placeTipNote(el, id, spot, view);
    setPlace((prev) => (prev !== null && next !== null && prev.left === next.left && prev.top === next.top ? prev : next));
  });
  const style: Record<string, string> = {
    ...paper.style,
    width: `${tipWidth(text)}px`,
    left: `${place === null ? 0 : place.left}px`,
    top: `${place === null ? 0 : place.top}px`,
    transform: `scale(${view.scale}) rotate(${tipTilt(id)}deg)`,
    visibility: place === null ? 'hidden' : 'visible',
  };
  const acknowledge = id === 'autoDispatchOn' || id === 'waterTown' || id === 'harbor';
  return (
    <div class={coach ? 'tip sheet tutorial-coach' : 'tip sheet'} data-part="tip" data-tip={id}
      data-tutorial={coach ? id : undefined} ref={paper.ref} style={style} onClick={coach ? undefined : actions.clickTip}>
      {coach ? <>
        <div data-part="coach-message">{text}</div>
        <div class="tutorial-coach-actions">
          <button type="button" class="business-action" data-part={acknowledge ? 'coach-acknowledge' : 'coach-skip'}
            onClick={actions.skipTutorial}>{acknowledge ? STR.tutorial.acknowledge : STR.tutorial.skip}</button>
          <button type="button" class="business-action" data-part="coach-guide" onClick={actions.openGuide}>{STR.tutorial.open}</button>
        </div>
      </> : text}
    </div>
  );
}

// ---- 屏幕中间偏上：结局 ----
export function EndingNote({ d }: { d: UiData }) {
  const credits = creditsOpen.value;
  const creditsButton = useRef<HTMLButtonElement>(null);
  const creditsWasOpen = useRef(false);
  // 制作人员页开着时纸条让出位置，页关上之后纸条回来，焦点回到「制作人员」按钮
  useLayoutEffect(() => {
    if (!credits && creditsWasOpen.current) creditsButton.current?.focus();
    creditsWasOpen.current = credits;
  }, [credits]);
  if (!endingOpen.value || d.ending === null || credits) return null;
  const currentCity = cityTravel.value.current;
  const isOriginal = currentCity === 'original';
  return (
    <div class="corner mc">
      <Sheet kind="strip" seed={22} class="block paper ending" part="ending" onClick={actions.clickEnding}>
        <PanelClose part="ending-close" onClose={actions.clickEnding} />
        {endingLines(d.ending).map((line) => (
          <div key={line}>{line}</div>
        ))}
        {d.openTags.some((tag) => tag.southMarketBudget !== undefined) ? <div>{STR.southMarket.brief}</div> : null}
        {d.endingBreakfastTrial === null ? null : (
          <>
            <div>{fmt(STR.system.endingBreakfastNote, { count: d.endingBreakfastTrial })}</div>
            <button type="button" class="business-action" data-part="ending-breakfast-trial" onClick={(event) => {
              event.stopPropagation();
              actions.clickEndingBreakfast();
            }}>{STR.business.startBreakfastTrial}</button>{' '}
          </>
        )}
        {d.operatingWeek === null ? null : (
          <button type="button" class="business-action" data-part="ending-operating-week" onClick={(event) => {
            event.stopPropagation();
            actions.clickOperatingWeek();
          }}>{STR.operatingWeek.invitation}</button>
        )}{' '}
        {isOriginal ? (
          <button type="button" class="business-action" data-part="ending-switch-city" onClick={(event) => {
            event.stopPropagation();
            actions.switchCity('waterTown');
          }}>
            {STR.city.travelWater}
          </button>
        ) : currentCity === 'waterTown' ? (
          <button type="button" class="business-action" data-part="ending-switch-city" onClick={(event) => {
            event.stopPropagation();
            actions.switchCity('mountain');
          }}>
            {STR.city.travelMountain}
          </button>
        ) : currentCity === 'mountain' ? (
          <button type="button" class="business-action" data-part="ending-switch-city" onClick={(event) => {
            event.stopPropagation();
            actions.switchCity('harbor');
          }}>
            {STR.city.travelHarbor}
          </button>
        ) : null}{' '}
        <button type="button" class="business-action" data-part="ending-credits" ref={creditsButton} onClick={(event) => {
          event.stopPropagation();
          actions.openCredits();
        }}>{STR.shell.ending.credits}</button>
      </Sheet>
    </div>
  );
}

// ---- 地图上：还没开通的片区的开通价签 ----
function OpenTag({ tag, style }: { tag: OpenDistrictTag; style: Record<string, string> }) {
  const { district, price, dim, office } = tag;
  const preparing = office !== undefined && office.readyDay !== null;
  return (
    <Sheet kind="tag" seed={25 + district} class={dim || preparing ? 'tag open-tag dim' : 'tag open-tag'} part={`open-tag-${district}`} style={style}
      button disabled={preparing} attrs={preparing ? { 'aria-describedby': 'office-open-date' } : undefined} onClick={() => actions.clickOpenDistrict(district)}>
      <span class="tag-text">
        <TagText text={openDistrictLabel(district, price, cityTravel.value.current)} />
      </span>
    </Sheet>
  );
}

/**
 * 大学城能连起降点和无人机一起配齐时的开通价签：主按钮是「开通并配齐」，余额不够时不能点，旁边写还差多少。
 * 次要按钮「只开通」字小一号，余额够开通费就能点。下面一行说「配齐」指什么，价格只写在主按钮上。
 */
function CampusOpenTag({ tag, style }: { tag: OpenDistrictTag; style: Record<string, string> }) {
  const { district, price, dim, bundle } = tag;
  if (bundle === undefined) return null;
  const short = bundle.shortfall > 0;
  const words = campusGroupText(bundle, price);
  return (
    <div class="open-tag-group" data-part={`open-group-${district}`} style={style}>
      <div class="open-tag-row">
        <Sheet kind="tag" seed={25 + district} class={short ? 'tag dim' : 'tag'} part={`open-tag-${district}`}
          button disabled={short} onClick={() => actions.clickOpenDistrict(district, true)}>
          <span class="tag-text">
            <TagText text={words.open} />
          </span>
        </Sheet>
        {words.shortfall === null ? null : (
          <Sheet kind="strip" seed={57} class="block paper campus-startup-gap" part="campus-startup-gap">
            {words.shortfall}
          </Sheet>
        )}
      </div>
      <Sheet kind="tag" seed={31 + district} class={dim ? 'tag open-tag-sub dim' : 'tag open-tag-sub'} part={`open-tag-${district}-only`}
        button onClick={() => actions.clickOpenDistrict(district)}>
        <span class="tag-text">
          <TagText text={words.openOnly} />
        </span>
      </Sheet>
      <Sheet kind="strip" seed={52} class="block paper campus-startup-budget" part="campus-startup-budget">
        {words.note}
      </Sheet>
    </div>
  );
}

function OfficePreparation({ tag, style }: { tag: OpenDistrictTag; style: Record<string, string> }) {
  const office = tag.office;
  if (office === undefined) return null;
  const preview = officeRoofPreview.value;
  const text = STR.hud.office;
  return (
    <Sheet kind="strip" seed={53} class="block paper office-preparation" part="office-preparation" style={style}>
      {office.readyDay === null ? null : <div id="office-open-date" data-part="office-open-date">{fmt(text.readyDay, { day: office.readyDay })}</div>}
      {office.budget === null ? null : <>
        <strong data-part="office-startup-budget">{fmt(text.budget, { total: office.budget.total })}</strong>
        <div class="office-cost-breakdown" data-part="office-cost-breakdown">
          {fmt(text.breakdown, { opening: tag.price, station: office.budget.station, fleet: office.budget.fleet })}
        </div>
        {office.budget.shortfall === 0 ? null : (
          <div data-part="office-startup-gap">{fmt(text.shortfall, { amount: office.budget.shortfall })}</div>
        )}
      </>}
      {office.roofs.length === 0 ? null : preview
        ? <PanelClose part="office-roof-preview-close" onClose={actions.closeOfficeRoofPreview} inline />
        : <button type="button" class="business-action" data-part="office-roof-preview" onClick={actions.toggleOfficeRoofPreview} aria-expanded="false">{text.preview}</button>}
    </Sheet>
  );
}

export function OpenTags({ d }: { d: UiData }) {
  const view = windowView.value;
  const anchors = districtAnchors.value;
  return (
    <>
      {d.openTags.map((tag) => {
        const at = anchors.find((a) => a.district === tag.district);
        if (at === undefined) return null;
        const style = { left: `${at.x + at.w / 2}px`, top: `${at.y + at.h / 2}px`, transform: `translate(-50%,-50%) scale(${view.scale})` };
        const officeStyle = { left: style.left, top: `${at.y + at.h / 2 + 28 * view.scale}px`, transform: `translateX(-50%) scale(${view.scale})` };
        return (
          <Fragment key={tag.district}>
            {tag.bundle === undefined ? <OpenTag tag={tag} style={style} /> : <CampusOpenTag tag={tag} style={style} />}
            <OfficePreparation tag={tag} style={officeStyle} />
            {tag.islandBudget === undefined ? null : (
              <Sheet kind="strip" seed={62} class="block paper office-preparation south-market-preview" part="island-preview" style={officeStyle}>
                {fmt(STR.hud.districtNote.islandBudget, { price: tag.islandBudget })}
              </Sheet>
            )}
            {tag.southMarketBudget === undefined ? null : (
              <Sheet kind="strip" seed={55} class="block paper office-preparation south-market-preview" part="south-market-preview" style={officeStyle}>
                <div>{STR.southMarket.preview}</div>
                <strong>{fmt(STR.southMarket.budget, { price: tag.southMarketBudget })}</strong>
              </Sheet>
            )}
            {tag.eastStationBudget === undefined ? null : (
              <Sheet kind="strip" seed={59} class="block paper office-preparation south-market-preview" part="east-station-preview" style={officeStyle}>
                <div>{STR.eastStation.preview}</div>
                <strong data-part="east-station-startup-budget">{fmt(STR.southMarket.budget, { price: tag.eastStationBudget })}</strong>
              </Sheet>
            )}
          </Fragment>
        );
      })}
    </>
  );
}
