// 挑战用现有的调度台和价签操作。纸条显示题目、目标与结算。
import { BUSINESS_EXPANSION_V1 } from '../content/business_v1.ts';
import { STR, districtName, fmt } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { clockText } from './schedule.ts';
import { Sheet } from './sheets.tsx';
import type { ChallengeAirspace } from './state.ts';

const TEXT = STR.challenge;
const PEAKS = ['noon', 'evening'] as const;
const FOCUS_DISTRICTS = {
  'double-peak': [1, 2],
  'water-market': [1],
  'rain-shift': [2],
  'meal-rush': [1],
  'plaza-relay': [],
} as const;
const RAIN_EFFECT = fmt(TEXT.rainEffect, {
  orders: Math.round(100 * (BUSINESS_EXPANSION_V1.rainOrders - 1)),
  speed: Math.round(100 * (1 - BUSINESS_EXPANSION_V1.rainSpeed)),
});

interface ChallengeGoalView {
  readonly key: keyof typeof TEXT.goals;
  readonly target: number;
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
  readonly airspace: ChallengeAirspace | null;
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
  readonly focusedDistrict?: number | null;
  readonly onFocusDistrict?: (district: number | null) => void;
  readonly airspaceFocused?: boolean;
  readonly onFocusAirspace?: () => void;
  readonly onOpenOfficeStation?: () => void;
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
  const city = view.id === 'water-market' ? 'waterTown' : 'original';
  return (
    <div class="challenge-focus-controls business-tabs" role="group" aria-label={TEXT.mapView} data-part="challenge-focus-controls">
      <button type="button" class="business-action" data-part="challenge-district-overview" aria-pressed={focusedDistrict == null}
        onClick={() => onFocusDistrict(null)}>{TEXT.mapOverview}</button>
      {districts.map((district) => (
        <button type="button" key={district} class="business-action" data-part={`challenge-district-${district}`}
          aria-pressed={focusedDistrict === district} onClick={() => onFocusDistrict(district)}>{districtName(district, city)}</button>
      ))}
    </div>
  );
}

function ChallengePrep({ view, onPlan, onBuildPad, onOpenDispatcher, onOpenUpgrades, onStart, onReturn, airspaceFocused, onFocusAirspace,
  onOpenOfficeStation, focusedDistrict, onFocusDistrict }: ChallengePanelProps) {
  const stage = TEXT.stages[view.id];
  return (
    <div class="corner challenge-corner">
      <Sheet kind="strip" seed={71} class="block paper challenge-paper" part="challenge-prep" attrs={{ role: 'region', 'aria-labelledby': 'challenge-title' }}>
        <h2 class="challenge-title" id="challenge-title">{stage.title}</h2>
        <p class="challenge-location" data-part="challenge-location">{stage.area}</p>
        <div>{fmt(TEXT.fleet, { stations: view.stations, drones: view.drones })}</div>
        {view.budget === 0 ? null : (
          <div class="challenge-budget" data-part="challenge-budget">
            <span>{fmt(TEXT.budget, { amount: view.budget })}</span>
            {view.remainingBudget === view.budget ? null : <span>{fmt(TEXT.remaining, { amount: view.remainingBudget })}</span>}
          </div>
        )}
        <p class="challenge-help challenge-instructions" data-part="challenge-instructions">{stage.help}</p>
        <ChallengeMapFocus view={view} focusedDistrict={focusedDistrict} onFocusDistrict={onFocusDistrict} />
        <AirspaceNotice view={view} airspaceFocused={airspaceFocused} onFocusAirspace={onFocusAirspace} />
        {view.id === 'rain-shift' ? <div class="challenge-help" data-part="challenge-rain-notice">{RAIN_EFFECT}</div> : null}
        <MealBatches view={view} />
        <div class="challenge-goals">
          <ChallengeGoals view={view} />
        </div>
        {view.stretchTarget === null ? null : <div class="challenge-help">{fmt(TEXT.stretchGoal, { target: view.stretchTarget })}</div>}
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
        <div class="challenge-actions">
          <button type="button" class="business-action challenge-primary" data-part="challenge-start" onClick={onStart}>{TEXT.start}</button>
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
    const name = districtName(cluster.district as DistrictIndex, view.id === 'water-market' ? 'waterTown' : 'original');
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

function ChallengeResult({ view, onNext, onRetry, onReturn }: ChallengePanelProps) {
  const canAdvance = view.passed === true && onNext !== undefined;
  const mealChoice = view.mealBatches?.find((batch) => batch.prioritized);
  return (
    <div class="corner mc challenge-result-corner">
      <Sheet kind="slip" seed={72} depth={5} class="block slip challenge-paper challenge-result" part="challenge-result"
        attrs={{ role: 'region', 'aria-labelledby': 'challenge-title' }}>
        <h2 class="challenge-title" id="challenge-title">{TEXT.stages[view.id].title}</h2>
        <div class="challenge-status" data-part="challenge-result-status">{view.passed === true ? TEXT.passed : TEXT.missed}</div>
        {view.stretch === true ? <div class="challenge-status" data-part="challenge-advanced">{TEXT.advanced}</div> : null}
        {view.passed === true && onNext === undefined ? <div class="challenge-status" data-part="challenge-cleared">{TEXT.allCleared}</div> : null}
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
        <RainTrigger view={view} />
        {view.mealBatches === null ? null : (
          <div class="challenge-score" data-part="challenge-meal-choice" data-batch={mealChoice?.batchNumber}>
            {mealChoice === undefined ? TEXT.mealUnused : fmt(TEXT.mealChoice, { batchNumber: mealChoice.batchNumber })}
          </div>
        )}
        <div class="challenge-actions">
          {!canAdvance ? null : <button type="button" class="business-action challenge-primary" data-part="challenge-next" onClick={onNext}>{TEXT.next}</button>}
          <button type="button" class={canAdvance ? 'business-action' : 'business-action challenge-primary'} data-part="challenge-retry" onClick={onRetry}>{TEXT.retry}</button>
          <button type="button" class="business-action" data-part="challenge-return" onClick={onReturn}>{TEXT.return}</button>
        </div>
      </Sheet>
    </div>
  );
}

export function ChallengePanel(props: ChallengePanelProps) {
  switch (props.view.phase) {
    case 'setup': return <ChallengePrep {...props} />;
    case 'running': return <ChallengeRunning {...props} />;
    case 'complete': return <ChallengeResult {...props} />;
  }
}
