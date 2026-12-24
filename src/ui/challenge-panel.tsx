// 挑战用现有的调度台和价签操作。纸条显示题目、目标与结算。
import { BUSINESS_EXPANSION_V1 } from '../content/business_v1.ts';
import { DEMO } from '../content/edition.ts';
import { LUNCH_STOPS } from './lunch-practice.ts';
import { SHOPS, STR, districtName, fmt } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { shiftPractices, stretchEachText, stretchLineShared } from './challenge-mode.ts';
import type { ChallengeOrdersView, ShiftPractice } from './challenge-mode.ts';
import { EAST_TRAINS_FOCUS, eastTrainsChoices, eastTrainsPlanLines, listedLine } from './challenge-east-trains.ts';
import type { EastTrainsChoice, EastTrainsPlan } from './challenge-east-trains.ts';
import { PLAZA_GROUND_FOCUS, plazaGroundChoices, plazaGroundPlanLines, plazaGroundReasonLine } from './challenge-plaza-ground.ts';
import type { PlazaGroundChoice, PlazaGroundPlan, PlazaGroundReasons, PlazaGroundView } from './challenge-plaza-ground.ts';
import { TWIN_FERRIES_FOCUS, twinFerriesLayoutLine, twinFerriesPickupLines, twinFerriesPrepLines } from './challenge-twin-ferries.ts';
import type { TwinFerriesView } from './challenge-twin-ferries.ts';
import { VALLEY_NIGHT_FOCUS, valleyNightChoices, valleyNightPlanLines } from './challenge-valley-night.ts';
import type { ValleyNightChoice, ValleyNightPlan, ValleyNightView } from './challenge-valley-night.ts';
import { clockText } from './schedule.ts';
import { Sheet } from './sheets.tsx';
import type { ChallengeAirspace } from './state.ts';

const TEXT = STR.challenge;
const PEAKS = ['noon', 'evening'] as const;
/** 开班前地图视角的按钮对准哪几个片区。 */
const FOCUS_DISTRICTS: Readonly<Record<keyof typeof TEXT.stages, readonly number[]>> = {
  'first-shift': [],
  'double-peak': [1, 2],
  'water-market': [1],
  'rain-shift': [2],
  'meal-rush': [1],
  'plaza-relay': [],
  'east-trains': EAST_TRAINS_FOCUS,
  'twin-ferries': TWIN_FERRIES_FOCUS,
  'plaza-ground': PLAZA_GROUND_FOCUS,
  'valley-night': VALLEY_NIGHT_FOCUS,
};
/** 不在六关顺序里的几关：通过之后没有下一关，也不写调度挑战六关全部通过。 */
const SIDE_STAGES: readonly (keyof typeof TEXT.stages)[] = ['first-shift', 'twin-ferries', 'plaza-ground', 'valley-night'];
/** 题面在水乡的几关，片区的名字按水乡写。 */
const WATER_TOWN_STAGES: readonly (keyof typeof TEXT.stages)[] = ['water-market', 'twin-ferries'];
/** 题面在山城的关，片区的名字按山城写。 */
const MOUNTAIN_STAGES: readonly (keyof typeof TEXT.stages)[] = ['valley-night'];

/** 这一关的片区名按哪座城写。 */
function stageCity(id: keyof typeof TEXT.stages): 'original' | 'waterTown' | 'mountain' {
  return MOUNTAIN_STAGES.includes(id) ? 'mountain' : WATER_TOWN_STAGES.includes(id) ? 'waterTown' : 'original';
}
const RAIN_EFFECT = fmt(TEXT.rainEffect, {
  orders: Math.round(100 * (BUSINESS_EXPANSION_V1.rainOrders - 1)),
  speed: Math.round(100 * (1 - BUSINESS_EXPANSION_V1.rainSpeed)),
});

interface ChallengeGoalView {
  readonly key: keyof typeof TEXT.goals;
  readonly target: number;
  /** 这个目标自己的进阶线，没有时用整关的。 */
  readonly stretchTarget?: number;
  readonly orderSpan: { readonly start: number; readonly end: number };
  readonly missedCluster: {
    readonly district: number;
    readonly orderSpan: { readonly start: number; readonly end: number };
    readonly missed: number;
    readonly side?: 'east' | 'west';
  } | null;
  readonly result: {
    readonly n: number;
    readonly onTime: number;
    readonly late: number;
    readonly cancelled: number;
    readonly pending: number;
    readonly shortfall: number;
    readonly passed: boolean;
  } | null;
}

type MealBatchNumber = 1 | 2;

interface MealBatchView {
  readonly batchNumber: MealBatchNumber;
  readonly step: number;
  readonly opensAt: number;
  readonly closesAt: number;
  readonly count: number;
  readonly pending: number;
  readonly canPrioritize: boolean;
  readonly prioritized: boolean;
}

