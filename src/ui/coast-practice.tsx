import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.ts';
import { COAST, COAST_ORDERS, COAST_ROUTES, STEPS_PER_SECOND, coastExplanation, coastMissed, coastPassed, coastTie, prepareCoast } from './coast.ts';
import type { CoastFrame, CoastPlan, CoastRoof, CoastScore, CoastShop } from './coast.ts';
import { CoastMap } from './coast-map.tsx';

import './coast.css';

const T = STR.coast;
const goal = fmt(T.goal, { target: COAST.target, backTarget: COAST.backTarget });
const ALL_SITES = ['central', 'split'] as const;
const SHOPS = ['pier', 'outer'] as const;
const runKey = (route: number, shop: CoastShop, roof: CoastRoof) => [route, shop, roof].join('-');
const other = (roof: CoastRoof) => roof === 'central' ? 'split' : 'central';
type History = Record<string, CoastScore>;

function HistoryLine({ roof, score }: { roof: CoastRoof; score: CoastScore }) {
  return <p>{fmt(T.compare, { name: T.stations[roof], done: score.total, back: score.back })}</p>;
}

function OnDuty({ frame, run, plan }: { frame: CoastFrame; run: ReturnType<typeof prepareCoast>; plan: CoastPlan }) {
  return <div class="coast-duty" data-part="coast-duty">
    <strong>{T.stations[plan.roof]} · {T.vendors[plan.shop]}</strong>
    <p>{run.next(frame)}</p>
    <table>
      <thead><tr><th>{T.dispatch}</th><th>{T.wait}</th><th>{T.flying}</th><th>{T.completed}</th></tr></thead>
      <tbody>{frame.dispatch.map(leg => <tr key={leg.id}>
        <th scope="row">{T.legs[leg.id]}</th>
        <td>{leg.waiting}</td><td>{leg.inFlight}</td><td>{leg.delivered}</td>
      </tr>)}</tbody>
    </table>
    <dl class="coast-measures">
      <dt>{T.fromAir}</dt><dd data-part="coast-pickups">{fmt(T.nOrders, { count: frame.score.pickups })}</dd>
      <dt>{T.lost}</dt><dd>{fmt(T.nOrders, { count: frame.score.cancelled })}</dd>
    </dl>
  </div>;
}

function Review({ score, plan, prior }: { score: CoastScore; plan: CoastPlan; prior?: CoastScore }) {
  const seconds = (ticks: number) => fmt(T.seconds, { duration: (ticks / STEPS_PER_SECOND).toFixed(1) });
  const orders = (count: number) => fmt(T.nOrders, { count });
  const gap = coastExplanation(score);
  const { roof, shop } = plan;
  const tie = prior && (roof === 'central' ? coastTie(score, prior) : coastTie(prior, score));
  return <div class="coast-review" data-part="coast-review">
    <h3>{coastPassed(score) ? T.done : T.notMet} · {T.vendors[shop]}</h3>
    {gap && <p><strong>{gap}</strong></p>}
    <p>{coastMissed(score)}</p>
    <dl class="coast-measures">
      <dt>{T.fromAir}</dt><dd>{orders(score.pickups)}</dd>
      <dt>{T.support}</dt><dd>{orders(score.cross)}</dd>
      <dt>{T.empty}</dt><dd>{seconds(score.empty)}</dd>
      <dt>{T.queue}</dt><dd>{seconds(score.takeoff + score.landing)}</dd>
      <dt>{T.lost}</dt><dd>{orders(score.cancelled)}</dd>
    </dl>
    {prior ? <div class="coast-comparison" data-part="coast-comparison">
      <strong>{T.before}</strong>
      <HistoryLine roof={roof} score={score}/>
      <HistoryLine roof={other(roof)} score={prior}/>
      {tie && <p>{tie}</p>}
      {!coastPassed(prior) && !coastPassed(score) && <p>{T.retryShop}</p>}
    </div> : <p>{T.stations[roof]} · {T.change}</p>}
  </div>;
}