export interface ChallengePanelView {
  readonly lunch?: import('./lunch-practice.ts').LunchPlan;
  readonly id: keyof typeof TEXT.stages;
  readonly phase: 'setup' | 'running' | 'complete';
  readonly budget: number;
  readonly remainingBudget: number;
  readonly stretchTarget: number | null;
  readonly stations: number;
  readonly drones: number;
  readonly goals: readonly ChallengeGoalView[];
  readonly oldStreet: { readonly n: number; readonly onTime: number } | null;
  readonly triggeredAt: number | null;
  readonly mealBatches: readonly MealBatchView[] | null;
  readonly mealOrdinaryPending?: number | null;
  /** 老街首班值班纸条和结算纸条上只读的一行「调度策略　{卡名}」。别的挑战为 null，不写这一行。 */
  readonly dispatchLine: string | null;
  /** 这一班是第一次通过：结算纸条多一行，说解锁了屋顶装饰信号旗。没给按不是第一次通过处理。 */
  readonly firstClear?: boolean;
  readonly airspace: ChallengeAirspace | null;
  /** 东站两班车开班前选的做法。别的挑战为 null。 */
  readonly eastTrains: { readonly plan: EastTrainsPlan } | null;
  /** 东站两班车另列的一项成绩，不计入通关。别的挑战为 null。 */
  readonly listed: { readonly rate: number | null } | null;
  /** 双渡口开班前建好的站：站位、每处站的屋顶和飞机、还能配几架。别的挑战为 null。 */
  readonly twinFerries: TwinFerriesView | null;
  /** 双渡口开班前建站的入口：现在允许的屋顶里最低的价格，以及余额够不够。没有能建的屋顶，或者不是双渡口时为 null。 */
  readonly twinBuild?: { readonly price: number; readonly dim: boolean } | null;
  /** 广场地面配送开班前选的派单方式和补机，以及补机的价格。别的挑战为 null。 */
  readonly plazaGround: PlazaGroundView | null;
  /** 广场地面配送和谷地夜市开班后、结算前，还没送达也没取消的订单里各原因各有几单，值班纸条上数成一行。别的挑战和别的时候为 null。没给按 null 处理。 */
  readonly plazaReasons?: PlazaGroundReasons | null;
  /** 谷地夜市开班前选的车库路口、派单方式和购买，以及各项的价格。别的挑战为 null。 */
  readonly valleyNight: ValleyNightView | null;
  /** 这一班用的订单。没给按原来的订单处理，纸条上不写挑战码。 */
  readonly orders?: ChallengeOrdersView | null;
  readonly practice?: ShiftPractice;
  readonly ferryReturn?: { readonly onTime: number; readonly total: number };
  readonly passed: boolean | null;
  readonly stretch: boolean | null;
}

export interface ChallengePanelProps {
  readonly view: ChallengePanelView;
  readonly onStart: () => void;
  readonly onPlan: (peak: 'noon' | 'evening') => void;
  readonly onBuildPad?: () => void;
  readonly onOpenDispatcher?: () => void;
  readonly onOpenUpgrades?: () => void;
  readonly onPrioritizeMealBatch?: (batchNumber: MealBatchNumber) => void;
  /** 东站两班车开班前改选择：东站留机、向南岸借几架、接哪一班。 */
  readonly onEastPlan?: (change: Partial<EastTrainsPlan>) => void;
  /** 双渡口开班前进入选屋顶建站。 */
  readonly onBuildStation?: () => void;
  /** 广场地面配送开班前改选择：派单方式，是否给写字楼站补一架无人机。 */
  readonly onPlazaPlan?: (change: Partial<PlazaGroundPlan>) => void;
  /** 谷地夜市开班前改选择：车库的路口，派单方式，买什么。 */
  readonly onValleyPlan?: (change: Partial<ValleyNightPlan>) => void;
  readonly focusedDistrict?: number | null;
  readonly onFocusDistrict?: (district: number | null) => void;
  readonly airspaceFocused?: boolean;
  readonly onFocusAirspace?: () => void;
  readonly onOpenOfficeStation?: () => void;
  /** 换到编号表里的下一套订单。 */
  readonly onSwitchOrders?: () => void;
  readonly onPractice?: (key: ShiftPractice | null) => void;
  /** 换回关卡原来的订单。 */
  readonly onOriginalOrders?: () => void;
  /** 复制挑战码。 */
  readonly onCopyCode?: () => void;
  readonly onNext?: () => void;
  readonly onRetry: () => void;
  readonly onReturn: () => void;
}

function goalText(goal: ChallengeGoalView): string {
  return fmt(TEXT.goal, { label: TEXT.goals[goal.key], target: goal.target });
}

function goalWindow(goal: ChallengeGoalView): string {
  const { start, end } = goal.orderSpan;
  const first = clockText(start);
  const last = clockText(end);
  return first === last ? fmt(TEXT.arrivalTime, { time: first }) : fmt(TEXT.arrivalWindow, { start: first, end: last });
}

function resultRate(result: NonNullable<ChallengeGoalView['result']>): string {
  return result.n === 0 ? STR.summary.districtNoOrders : fmt(TEXT.rate, {
    onTime: result.onTime,
    total: result.n,
    rate: Math.floor(100 * result.onTime / result.n),
  });
}

function resultLine(result: NonNullable<ChallengeGoalView['result']>): string {
  return result.passed ? STR.metrics.summary.met : fmt(TEXT.shortfall, { count: result.shortfall });
}

function ChallengeGoals({ view }: { readonly view: ChallengePanelView }) {
  const running = view.phase === 'running';
  return (
    <>
      {view.goals.map((goal, index) => (
        <div key={goal.key} data-part={`challenge-${running ? 'running' : 'prep'}-goal-${index}`}>
          {goalText(goal)}
          {view.id === 'double-peak' ? null : <div class="challenge-goal-window">{goalWindow(goal)}</div>}
          {!running || goal.result === null ? null : (
            <div>{fmt(TEXT.runningStatus, { score: resultRate(goal.result), status: resultLine(goal.result) })}</div>
          )}
        </div>
      ))}
    </>
  );
}

/** 老街首班开班后调度台收起，纸条上留一行只读的文字，写现在用的是哪张调度策略的卡。 */
function DispatchCard({ view }: { readonly view: ChallengePanelView }) {
  if (view.dispatchLine === null) return null;
  return <div class="challenge-dispatch-card" data-part="challenge-dispatch-card">{view.dispatchLine}</div>;
}

function RainTrigger({ view }: { readonly view: ChallengePanelView }) {
  if (view.id !== 'rain-shift') return null;
  if (view.triggeredAt === null) {
    return view.phase === 'complete' ? <div class="challenge-help" data-part="challenge-untriggered">{TEXT.untriggered}</div> : null;
  }
  return <div class="challenge-help" data-part="challenge-triggered-at">{fmt(TEXT.triggered, { time: clockText(view.triggeredAt) })}</div>;
}

function AirspaceNotice({ view, airspaceFocused, onFocusAirspace }: Pick<ChallengePanelProps, 'view' | 'airspaceFocused' | 'onFocusAirspace'>) {
  const airspace = view.airspace;
  if (airspace === null) return null;
  const { phase, start, end } = airspace;
  return (
    <div class="challenge-airspace" data-part="challenge-airspace" data-phase={phase}>
      <div class="challenge-airspace-heading" role="status">
        <strong>{TEXT.airspace[phase]}</strong>
        <span>{fmt(TEXT.airspace.range, { start: clockText(start), end: clockText(end) })}</span>
      </div>
      {(phase === 'cleared' && !airspaceFocused) || onFocusAirspace === undefined ? null : (
        <button type="button" class="business-action" data-part="challenge-airspace-focus"
          onClick={onFocusAirspace} aria-pressed={airspaceFocused}>
          {airspaceFocused ? TEXT.airspace.overview : TEXT.airspace.focus}
        </button>
      )}
    </div>
  );
}

/** 东站两班车开班后选择收起，纸条上写出所选的做法：东站留机，向南岸借了几架、接哪一班。什么都没选时不写。 */
function EastTrainsPlanLines({ view }: { readonly view: ChallengePanelView }) {
  const lines = view.eastTrains === null ? [] : eastTrainsPlanLines(view.eastTrains.plan);
  if (lines.length === 0) return null;
  return (
    <div class="challenge-plan-lines" data-part="challenge-east-lines">
      {lines.map(({ key, text }) => <div key={key} data-part={`challenge-east-line-${key}`}>{text}</div>)}
    </div>
  );
}

/** 东站两班车开班前的选择，每组是一排可以按下的小按钮。补机用价签，不在这里。 */
function EastTrainsPlanChoices({ view, onChange }: { readonly view: ChallengePanelView; readonly onChange?: ChallengePanelProps['onEastPlan'] }) {
  if (view.eastTrains === null || onChange === undefined) return null;
  const { staging, loan, trains } = eastTrainsChoices(view.eastTrains.plan);
  const button = (choice: EastTrainsChoice) => (
    <button type="button" key={choice.key} class="business-action" data-part={`challenge-east-${choice.key}`} aria-pressed={choice.pressed}
      onClick={() => onChange(choice.change)}>{choice.text}</button>
  );
  return (
    <div class="challenge-east-plan" data-part="challenge-east-plan">
      <div class="challenge-option-row">{button(staging)}</div>
      <div role="group" aria-labelledby="challenge-east-loan-title">
        <div class="challenge-option-label" id="challenge-east-loan-title">{TEXT.eastTrains.loan}</div>
        <div class="challenge-option-row" data-part="challenge-east-loan">{loan.map(button)}</div>
        {trains === null ? null : <div class="challenge-option-row" data-part="challenge-east-trains">{trains.map(button)}</div>}
      </div>
    </div>
  );
}

/**
 * 广场地面配送开班后选择收起，纸条上写出所选的做法：「派单方式」一行写派单方式，选了补机再写一句。
 * 值班纸条上再加一行数订单原因：还没送达也没取消的订单里，地面配送、等待解禁、绕飞中各有几单，没有的不写，都没有时整行不写。
 */
function PlazaGroundPlanLines({ view }: { readonly view: ChallengePanelView }) {
  if (view.plazaGround === null) return null;
  const reasons = view.phase === 'running' && view.plazaReasons != null ? plazaGroundReasonLine(view.plazaReasons) : null;
  return (
    <div class="challenge-plan-lines" data-part="challenge-plaza-lines">
      {plazaGroundPlanLines(view.plazaGround.plan).map(({ key, text }) => <div key={key} data-part={`challenge-plaza-line-${key}`}>{text}</div>)}
      {reasons === null ? null : <div class="challenge-reasons" data-part="challenge-plaza-reasons">{reasons}</div>}
    </div>
  );
}

/** 广场地面配送开班前的选择：派单方式二选一，按下的那个反白。补一架无人机是一个开关，按钮上写价格。 */
function PlazaGroundPlanChoices({ view, onChange }: { readonly view: ChallengePanelView; readonly onChange?: ChallengePanelProps['onPlazaPlan'] }) {
  if (view.plazaGround === null || onChange === undefined) return null;
  const { modes, extraDrone } = plazaGroundChoices(view.plazaGround);
  const button = (choice: PlazaGroundChoice) => (
    <button type="button" key={choice.key} class="business-action" data-part={`challenge-plaza-${choice.key}`} aria-pressed={choice.pressed}
      onClick={() => onChange(choice.change)}>{choice.text}</button>
  );
  return (
    <div class="challenge-ground-plan" data-part="challenge-plaza-plan">
      <div class="challenge-option-row" data-part="challenge-plaza-modes">{modes.map(button)}</div>
      <div class="challenge-option-row" data-part="challenge-plaza-extra">{button(extraDrone)}</div>
    </div>
  );
}

/**
 * 谷地夜市开班后选择收起，纸条上写出所选的做法：车库的路口，派单方式，再加买了什么，每样一行。
 * 值班纸条上再加一行数订单原因，写法同广场地面配送：地面配送、等待解禁、绕飞中各有几单，没有的不写，都没有时整行不写。
 */