function CoastSession({ leave }: { leave(): void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [route, setRoute] = useState(0);
  const [shop, setShop] = useState<CoastShop>('pier');
  const [roof, setRoof] = useState<CoastRoof>('central');
  const [attempt, retry] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [phase, setPhase] = useState<'setup' | 'running' | 'paused' | 'review'>('setup');
  const [progress, setProgress] = useState<CoastFrame | null>(null);
  const [history, setHistory] = useState<History>({});
  const plan: CoastPlan = { ...COAST_ROUTES[route]!, shop, roof };
  const run = useMemo(() => prepareCoast(plan), [route, shop, roof, attempt]);
  const ready = phase === 'setup';
  const review = phase === 'review';
  const frame = progress ?? run.frame;
  const prior = history[runKey(route, shop, other(roof))];
  const changeShop = review && prior && !coastPassed(prior) && !coastPassed(frame.score);
  const passed = COAST_ROUTES.map((_, n) => SHOPS.some(v => ALL_SITES.some(r => {
    const score = history[runKey(n, v, r)];
    return !!score && coastPassed(score);
  })));
  const next = COAST_ROUTES.map((_, n) => (route + n + 1) % COAST_ROUTES.length).find(n => !passed[n] && n !== route);
  function reset() {
    retry(i => i + 1);
    setProgress(null);
    setPhase('setup');
  }
  function advance(steps: number) {
    const view = run.advance(steps);
    setProgress(view);
    if (view.done) {
      setPhase('review');
      setHistory(old => ({ ...old, [runKey(route, shop, roof)]: view.score }));
    }
  }
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // 开始、结算和重试都会换掉当前按钮，焦点不能掉回底下的经营页面。
  useLayoutEffect(() => {
    const dialog = modal.current;
    if (!dialog || dialog.contains(document.activeElement)) return;
    const part = ready ? 'coast-go' : review ? 'coast-reset' : 'coast-pause';
    dialog.querySelector<HTMLButtonElement>(`[data-part="${part}"]`)?.focus({ preventScroll: true });
  }, [ready, review]);
  useEffect(() => {
    if (phase !== 'running') return;
    let last: number | undefined;
    let fraction = 0;
    let handle: number;
    function tick(now: number) {
      if (last !== undefined) fraction += Math.min(now - last, 250) * STEPS_PER_SECOND * speed / 1000;
      last = now;
      const steps = Math.floor(fraction);
      fraction -= steps;
      if (steps) advance(steps);
      handle = requestAnimationFrame(tick);
    }
    function hide() {
      if (document.hidden) setPhase('paused');
    }
    handle = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', hide);
    return () => {
      cancelAnimationFrame(handle);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [run, speed, phase]);
  return <dialog ref={modal} class="coast-dialog" aria-labelledby="coast-title" data-part="coast-dialog"
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); leave(); }
    }}
    onCancel={e => { e.preventDefault(); leave(); }}
    onContextMenu={e => { e.preventDefault(); e.stopPropagation(); leave(); }}>
    <header class="coast-header">
      <h2 id="coast-title">{T.title}</h2>
      <nav aria-label={T.routesLabel}>
        {COAST_ROUTES.map((_, i) => <button type="button" key={i} data-part={`coast-route-${i}`}
          aria-pressed={route === i} disabled={!ready && !review} onClick={() => { reset(); setRoute(i); }}>
          <span aria-label={passed[i] ? T.passed : fmt(T.route, { index: i + 1 })}>{passed[i] ? '✓' : i + 1}</span>
          {T.routes[i]}
        </button>)}
      </nav>
      <button type="button" class="coast-leave" data-part="coast-leave" onClick={leave}>× {T.leave}</button>
    </header>
    <div class="coast-body">
      <section class="coast-map-col">
        <div class="coast-sea">
          <CoastMap plan={plan} frame={frame} choose={ready ? setRoof : undefined}/>
        </div>
        <div class="coast-board" data-part="coast-timetable">
          {run.legs.map(leg => <div key={leg.id} class={frame.elapsed >= leg.tick ? 'coast-arrived' : ''}>
            <span>{fmt(T.legTime, { time: leg.time })}</span><strong>{T.legs[leg.id]}</strong>
            <span>{fmt(T.legCount, { done: frame.score[leg.id], total: leg.total })}</span>
          </div>)}
        </div>
      </section>
      <aside class="coast-controls" data-part="coast-controls">
        <div class="coast-heading">
          <div>
            <strong>{ready ? T.goalLabel : fmt(T.total, { done: frame.score.total, total: COAST_ORDERS })}</strong>
            <time data-part="coast-clock">{frame.time}</time>
          </div>
          <p>{goal}</p>
          {!ready && !review && <p>{fmt(T.handled, { done: frame.delivered, total: COAST_ORDERS })}</p>}
        </div>
        {review ? <Review plan={plan} score={frame.score} prior={prior}/> : ready ? <>
          <p data-part="coast-schedule">{run.schedule}</p>
          <div class="coast-group">
            <h3>{T.roofs}</h3>
            <div class="coast-row">
              {ALL_SITES.map(id => <button type="button" key={id} data-part={'coast-roof-' + id}
                aria-pressed={roof === id} disabled={!ready} onClick={() => setRoof(id)}>{T.stations[id]}</button>)}
            </div>
            <p>{T[roof]}{STR.common.sentenceGap}{T.base}</p>
            <p>{T.choose}</p>
            <strong data-part="coast-cost">{run.cost}</strong>
          </div>
          <div class="coast-group">
            <h3>{T.shop}</h3>
            <div class="coast-row">
              {SHOPS.map(id => <button type="button" key={id} data-part={'coast-shop-' + id}
                aria-pressed={shop === id} disabled={!ready} onClick={() => setShop(id)}>{T.vendors[id]}</button>)}
            </div>
            <p>{T.pickup}</p>
          </div>
          </> : <>
          <OnDuty frame={frame} run={run} plan={plan}/>
          <div class="coast-row coast-speed" role="group" aria-label={T.speed}>
            {([1, 2, 3] as const).map(n => <button type="button" key={n} data-part={`coast-speed-${n}`} aria-pressed={speed === n}
              onClick={() => setSpeed(n)}>{n}×</button>)}
            <button type="button" data-part="coast-pause" onClick={() => setPhase(phase === 'running' ? 'paused' : 'running')}>
              {phase === 'running' ? T.hold : T.resume}
            </button>
          </div>
        </>}
        <div class="coast-commands">
          {ready ? <button type="button" class="coast-primary" data-part="coast-go" onClick={() => setPhase('running')}>{T.start}</button>
            : <div class="coast-row">
              <button type="button" data-part="coast-reset" onClick={reset}>{T.restart}</button>
              {review ? <button type="button" data-part="coast-swap" onClick={() => {
                if (changeShop) setShop(shop === 'pier' ? 'outer' : 'pier');
                else setRoof(other(roof));
                setProgress(null);
                setPhase('running');
              }}>{changeShop ? T.swapShop : T.swap}</button>
                : <button type="button" data-part="coast-skip" class="coast-primary" onClick={() => advance(run.limit)}>{T.skip}</button>}
            </div>}
          {review && passed[route] && next !== undefined && <button type="button" data-part="coast-next" class="coast-primary"
            onClick={() => { reset(); setRoute(next); }}>{T.next}</button>}
          {review && passed.every(Boolean) && <strong data-part="coast-complete">{T.collection}</strong>}
        </div>
      </aside>
    </div>
    <footer class="coast-footer">
      <span class="coast-key"><i/>{T.legend.station}</span>
      <span class="coast-key"><i/>{T.legend.stall}</span>
      <span class="coast-key"><i/>{T.legend.home}</span>
      <span class="coast-key"><i>×</i>{T.legend.late}</span>
      <span>{T.practice}</span>
    </footer>
  </dialog>;
}

export function CoastCard() {
  const [open, setOpen] = useState(false);
  return <article class="map-album-card" data-part="map-coast">
    <div class="map-album-preview"><CoastMap plan={{ layout: 'port', tide: 'close', shop: 'pier', roof: 'split' }}/></div>
    <div class="map-album-card-body">
      <strong>{T.title}</strong>
      <p class="map-challenge-area">{T.tag}</p>
      <p class="map-album-brief">{T.brief}</p>
      <button type="button" class="business-action map-album-action" data-part="coast-open" onClick={() => setOpen(true)}>{T.enter}</button>
    </div>
    {open && <CoastSession leave={() => setOpen(false)}/>}
  </article>;
}