function ValleyNightPlanLines({ view }: { readonly view: ChallengePanelView }) {
  if (view.valleyNight === null) return null;
  const reasons = view.phase === 'running' && view.plazaReasons != null ? plazaGroundReasonLine(view.plazaReasons) : null;
  return (
    <div class="challenge-plan-lines" data-part="challenge-valley-lines">
      {valleyNightPlanLines(view.valleyNight.plan).map(({ key, text }) => <div key={key} data-part={`challenge-valley-line-${key}`}>{text}</div>)}
      {reasons === null ? null : <div class="challenge-reasons" data-part="challenge-valley-reasons">{reasons}</div>}
    </div>
  );
}

/**
 * 谷地夜市开班前的选择：车库建在哪个路口和派单方式各是二选一，按下的那个反白。准备预算买的东西是三个开关，按钮上写价格，
 * 买了再点一下取消，钱不够的变淡。
 */
function ValleyNightPlanChoices({ view, onChange }: { readonly view: ChallengePanelView; readonly onChange?: ChallengePanelProps['onValleyPlan'] }) {
  if (view.valleyNight === null || onChange === undefined) return null;
  const { stations, modes, purchases } = valleyNightChoices(view.valleyNight, view.budget);
  const button = (choice: ValleyNightChoice) => (
    <button type="button" key={choice.key} class={choice.dim ? 'business-action dim' : 'business-action'} data-part={`challenge-valley-${choice.key}`}
      aria-pressed={choice.pressed} onClick={() => onChange(choice.change)}>{choice.text}</button>
  );
  return (
    <div class="challenge-ground-plan" data-part="challenge-valley-plan">
      <div class="challenge-option-inline" role="group" aria-labelledby="challenge-valley-station-title">
        <div class="challenge-option-label" id="challenge-valley-station-title">{TEXT.valleyNight.stationLabel}</div>
        <div class="challenge-option-row" data-part="challenge-valley-stations">{stations.map(button)}</div>
      </div>
      <div class="challenge-option-row" data-part="challenge-valley-modes">{modes.map(button)}</div>
      <div class="challenge-option-row" data-part="challenge-valley-purchases">{purchases.map(button)}</div>
    </div>
  );
}

/** 双渡口开班纸条上的两行取餐点：西岸和东岸各一家店。 */
function TwinFerriesPickups({ view }: { readonly view: ChallengePanelView }) {
  if (view.twinFerries === null) return null;
  return (
    <div class="challenge-twin-pickups" data-part="challenge-twin-pickups">
      {twinFerriesPickupLines().map(({ key, text }) => <div key={key} data-part={`challenge-twin-pickup-${key}`}>{text}</div>)}
    </div>
  );
}

/** 双渡口开班前：现在的站位、还能配几架，大屋顶加一岸时另写合计上限，下面是建站的入口。建站以后价签和站点小卡补停机位和飞机。 */
function TwinFerriesSetup({ view, onBuildStation }: { readonly view: ChallengePanelView; readonly onBuildStation?: ChallengePanelProps['onBuildStation'] }) {
  if (view.twinFerries === null) return null;
  const build = view.twinBuild ?? null;
  return (
    <div class="challenge-twin-setup" data-part="challenge-twin-setup">
      {twinFerriesPrepLines(view.twinFerries).map(({ key, text }) => <div key={key} data-part={`challenge-twin-${key}`}>{text}</div>)}
      {onBuildStation === undefined || build === null ? null : (
        <div class="challenge-actions">
          <button type="button" class={build.dim ? 'business-action dim' : 'business-action'} data-part="challenge-build-station" onClick={onBuildStation}>
            {fmt(STR.hud.price.buildStation, { price: build.price })}
          </button>
        </div>
      )}
    </div>
  );
}

/** 双渡口开班后站位那一行收成只读的文字，值班纸条和结算纸条上写出来。 */
function TwinFerriesLayoutLine({ view }: { readonly view: ChallengePanelView }) {
  if (view.twinFerries === null) return null;
  return <>
    <div class="challenge-plan-lines" data-part="challenge-twin-kind">{twinFerriesLayoutLine(view.twinFerries.kind)}</div>
    {view.ferryReturn && <div data-part="ferry-return-score">
      <strong>{fmt(TEXT.practice.returnScore, view.ferryReturn)}</strong>
      {view.phase === 'complete' && view.ferryReturn.onTime < view.ferryReturn.total && view.twinFerries.kind !== 'split'
        ? <div>{TEXT.practice.returnMiss}</div> : null}
    </div>}
  </>;
}

/** 挑战码一行：标签、码和「复制」。码单独放在一个元素里，复制不了时选中它让玩家自己复制。试玩版没有挑战码。 */
function ChallengeCodeRow({ orders, onCopyCode }: { readonly orders: ChallengeOrdersView; readonly onCopyCode?: () => void }) {
  if (DEMO) return null;
  return (
    <div class="challenge-code" data-part="challenge-code-row">
      <span>{TEXT.code.label}</span>
      <code class="challenge-code-text" data-part="challenge-code">{orders.code}</code>
      {onCopyCode === undefined ? null : (
        <button type="button" class="business-action" data-part="challenge-code-copy" onClick={onCopyCode}>{TEXT.code.copy}</button>
      )}
    </div>
  );
}

/**
 * 开班纸条上的订单一块：换过订单时写编号和成绩单独记录的说明，挑战码和「复制」，
 * 通关过的关卡多一个「更换订单组」，换过订单的多一个「恢复原订单组」。
 */
function OrderSetSetup({ view, onSwitchOrders, onOriginalOrders, onCopyCode }: Pick<ChallengePanelProps, 'view' | 'onSwitchOrders' | 'onOriginalOrders' | 'onCopyCode'>) {
  const orders = view.orders;
  if (orders == null) return null;
  const changed = orders.number !== 0;
  // 试玩版没有挑战码一行。原订单又没有「更换订单组」时，这一块什么也没有，空的一块也占间距
  if (DEMO && !changed && !orders.canSwitch) return null;
  return (
    <div class="challenge-orders" data-part="challenge-orders" data-orders={orders.number}>
      {!changed ? null : (
        <div class="challenge-help" data-part="challenge-orders-help">
          <strong>{fmt(TEXT.orders.label, { orders: orders.number })}</strong>
          <span>{TEXT.orders.help}</span>
        </div>
      )}
      <ChallengeCodeRow orders={orders} onCopyCode={onCopyCode} />
      {!orders.canSwitch && !changed ? null : (
        <div class="challenge-actions">
          {!orders.canSwitch || onSwitchOrders === undefined ? null : (
            <button type="button" class="business-action" data-part="challenge-orders-switch" onClick={onSwitchOrders}>{TEXT.orders.switch}</button>
          )}
          {!changed || onOriginalOrders === undefined ? null : (
            <button type="button" class="business-action" data-part="challenge-orders-original" onClick={onOriginalOrders}>{TEXT.orders.original}</button>
          )}
        </div>
      )}
    </div>
  );
}

/** 结算纸条上的订单一块：换过订单的写这一班的成绩和单独记录的说明，所有的班都写挑战码和「复制」。 */
function OrderSetResult({ view, onCopyCode }: Pick<ChallengePanelProps, 'view' | 'onCopyCode'>) {
  const orders = view.orders;
  if (orders == null) return null;
  const changed = orders.number !== 0;
  const onTime = view.goals.reduce((sum, goal) => sum + (goal.result?.onTime ?? 0), 0);
  const total = view.goals.reduce((sum, goal) => sum + (goal.result?.n ?? 0), 0);
  // 试玩版没有挑战码一行。原订单的结算上这一块什么也没有
  if (DEMO && !changed) return null;
  return (
    <div class="challenge-score challenge-orders" data-part="challenge-orders" data-orders={orders.number}>
      {!changed ? null : (
        <>
          <div class="challenge-score-heading" data-part="challenge-orders-score">
            <span>{fmt(TEXT.orders.score, { orders: orders.number, onTime, total })}</span>
          </div>
          <div class="challenge-score-detail" data-part="challenge-orders-help">{TEXT.orders.help}</div>
        </>
      )}
      <ChallengeCodeRow orders={orders} onCopyCode={onCopyCode} />
    </div>
  );
}

function MealBatches({ view, onPrioritize }: {
  readonly view: ChallengePanelView;
  readonly onPrioritize?: ChallengePanelProps['onPrioritizeMealBatch'];
}) {
  const { mealBatches } = view;
  if (mealBatches === null) return null;
  const running = view.phase === 'running';
  const used = mealBatches.some((batch) => batch.prioritized);
  return (
    <div class="challenge-meal" data-part="challenge-meal-batches">
      {!running || view.mealOrdinaryPending == null ? null : (
        <div data-part="challenge-ordinary-pending">{fmt(TEXT.mealOrdinaryPending, { count: view.mealOrdinaryPending })}</div>
      )}
      {mealBatches.map((batch) => (
        <div key={batch.batchNumber} class="challenge-meal-batch" data-part={`challenge-meal-batch-${batch.batchNumber}`} data-prioritized={String(batch.prioritized)}>
          <div>{fmt(TEXT.mealBatch, { batchNumber: batch.batchNumber, time: clockText(batch.step), count: batch.count })}</div>
          {used ? null : (
            <div class="challenge-goal-window">{fmt(TEXT.mealWindow, { start: clockText(batch.opensAt), end: clockText(batch.closesAt) })}</div>
          )}
          {!running ? null : (
            <>
              {batch.pending === 0 ? null : <div>{fmt(TEXT.mealPending, { count: batch.pending })}</div>}
              {batch.prioritized ? <strong role="status">{TEXT.mealSelected}</strong> : null}
              {onPrioritize === undefined ? null : (
                <button type="button" class="business-action" data-part={`challenge-meal-${batch.batchNumber}`} disabled={!batch.canPrioritize}
                  aria-label={fmt(TEXT.mealActionLabel, { batchNumber: batch.batchNumber })} onClick={() => onPrioritize(batch.batchNumber)}>{TEXT.mealAction}</button>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function ChallengeMapFocus({ view, focusedDistrict, onFocusDistrict }: Pick<ChallengePanelProps, 'view' | 'focusedDistrict' | 'onFocusDistrict'>) {
  const districts = FOCUS_DISTRICTS[view.id];
  if (onFocusDistrict === undefined || districts.length === 0) return null;
  const city = stageCity(view.id);
  return (
    <div class="challenge-focus-controls business-tabs" role="group" aria-label={TEXT.mapView} data-part="challenge-focus-controls">
      <button type="button" class="business-action" data-part="challenge-district-overview" aria-pressed={focusedDistrict == null}
        onClick={() => onFocusDistrict(null)}>{TEXT.mapOverview}</button>
      {districts.map((district) => (
        <button type="button" key={district} class="business-action" data-part={`challenge-district-${district}`}
          aria-pressed={focusedDistrict === district} onClick={() => onFocusDistrict(district)}>{districtName(district as DistrictIndex, city)}</button>
      ))}
    </div>
  );
}

function practiceTitle(view: ChallengePanelView): string {
  return view.practice ? fmt(TEXT.practice.heading, { name: TEXT.practice[view.practice].name }) : TEXT.stages[view.id].title;
}

function ShiftPracticePicker({ view, onPractice }: Pick<ChallengePanelProps, 'view' | 'onPractice'>) {
  const choices = shiftPractices(view.id);
  if (!onPractice || !choices.length || view.orders?.number) return null;
  return (
    <div data-part="shift-practice">
      <div class="challenge-actions">
        <button type="button" class="business-action" data-part="practice-normal" aria-pressed={!view.practice}
          onClick={() => onPractice(null)}>{TEXT.practice.normal}</button>
        {choices.map(key => <button key={key} type="button" class="business-action" data-part={'practice-' + key}
          aria-pressed={view.practice === key} onClick={() => onPractice(key)}>{TEXT.practice[key].name}</button>)}
      </div>
      {view.practice && <div class="challenge-help" data-part="practice-note">{TEXT.practice.notice}</div>}
    </div>
  );
}

function ChallengePrep({ view, onPractice, onPlan, onBuildPad, onOpenDispatcher, onOpenUpgrades, onStart, onReturn, airspaceFocused, onFocusAirspace,
  onOpenOfficeStation, focusedDistrict, onFocusDistrict, onEastPlan, onBuildStation, onPlazaPlan, onValleyPlan, onSwitchOrders, onOriginalOrders, onCopyCode }: ChallengePanelProps) {
  const stage = TEXT.stages[view.id];
  return (
    <div class="corner challenge-corner">
      <Sheet kind="strip" seed={71} class="block paper challenge-paper" part="challenge-prep" attrs={{ role: 'region', 'aria-labelledby': 'challenge-title' }}>
        <h2 class="challenge-title" id="challenge-title">{practiceTitle(view)}</h2>
        <p class="challenge-location" data-part="challenge-location">{stage.area}</p>
        <ShiftPracticePicker view={view} onPractice={onPractice} />
        <TwinFerriesPickups view={view} />
        <div>{fmt(TEXT.fleet, { stations: view.stations, drones: view.drones })}</div>
        {view.budget === 0 ? null : (
          <div class="challenge-budget" data-part="challenge-budget">
            <span>{fmt(TEXT.budget, { amount: view.budget })}</span>
            {view.remainingBudget === view.budget ? null : <span>{fmt(TEXT.remaining, { amount: view.remainingBudget })}</span>}
          </div>
        )}
        <p class="challenge-help challenge-instructions" data-part="challenge-instructions">{view.practice ? TEXT.practice[view.practice].hint : stage.help}</p>
        <ChallengeMapFocus view={view} focusedDistrict={focusedDistrict} onFocusDistrict={onFocusDistrict} />
        <AirspaceNotice view={view} airspaceFocused={airspaceFocused} onFocusAirspace={onFocusAirspace} />
        {view.id === 'rain-shift' ? <div class="challenge-help" data-part="challenge-rain-notice">{RAIN_EFFECT}</div> : null}
        <MealBatches view={view} />
        <div class="challenge-goals">
          <ChallengeGoals view={view} />
        </div>
        {view.practice || view.stretchTarget === null ? null : stretchLineShared(view)
          ? <div class="challenge-help">{fmt(TEXT.stretchGoal, { target: view.stretchTarget })}</div>
          : <div class="challenge-help" data-part="challenge-stretch-each">{stretchEachText(view)}</div>}
        <EastTrainsPlanChoices view={view} onChange={onEastPlan} />
        <PlazaGroundPlanChoices view={view} onChange={onPlazaPlan} />
        <ValleyNightPlanChoices view={view} onChange={onValleyPlan} />
        <TwinFerriesSetup view={view} onBuildStation={onBuildStation} />
        {view.id === 'double-peak' ? (
          <div class="challenge-actions">
            {PEAKS.map((peak) => (
              <button key={peak} type="button" class="business-action" data-part={`challenge-plan-${peak}`} onClick={() => onPlan(peak)}>
                {STR.board.collapsed[peak]}
              </button>
            ))}
          </div>
        ) : null}
        {view.id === 'plaza-relay' ? <div class="challenge-actions">
          <button type="button" class="business-action" data-part="challenge-office-station" onClick={onOpenOfficeStation}>{TEXT.airspace.officeStation}</button>
          <button type="button" class="business-action" data-part="challenge-plan-noon" onClick={() => onPlan('noon')}>{TEXT.airspace.plan}</button>
        </div> : null}
        {/* 老街首班没有午晚两套，这个按钮只展开调度台。文字与广场接驳的「打开调度台」是同一条 */}
        {view.id === 'first-shift' ? <div class="challenge-actions">
          <button type="button" class="business-action" data-part="challenge-open-board" onClick={() => onPlan('noon')}>{TEXT.airspace.plan}</button>
        </div> : null}
        {view.id === 'water-market' && onBuildPad !== undefined ? (
          <div class="challenge-actions">
            <button type="button" class="business-action" data-part="challenge-build-pad" onClick={onBuildPad}>{STR.hud.districtNote.padRoofs}</button>
          </div>
        ) : null}
        {view.id === 'rain-shift' && (onOpenDispatcher !== undefined || onOpenUpgrades !== undefined) ? (
          <div class="challenge-actions">
            {onOpenDispatcher === undefined ? null : (
              <button type="button" class="business-action" data-part="challenge-open-dispatcher" onClick={onOpenDispatcher}>{TEXT.dispatcher}</button>
            )}
            {onOpenUpgrades === undefined ? null : (
              <button type="button" class="business-action" data-part="challenge-open-upgrades" onClick={onOpenUpgrades}>{STR.hud.price.upgrades}</button>
            )}
          </div>
        ) : null}
        <OrderSetSetup view={view} onSwitchOrders={onSwitchOrders} onOriginalOrders={onOriginalOrders} onCopyCode={onCopyCode} />
        <div class="challenge-actions">
          <button type="button" class="business-action challenge-primary" data-part="challenge-start" onClick={onStart}>{view.practice ? TEXT.practice.start : TEXT.start}</button>
          <button type="button" class="business-action" data-part="challenge-return" onClick={onReturn}>{TEXT.return}</button>
        </div>
      </Sheet>
    </div>
  );
}

function ChallengeRunning({ view, onPrioritizeMealBatch, airspaceFocused, onFocusAirspace }: ChallengePanelProps) {
  return (
    <div class="corner challenge-corner">
      <Sheet kind="strip" seed={71} class="block paper challenge-paper challenge-running" part="challenge-running">
        {view.practice && <strong data-part="practice-running">{practiceTitle(view)}</strong>}
        <DispatchCard view={view} />
        <EastTrainsPlanLines view={view} />
        <PlazaGroundPlanLines view={view} />
        <ValleyNightPlanLines view={view} />
        <TwinFerriesLayoutLine view={view} />
        <AirspaceNotice view={view} airspaceFocused={airspaceFocused} onFocusAirspace={onFocusAirspace} />
        <div aria-live="polite">
          <ChallengeGoals view={view} />
          <RainTrigger view={view} />
        </div>
        <MealBatches view={view} onPrioritize={onPrioritizeMealBatch} />
      </Sheet>
    </div>
  );
}

function retryAction(view: ChallengePanelView, goal: ChallengeGoalView): string {
  const { retryHint } = TEXT;
  const cluster = goal.missedCluster;
  if (goal.key === 'market-peak' && cluster?.side !== undefined &&
      view.goals.some(({ key, result }) => key === 'old-street-shift' && result?.passed)) {
    return retryHint.marketRoof[cluster.side];
  }
  if (goal.key === 'meal-contract' && view.mealBatches !== null) {
    const remaining = view.mealBatches.filter(({ prioritized }) => !prioritized);
    const batch = remaining.find(({ step }) => step === cluster?.orderSpan.start) ?? (remaining.length === 1 ? remaining[0] : undefined);
    if (batch !== undefined) return fmt(retryHint.mealBatch, { time: clockText(batch.step), batch: batch.batchNumber });
  }
  return retryHint.goals[goal.key];
}

function ChallengeRetryHint({ view, goal, index }: { readonly view: ChallengePanelView; readonly goal: ChallengeGoalView; readonly index: number }) {
  const { retryHint } = TEXT;
  const cluster = goal.missedCluster;
  let summary: string | null = null;
  if (cluster !== null) {
    const name = districtName(cluster.district as DistrictIndex, stageCity(view.id));
    const district = cluster.side === undefined ? name : fmt(retryHint.side[cluster.side], { district: name });
    const start = clockText(cluster.orderSpan.start);
    const end = clockText(cluster.orderSpan.end);
    summary = start === end ? fmt(retryHint.atTime, { district, time: start, count: cluster.missed })
      : fmt(retryHint.inWindow, { district, start, end, count: cluster.missed });
  }
  return (
    <div class="challenge-retry-hint" data-part={`challenge-retry-hint-${index}`}>
      {summary === null ? null : <div data-part={`challenge-retry-cluster-${index}`}>{summary}</div>}
      <div><strong>{retryHint.title}</strong>{retryAction(view, goal)}</div>
    </div>
  );
}

function ChallengeResult({ view, onNext, onRetry, onReturn, onCopyCode }: ChallengePanelProps) {
  // 换过订单的一班不计入通关，没有「下一关」，纸条上也不写首次通过和全部通过
  const original = !view.practice && (view.orders?.number ?? 0) === 0;
  const canAdvance = original && view.passed === true && onNext !== undefined;
  const mealChoice = view.mealBatches?.find((batch) => batch.prioritized);
  const listed = listedLine(view.listed);
  return (
    <div class="corner mc challenge-result-corner">
      <Sheet kind="slip" seed={72} depth={5} class="block slip challenge-paper challenge-result" part="challenge-result"
        attrs={{ role: 'region', 'aria-labelledby': 'challenge-title' }}>
        <h2 class="challenge-title" id="challenge-title">{practiceTitle(view)}</h2>
        <div class="challenge-status" data-part="challenge-result-status">{view.passed === true ? (view.practice ? TEXT.practice.passed : TEXT.passed)
          : (view.practice ? TEXT.practice.missed : TEXT.missed)}</div>
        {view.practice && <div class="challenge-help" data-part="practice-note">{TEXT.practice.notice}</div>}
        {!view.practice && view.stretch === true ? <div class="challenge-status" data-part="challenge-advanced">{TEXT.advanced}</div> : null}
        {/* 信号旗要等结局之后才能装，试玩版到不了结局，不提它 */}
        {!DEMO && original && view.passed === true && view.firstClear === true ? <div class="challenge-status" data-part="challenge-first-clear">{TEXT.firstClear}</div> : null}
        {original && view.passed === true && onNext === undefined && !SIDE_STAGES.includes(view.id)
          ? <div class="challenge-status" data-part="challenge-cleared">{TEXT.allCleared}</div> : null}
        <DispatchCard view={view} />
        <EastTrainsPlanLines view={view} />
        <PlazaGroundPlanLines view={view} />
        <ValleyNightPlanLines view={view} />
        <TwinFerriesLayoutLine view={view} />
        {view.goals.map((goal, index) => {
          const result = goal.result;
          if (result === null) return null;
          return (
            <div class="challenge-score" key={goal.key} data-part={`challenge-goal-${index}`}>
              <div class="challenge-score-heading">
                <strong>{TEXT.goals[goal.key]}</strong>
                <span>{fmt(TEXT.target, { target: goal.target })}</span>
              </div>
              {view.id === 'double-peak' ? null : <div class="challenge-goal-window">{goalWindow(goal)}</div>}
              <div class="challenge-score-heading">
                <span>{resultRate(result)}</span>
                <span>{resultLine(result)}</span>
              </div>
              <div class="challenge-score-detail">{fmt(TEXT.otherOrders, { late: result.late, cancelled: result.cancelled, pending: result.pending })}</div>
              {result.passed ? null : <ChallengeRetryHint view={view} goal={goal} index={index} />}
            </div>
          );
        })}
        {view.oldStreet === null ? null : (
          <div class="challenge-score" data-part="challenge-comparison">
            {fmt(TEXT.oldStreet, { onTime: view.oldStreet.onTime, total: view.oldStreet.n })}
          </div>
        )}
        {listed === null ? null : <div class="challenge-score challenge-listed" data-part="challenge-listed">{listed}</div>}
        <RainTrigger view={view} />
        {view.mealBatches === null ? null : (
          <div class="challenge-score" data-part="challenge-meal-choice" data-batch={mealChoice?.batchNumber}>
            {mealChoice === undefined ? TEXT.mealUnused : fmt(TEXT.mealChoice, { batchNumber: mealChoice.batchNumber })}
          </div>
        )}
        <OrderSetResult view={view} onCopyCode={onCopyCode} />
        <div class="challenge-actions">
          {!canAdvance ? null : <button type="button" class="business-action challenge-primary" data-part="challenge-next" onClick={onNext}>{TEXT.next}</button>}
          <button type="button" class={canAdvance ? 'business-action' : 'business-action challenge-primary'} data-part="challenge-retry" onClick={onRetry}>{TEXT.retry}</button>
          <button type="button" class="business-action" data-part="challenge-return" onClick={onReturn}>{TEXT.return}</button>
        </div>
      </Sheet>
    </div>
  );
}

function LunchPanel({ view, onStart, onReturn, onRetry, onPrioritizeMealBatch, focusedDistrict, onFocusDistrict }: ChallengePanelProps) {
  const plan = view.lunch!;
  const copy = TEXT.lunch;
  const previous = plan.previous;
  const done = view.phase === 'complete';
  const setup = view.phase === 'setup';
  const delta = (n: number) => n > 0 ? '+' + n : String(n);
  const meals = view.goals[0]?.result?.onTime ?? 0;
  const ordinary = view.goals[1]?.result?.onTime ?? 0;
  return (
    <div class={done ? 'corner mc challenge-result-corner' : 'corner challenge-corner'}>
      <Sheet kind={done ? 'slip' : 'strip'} seed={71} class={'block challenge-paper ' + (done ? 'slip challenge-result' : 'paper')}
        part={'lunch-' + view.phase} attrs={{ role: 'region', 'aria-labelledby': 'lunch-title' }}>
        <h2 class="challenge-title" id="lunch-title">{copy.title}</h2>
        {setup ? <>
          <p class="challenge-help">{copy.help}</p>
          <ChallengeMapFocus view={view} focusedDistrict={focusedDistrict} onFocusDistrict={onFocusDistrict} />
          <div class="challenge-actions lunch-options">
            {view.mealBatches?.map(b => (
              <button key={b.batchNumber} type="button" data-part={'lunch-batch-' + b.batchNumber}
                aria-pressed={b.batchNumber === plan.batch} onClick={() => onPrioritizeMealBatch?.(b.batchNumber)}
                class={b.batchNumber === plan.batch ? 'business-action challenge-primary' : 'business-action'}>
                {fmt(copy.batch, { batch: b.batchNumber })} · {fmt(copy.stop, {
                  shop: SHOPS[LUNCH_STOPS[b.batchNumber - 1]!.shop]!.name, count: LUNCH_STOPS[b.batchNumber - 1]!.buildings.length,
                })}<br />
                {fmt(copy.when, { time: clockText(b.step), count: b.count })}
              </button>
            ))}
          </div>
        </> : null}
        <div class="challenge-goals">{copy.target}</div>
        {done ? <>
          {previous ? <div class="challenge-score" data-part="lunch-previous">
            <strong>{fmt(copy.last, { batch: previous.batch })}</strong>
            <div>{fmt(copy.result, { meals: previous.meals, ordinary: previous.ordinary })}</div>
          </div> : null}
          <div class="challenge-score" data-part="lunch-current">
            <strong>{fmt(copy.now, { batch: plan.batch })} · {view.passed ? STR.metrics.summary.met : TEXT.missed}</strong>
            <div>{fmt(copy.result, { meals, ordinary })}</div>
          </div>
          <div data-part="lunch-next">{copy.next}{STR.common.sentenceGap}{plan.progress}</div>
          {previous ? <div data-part="lunch-delta">{fmt(copy.change, {
            meals: delta(meals - previous.meals), ordinary: delta(ordinary - previous.ordinary),
          })}</div> : null}
        </> : <>
          <strong aria-live="polite">{fmt(copy.selected, { batch: plan.batch })}</strong>
          {setup ? null : view.mealBatches?.map(b => (
            <div key={b.batchNumber}>{fmt(copy.batch, { batch: b.batchNumber })} · {fmt(copy.when, { time: clockText(b.step), count: b.count })}</div>
          ))}
        </>}
        <div class="challenge-actions">
          {setup ? <button type="button" class="business-action challenge-primary" data-part="challenge-start" onClick={onStart}>{TEXT.start}</button> : null}
          {done ? <button type="button" class="business-action challenge-primary" data-part="challenge-retry" onClick={onRetry}>{copy.retry}</button> : null}
          <button type="button" class="business-action" data-part="challenge-return" onClick={onReturn}>{TEXT.return}</button>
        </div>
      </Sheet>
    </div>
  );
}

export function ChallengePanel(props: ChallengePanelProps) {
  if (props.view.lunch) return <LunchPanel {...props} />;
  switch (props.view.phase) {
    case 'setup': return <ChallengePrep {...props} />;
    case 'running': return <ChallengeRunning {...props} />;
    case 'complete': return <ChallengeResult {...props} />;
  }
}
