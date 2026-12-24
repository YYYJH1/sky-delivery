// 山城经营里新加的界面：站点小卡里的货运无人机，每天定时的夜市限飞在日程纸条和地图上的样子，山城的新手提示。
// 货运无人机和夜市限飞的数据由核心给出，这里核对排版、原因和提示的写法，以及原城和水乡的界面数据没有变。
import { describe, expect, it } from 'vitest';
import { CARGO_V1 } from '../src/content/cargo_v1.ts';
import { MOUNTAIN_PRICES } from '../src/content/mountain_rules_v1.ts';
import { MOUNTAIN_NIGHT_MARKET_AIRSPACE } from '../src/content/mountain_v1.ts';
import { STR, fmt, peakName } from '../src/content/strings.ts';
import { AFTERNOON_TEA_LINE, DAY_STEPS, GROUP_MEAL_LINE, LATE_NIGHT_LINE, airPickupOn, createState, longestTripSteps, pushTip } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { buyLines } from '../src/ui/card.ts';
import { AIRSPACE_PREVIEW_STEPS, airspaceOnMap, dailyAirspace } from '../src/ui/daily-airspace.ts';
import { failureContext, failureText } from '../src/ui/reasons.ts';
import { BAND_NAME_GAP, PEAK_BANDS, centeredNameSpan, clockText, nameWidth } from '../src/ui/schedule.ts';
import { challengePanel } from '../src/ui/state.ts';
import { airPickupItem, airPickupPauseText, stationTags } from '../src/ui/tags.ts';
import { tipWidth } from '../src/ui/tip-anchor.ts';
import { TUTORIAL_BASICS, completeTutorialTopic, createTutorialView, seedTutorialProgress } from '../src/ui/tutorial.ts';
import { computeUiData, refundLine } from '../src/ui/view-model.ts';
import { campaignOf, expectRejected, must, unlockAll, withMoney } from './campaign-helpers.ts';

const VALLEY = 1;

function mountain(money = 20000): SimState {
  return withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city: 'mountain' })), money);
}

/** 站里有两个空停机位，货运无人机放得下。 */
function roomy(): SimState {
  const state = mountain();
  must(state, { type: 'buyBay', station: 0 });
  must(state, { type: 'buyBay', station: 0 });
  return state;
}

describe('站点小卡里的货运无人机', () => {
  it('山城的价签有货运无人机一项，原城和水乡没有', () => {
    expect(stationTags(roomy(), 0).addCargo).toMatchObject({ ok: true, dim: false, reason: null });
    for (const city of ['original', 'waterTown'] as const) {
      const state = withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city })));
      expect(stationTags(state, 0)).not.toHaveProperty('addCargo');
      expect(Object.keys(stationTags(state, 0)).sort()).toEqual(['addBay', 'addDrone']);
    }
  });

  it('本站可购买：新增停机位、购买无人机、购买货运无人机、起降口，货运无人机一项写价格和说明', () => {
    const state = roomy();
    const card = computeUiData(state)!.stations[0]!;
    expect(card.buy.map((line) => line.key)).toEqual(['bay', 'drone', 'cargo', 'gate']);
    const cargo = card.buy.find((line) => line.key === 'cargo')!;
    expect(cargo.text).toMatch(/^购买货运无人机 ¥\d+$/);
    expect(cargo.text).toBe(fmt(STR.hud.price.addCargo, { price: stationTags(state, 0).addCargo!.price }));
    expect(cargo).toMatchObject({ dim: false, reason: null, forecast: null });
    expect(cargo.spec).toBe(fmt(STR.hud.card.cargoSpec, { bays: CARGO_V1.bayUnits, capacity: CARGO_V1.capacity }));
    expect(cargo.spec).toContain(`占 ${CARGO_V1.bayUnits} 个停机位`);
    expect(cargo.spec).toContain('速度较慢');
    expect(cargo.spec).toContain('航程较长');
    expect(cargo.spec).toContain(`每趟最多 ${CARGO_V1.capacity} 份`);
    // 购买无人机写有几个空闲停机位，停机位和起降口没有说明
    expect(card.freeBays).toBeGreaterThan(0);
    expect(card.buy.map((line) => line.spec)).toEqual([undefined, fmt(STR.hud.card.freeBays, { count: card.freeBays }), cargo.spec, undefined]);
  });

  it('原城的本站可购买还是三项，没有货运无人机和说明', () => {
    const state = withMoney(unlockAll(createState({ mode: 'campaign', seed: 2 })));
    const card = computeUiData(state)!.stations[0]!;
    expect(card.buy.map((line) => line.key)).toEqual(['bay', 'drone', 'gate']);
    expect(card.cargo).toBe(0);
  });

  it('钱不够时变淡，不写原因。价格取自核心：山城价格表里货运无人机的倍数乘下一架普通无人机的价格', () => {
    const state = roomy();
    campaignOf(state).money = 10;
    const line = computeUiData(state)!.stations[0]!.buy.find((item) => item.key === 'cargo')!;
    expect(line).toMatchObject({ dim: true, reason: null });
    expect(line.text).toBe(fmt(STR.hud.price.addCargo, { price: Math.round(MOUNTAIN_PRICES.cargoFactor * stationTags(state, 0).addDrone.price) }));
  });

  it('没有两个空停机位时写原因：货运无人机需要 2 个空闲停机位，包括停机位放满上限之后', () => {
    const state = mountain();
    const quote = stationTags(state, 0).addCargo!;
    expect(quote).toMatchObject({ ok: false, reason: 'fleetFull' });
    const line = computeUiData(state)!.stations[0]!.buy.find((item) => item.key === 'cargo')!;
    expect(line.reason).toBe(fmt(STR.reasons.cargoNeedsBays, { count: CARGO_V1.bayUnits }));
    expect(line.reason).toBe('货运无人机需要 2 个空闲停机位');
    // 只剩一个空位也不够，原因的写法不变
    must(state, { type: 'buyBay', station: 0 });
    expect(computeUiData(state)!.stations[0]!.buy.find((item) => item.key === 'cargo')!.reason).toBe('货运无人机需要 2 个空闲停机位');
  });

  it('买了货运无人机之后，小卡写其中货运无人机几架，退回当天买的货运无人机时数回去', () => {
    const state = roomy();
    expect(computeUiData(state)!.stations[0]!.cargo).toBe(0);
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    const card = computeUiData(state)!.stations[0]!;
    expect(card.cargo).toBe(1);
    expect(card.drones).toBe(3);
    expect(card.refund).toMatchObject({ what: 'cargo' });
    expect(refundLine(card.refund!)).toBe(fmt(STR.system.refundAvailable.cargo, { refund: card.refund!.amount }));
    expect(refundLine(card.refund!)).toBe(`当日购买的货运无人机可退还 ¥${String(card.refund!.amount)}。`);
    must(state, { type: 'refundDrone', drone: id });
    expect(computeUiData(state)!.stations[0]!.cargo).toBe(0);
  });

  it('提示文字：买货运无人机时写需要几个空闲停机位，买普通无人机时仍写没有空闲停机位', () => {
    const state = mountain();
    const cargo = { type: 'buyCargoDrone', station: 0 } as const;
    expectRejected(state, cargo, 'fleetFull');
    const context = failureContext(state, cargo, 'fleetFull');
    expect(context).toMatchObject({ cargoBays: CARGO_V1.bayUnits });
    expect(failureText('fleetFull', context)).toBe('货运无人机需要 2 个空闲停机位');
    const drone = { type: 'buyDrone', station: 0 } as const;
    expectRejected(state, drone, 'fleetFull');
    expect(failureContext(state, drone, 'fleetFull')).not.toHaveProperty('cargoBays');
    expect(failureText('fleetFull', failureContext(state, drone, 'fleetFull'))).toBe(STR.reasons.noFreeBay);
    expect(buyLines(state, 0, stationTags(state, 0), computeUiData(state)!.stations[0]!.gate).map((line) => line.key)).toEqual(['bay', 'drone', 'cargo', 'gate']);
  });
});

describe('每天定时的限飞：日程纸条和地图', () => {
  const { start, end } = MOUNTAIN_NIGHT_MARKET_AIRSPACE;

  it('山城今天的时段：还没开始，正在限飞，已经解禁；第二天又从头开始', () => {
    const state = mountain();
    const at = (step: number) => {
      state.step = step;
      return dailyAirspace(state)!;
    };
    expect(at(0)).toMatchObject({ phase: 'upcoming', start, end });
    expect(at(start - 1).phase).toBe('upcoming');
    expect(at(start).phase).toBe('active');
    expect(at(end - 1).phase).toBe('active');
    expect(at(end).phase).toBe('cleared');
    expect(at(DAY_STEPS - 1).phase).toBe('cleared');
    expect(at(DAY_STEPS).phase).toBe('upcoming');
    expect(at(DAY_STEPS + start).phase).toBe('active');
    expect(at(0).area).toEqual({ x0: MOUNTAIN_NIGHT_MARKET_AIRSPACE.x0, y0: MOUNTAIN_NIGHT_MARKET_AIRSPACE.y0, x1: MOUNTAIN_NIGHT_MARKET_AIRSPACE.x1, y1: MOUNTAIN_NIGHT_MARKET_AIRSPACE.y1 });
  });

  it('界面数据里有这一项，原城和水乡没有', () => {
    const state = mountain();
    expect(computeUiData(state)!.dailyAirspace).toEqual(dailyAirspace(state));
    for (const city of ['original', 'waterTown'] as const) {
      const other = unlockAll(createState({ mode: 'campaign', seed: 2, city }));
      expect(dailyAirspace(other)).toBeNull();
      expect(computeUiData(other)!.dailyAirspace).toBeNull();
    }
    expect(dailyAirspace(createState({ mode: 'sandbox', seed: 2 }))).toBeNull();
  });

  it('地图上：正在限飞画实线，开始前 30 秒内画虚线，别的时候不画', () => {
    const state = mountain();
    const on = (step: number) => {
      state.step = step;
      return airspaceOnMap(dailyAirspace(state), step);
    };
    expect(AIRSPACE_PREVIEW_STEPS).toBe(300);
    expect(on(0)).toBeNull();
    expect(on(start - AIRSPACE_PREVIEW_STEPS - 1)).toBeNull();
    expect(on(start - AIRSPACE_PREVIEW_STEPS)).toBe('upcoming');
    expect(on(start - 1)).toBe('upcoming');
    expect(on(start)).toBe('active');
    expect(on(end - 1)).toBe('active');
    expect(on(end)).toBeNull();
    expect(on(DAY_STEPS + 10)).toBeNull();
    expect(airspaceOnMap(null, 100)).toBeNull();
  });

  /** 日程纸条返回的元素树里，data-part 是 schedule-night-market 的那一组，以及里面的文字。 */
  async function nightMarketGroup(state: SimState): Promise<{ phase: string | undefined; texts: string[]; title: string | null } | null> {
    const path = '../src/ui/components.tsx';
    const { Schedule } = (await import(/* @vite-ignore */ path)) as { Schedule: (props: { d: unknown }) => unknown };
    let found: { phase: string | undefined; texts: string[]; title: string | null } | null = null;
    const texts = (node: unknown, out: string[]): void => {
      if (Array.isArray(node)) node.forEach((item) => texts(item, out));
      else if (typeof node === 'string' || typeof node === 'number') out.push(String(node));
      else if (node !== null && typeof node === 'object') texts((node as { props?: { children?: unknown } }).props?.children, out);
    };
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node === null || typeof node !== 'object') return;
      const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
      if (props?.['data-part'] === 'schedule-night-market') {
        const out: string[] = [];
        texts(props.children, out);
        const kids = Array.isArray(props.children) ? props.children : [props.children];
        const title = kids.find((kid) => kid !== null && typeof kid === 'object' && (kid as { type?: unknown }).type === 'title') as { props: { children: unknown } } | undefined;
        found = { phase: props['data-phase'] as string | undefined, texts: out, title: title === undefined ? null : String(title.props.children) };
      }
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(props));
      else walk(props?.children);
    };
    challengePanel.value = null;
    walk(Schedule({ d: computeUiData(state) }));
    return found;
  }

  it('日程纸条上画一段「夜市限飞」：限飞前是 upcoming（虚线），生效时是 active（实线），解禁之后是 cleared', async () => {
    const state = mountain();
    for (const [step, phase] of [[0, 'upcoming'], [start, 'active'], [end, 'cleared']] as const) {
      state.step = step;
      const group = await nightMarketGroup(state);
      expect(group, `step ${step}`).not.toBeNull();
      expect(group!.phase).toBe(phase);
      expect(group!.texts).toContain(STR.hud.schedule.nightMarket);
      expect(group!.title).toContain(STR.hud.schedule.nightMarket);
    }
  });

  it('原城和水乡的日程纸条没有这一段', async () => {
    for (const city of ['original', 'waterTown'] as const) {
      expect(await nightMarketGroup(unlockAll(createState({ mode: 'campaign', seed: 2, city })))).toBeNull();
    }
  });

  /** 把几条业务签成从第 1 天起出单的状态。日程纸条上各有一个段名。团餐要选一家店。 */
  function withBusinessLines(state: SimState, lines: readonly number[]): SimState {
    const infos = campaignOf(state).business.lines;
    for (const line of lines) Object.assign(infos[line]!, { phase: 'active', startDay: 0, tier: 1, maxTier: 1, shop: line === GROUP_MEAL_LINE ? 0 : null });
    return state;
  }

  interface NameBox {
    readonly text: string;
    readonly from: number;
    readonly to: number;
    readonly airspace: boolean;
  }

  /**
   * 读日程纸条返回的元素树：时间轴上方一行（纵坐标 13）的段名和各自占的左右两端（纸条坐标），
   * 限飞色块的个数，纸条左侧时钟下面写限飞时段的那一行。d 缺省时取状态的界面数据。
   */
  async function readSchedule(state: SimState, d: unknown = computeUiData(state)): Promise<{ names: NameBox[]; airspaceRects: number; clockLines: string[] }> {
    const path = '../src/ui/components.tsx';
    const { Schedule } = (await import(/* @vite-ignore */ path)) as { Schedule: (props: { d: unknown }) => unknown };
    const names: NameBox[] = [];
    const clockLines: string[] = [];
    let airspaceRects = 0;
    const textOf = (node: unknown): string => (Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
    const walk = (node: unknown, inAirspace: boolean): void => {
      if (Array.isArray(node)) {
        node.forEach((item) => walk(item, inAirspace));
        return;
      }
      if (node === null || typeof node !== 'object') return;
      const { type, props = {} } = node as { type?: unknown; props?: Record<string, unknown> };
      const classes = typeof props.class === 'string' ? props.class.split(' ') : [];
      const airspaceGroup = inAirspace || classes.includes('ruler-airspace');
      if (type === 'text' && classes.includes('band-name') && Number(props.y) === 13) {
        const text = textOf(props.children);
        const x = Number(props.x);
        names.push({ text, ...(props['text-anchor'] === 'start' ? { from: x, to: x + nameWidth(text) } : centeredNameSpan(x, text)), airspace: classes.includes('airspace-name') });
      }
      if (type === 'rect' && airspaceGroup) airspaceRects += 1;
      if (type === 'div' && classes.includes('market-clock')) clockLines.push(textOf(props.children));
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(props), airspaceGroup);
      else walk(props.children, airspaceGroup);
    };
    challengePanel.value = null;
    walk(Schedule({ d }), false);
    return { names, airspaceRects, clockLines };
  }

  /** 段名两两不重叠。 */
  const noOverlap = (names: readonly NameBox[]): boolean => names.every((a, i) => names.every((b, j) => i >= j || a.to <= b.from || b.to <= a.from));
  const evening = (): { from: number; to: number } => centeredNameSpan(((PEAK_BANDS[1]!.from + PEAK_BANDS[1]!.to) / 2) * 520, '晚高峰');

  it('山城顶行宽松时「夜市限飞」写全名并在「晚高峰」右边隔一个字宽', async () => {
    const { names, airspaceRects } = await readSchedule(mountain());
    expect(names.map((name) => name.text)).toEqual([peakName('noon'), peakName('evening'), STR.hud.schedule.nightMarket]);
    const market = names.find((name) => name.airspace)!;
    expect(market.from).toBeCloseTo(evening().to + BAND_NAME_GAP, 6);
    expect(noOverlap(names)).toBe(true);
    expect(airspaceRects).toBe(1);
  });

  it('团餐、下午茶和夜宵都签下时「夜市限飞」放不下，改写成「限飞」且各段名两两不重叠', async () => {
    const state = withBusinessLines(mountain(), [GROUP_MEAL_LINE, AFTERNOON_TEA_LINE, LATE_NIGHT_LINE]);
    const { names, airspaceRects, clockLines } = await readSchedule(state);
    expect(names.map((name) => name.text).sort()).toEqual([
      STR.business.lines[GROUP_MEAL_LINE]!, STR.business.lines[AFTERNOON_TEA_LINE]!, STR.business.lines[LATE_NIGHT_LINE]!,
      peakName('noon'), peakName('evening'), STR.hud.schedule.airspaceShort,
    ].sort());
    expect(STR.hud.schedule.airspaceShort).toBe('限飞');
    expect(noOverlap(names)).toBe(true);
    const market = names.find((name) => name.airspace)!;
    expect(market.text).toBe(STR.hud.schedule.airspaceShort);
    // 和每个别的段名至少隔一个字宽
    for (const other of names.filter((name) => !name.airspace)) {
      expect(market.to + BAND_NAME_GAP <= other.from || other.to + BAND_NAME_GAP <= market.from, other.text).toBe(true);
    }
    expect(market.to).toBeLessThanOrEqual(520);
    // 限飞的色块照画。纸条左侧时钟下面那一行仍写限飞的时段
    expect(airspaceRects).toBe(1);
    expect(clockLines).toEqual([`${STR.challenge.airspace.upcoming} 17:50 至 18:50`]);
  });

  it('改写短名后，限飞一段的悬停说明里仍写全名和时段', async () => {
    const state = withBusinessLines(mountain(), [GROUP_MEAL_LINE, AFTERNOON_TEA_LINE, LATE_NIGHT_LINE]);
    const group = await nightMarketGroup(state);
    expect(group!.texts).toContain(STR.hud.schedule.airspaceShort);
    expect(group!.texts).not.toContain(STR.hud.schedule.nightMarket);
    expect(group!.title).toBe(`${STR.hud.schedule.nightMarket} 17:50 至 18:50`);
  });

  it('团餐、下午茶、夜宵签下其中几条的各种组合里限飞段名只画一个，不压任何段名', async () => {
    const lines = [GROUP_MEAL_LINE, AFTERNOON_TEA_LINE, LATE_NIGHT_LINE];
    for (let pick = 1; pick < 2 ** lines.length; pick++) {
      const signed = lines.filter((_, i) => (pick >> i) % 2 === 1);
      const { names } = await readSchedule(withBusinessLines(mountain(), signed));
      const market = names.filter((name) => name.airspace);
      expect(market, JSON.stringify(signed)).toHaveLength(1);
      expect([STR.hud.schedule.nightMarket, STR.hud.schedule.airspaceShort], JSON.stringify(signed)).toContain(market[0]!.text);
      expect(names, JSON.stringify(signed)).toHaveLength(signed.length + 3);
      expect(noOverlap(names), JSON.stringify(signed)).toBe(true);
    }
  });

  it('顶行没有空位连短名也放不下时不画段名，限飞的色块和纸条左侧的时段照旧', async () => {
    const state = mountain();
    // 在业务面板的数据里造一条占满整个顶行的段名
    const wide = '一二三四五六七八九十'.repeat(4);
    const d = { ...computeUiData(state)!, businessPanel: { lines: [{ line: 0, mark: { at: 0.5, text: wide } }] } };
    const { names, airspaceRects, clockLines } = await readSchedule(state, d);
    expect(names.map((name) => name.text)).toContain(wide);
    expect(names.some((name) => name.airspace)).toBe(false);
    expect(airspaceRects).toBe(1);
    expect(clockLines).toEqual([`${STR.challenge.airspace.upcoming} 17:50 至 18:50`]);
  });
});

describe('山城的新手提示', () => {
  const progress = { enabled: true, completed: [] } as const;

  it('刚进山城时先提示续航：写满电航程不足，再依次写购买货运无人机和在谷地建充电站', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    const view = createTutorialView(state, progress);
    const body = STR.tutorial.topics.mountain.body;
    expect(view.coach).toEqual({ id: 'mountain', text: body });
    expect(body).toContain('从西坡往返东坡较远的楼');
    expect(body).toContain('满电航程不足');
    for (const way of ['购买货运无人机', '在谷地建充电站']) expect(body, way).toContain(way);
    const at = (way: string): number => body.indexOf(way);
    expect(at('满电航程不足')).toBeLessThan(at('购买货运无人机'));
    expect(at('购买货运无人机')).toBeLessThan(at('在谷地建充电站'));
    expect(createTutorialView(state, completeTutorialTopic(progress, 'mountain')).coach).toBeNull();
  });

  it('第一单的提示比山城的提示先出现，水乡和原城没有山城的提示', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    pushTip(state, 'firstOrder');
    expect(createTutorialView(state, progress).coach?.id).toBe('firstOrder');
    for (const city of ['original', 'waterTown'] as const) {
      const other = createState({ mode: 'campaign', seed: 2, city });
      const view = createTutorialView(other, progress);
      expect(view.coach?.id).not.toBe('mountain');
      expect(view.topics.some(({ id }) => id === 'mountain')).toBe(false);
    }
  });

  it('新手指南里：山城的进城提示在水乡的位置，谷地车库、货运无人机、夜市限飞开放之前不列出', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    const ids = createTutorialView(state, progress).topics.map(({ id }) => id);
    expect(ids).toContain('mountain');
    expect(ids).not.toContain('waterTown');
    for (const id of ['valleyGround', 'cargoDrone', 'nightMarket'] as const) expect(ids).not.toContain(id);
    const ready = createTutorialView(state, progress, null, ['valleyGround', 'cargoDrone', 'nightMarket']).topics;
    for (const id of ['valleyGround', 'cargoDrone', 'nightMarket'] as const) expect(ready).toContainEqual({ id, status: 'ready' });
    // 排在进城提示和起降点之间
    const order = ready.map(({ id }) => id);
    expect(order.indexOf('mountain')).toBeLessThan(order.indexOf('valleyGround'));
    expect(order.indexOf('valleyGround')).toBeLessThan(order.indexOf('boardReady'));
  });

  it('在建车库的选址里提示车库，选中站点时提示货运无人机，别的时候不弹', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    const done = completeTutorialTopic(progress, 'mountain');
    const available = ['valleyGround', 'cargoDrone'] as const;
    expect(createTutorialView(state, done, null, available).coach).toBeNull();
    expect(createTutorialView(state, done, 'valleyGround', available).coach).toEqual({ id: 'valleyGround', text: STR.tutorial.topics.valleyGround.body });
    expect(createTutorialView(state, done, 'cargoDrone', available).coach).toEqual({ id: 'cargoDrone', text: STR.tutorial.topics.cargoDrone.body });
    // 买过之后不再提示
    expect(createTutorialView(state, completeTutorialTopic(done, 'cargoDrone'), 'cargoDrone', available).coach).toBeNull();
  });

  it('旧档：山城已经玩过几天的存档不再弹进城的提示，新档照常弹', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    expect(seedTutorialProgress(state, null, TUTORIAL_BASICS, true).completed).not.toContain('mountain');
    state.step = 2 * DAY_STEPS;
    expect(seedTutorialProgress(state, null, TUTORIAL_BASICS, true).completed).toContain('mountain');
    expect(seedTutorialProgress(state, null, TUTORIAL_BASICS, false).completed).not.toContain('mountain');
    campaignOf(state).districts[VALLEY]!.open = true;
    state.step = 0;
    expect(seedTutorialProgress(state, null, TUTORIAL_BASICS, true).completed).toContain('mountain');
  });

  it('续航、车库、充电站、货运无人机、夜市限飞五条便签：每一段到标点为止（含标点）不超过 12 个字，一行放得下，折行不会拆开一段', () => {
    for (const id of ['mountain', 'valleyGround', 'transferStation', 'cargoDrone', 'nightMarket'] as const) {
      const { body } = STR.tutorial.topics[id];
      const parts = body.split(/(?<=[，。、；：！？])/u).map((part) => [...part].length);
      expect(Math.max(...parts), id).toBeLessThanOrEqual(12);
      expect(tipWidth(body), id).toBeLessThanOrEqual(304);
      expect((tipWidth(body) - 40) / 22, id).toBeGreaterThanOrEqual(Math.max(...parts));
    }
  });

  it('四条提示的文字：写明入口，不写具体数，每条不超过四句', () => {
    for (const id of ['mountain', 'valleyGround', 'cargoDrone', 'nightMarket'] as const) {
      const { title, body, when } = STR.tutorial.topics[id];
      expect(title.length, id).toBeLessThanOrEqual(8);
      expect(when.length, id).toBeGreaterThan(3);
      expect(body.split('。').filter((sentence) => sentence !== '').length, id).toBeLessThanOrEqual(4);
      // 续航的百分比写在地图册里山城的卡上，新手指南里的几条都不写数
      expect(body, id).not.toMatch(/\d/);
      expect(body.endsWith('。'), id).toBe(true);
    }
    expect(STR.tutorial.topics.valleyGround.body).toContain('新建车库');
    expect(STR.tutorial.topics.cargoDrone.body).toContain('小卡');
    expect(STR.tutorial.topics.nightMarket.body).toContain('日程纸条');
  });
});

describe('返程接单卡的山城说明', () => {
  /** 返程接单结局之后才列出。 */
  function afterEnding(state: SimState): SimState {
    campaignOf(state).ending = { step: state.step, days: 2, orders: 100 };
    return state;
  }

  it('山城的返程接单卡说明和别处同一句，另起一行写暂停时段，没买和买下之后都带着', () => {
    const state = afterEnding(mountain(100000));
    const pause = fmt(STR.upgrades.airPickup.pause, { start: clockText(MOUNTAIN_NIGHT_MARKET_AIRSPACE.start - longestTripSteps(state)), end: '18:50' });
    expect(airPickupPauseText(state)).toBe(pause);
    expect(pause).toMatch(/^暂停时段　每天 \d{1,2}:\d{2} 至 18:50$/);
    const item = airPickupItem(state)!;
    expect(item).toMatchObject({ key: 'airPickup', note: 'desc', pause });
    expect(item).not.toHaveProperty('desc');
    must(state, { type: 'buyAirPickup' });
    expect(airPickupItem(state)).toMatchObject({ key: 'airPickup', note: 'toggle', pause });
  });

  it('原城和水乡没有每天定时的限飞，返程接单卡没有暂停时段这一行', () => {
    for (const city of ['original', 'waterTown'] as const) {
      const state = afterEnding(withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city })), 100000));
      expect(airPickupPauseText(state), city).toBeNull();
      expect(airPickupItem(state), city).not.toHaveProperty('pause');
      must(state, { type: 'buyAirPickup' });
      expect(airPickupItem(state), city).not.toHaveProperty('pause');
    }
  });

  it('暂停时段写成时刻，和核心一致：起点在限飞开始前一趟飞行的最长用时处，有没有货运无人机和长续航电池都落在中午以后、傍晚以前，终点是限飞结束的 18:50', () => {
    const { start, end } = MOUNTAIN_NIGHT_MARKET_AIRSPACE;
    expect(clockText(end)).toBe('18:50');
    const minutes = (step: number): number => {
      const [hour = 0, minute = 0] = clockText(step).split(':').map(Number);
      return hour * 60 + minute;
    };
    const plain = roomy();
    const cargo = roomy();
    must(cargo, { type: 'buyCargoDrone', station: 0 });
    const battery = structuredClone(cargo);
    battery.equipment.batteryFactor = 1.25;
    const states = { 无货运无人机: plain, 有货运无人机: cargo, 有货运无人机和长续航电池: battery };
    const starts: number[] = [];
    for (const [name, state] of Object.entries(states)) {
      state.equipment.airPickup = true;
      const from = start - longestTripSteps(state);
      starts.push(from);
      expect(minutes(from), name).toBeGreaterThanOrEqual(12 * 60);
      expect(minutes(from), name).toBeLessThan(18 * 60);
      // 界面写的两个时刻就是核心里暂停区间两端的时刻：起点取整到分钟，写在暂停开始的那一分钟
      expect(airPickupPauseText(state), name).toBe(fmt(STR.upgrades.airPickup.pause, { start: clockText(from), end: '18:50' }));
      expect(airPickupItem(afterEnding(state)), name).toMatchObject({ pause: airPickupPauseText(state) });
      // 核心里返程接单暂停的区间正是从 from 到限飞结束
      for (const [step, on] of [[from - 1, true], [from, false], [end - 1, false], [end, true]] as const) {
        state.step = step;
        expect(airPickupOn(state), `${name} 第 ${String(step)} 步`).toBe(on);
      }
    }
    // 有货运无人机时一趟飞行更长，暂停开始得更早
    expect(starts[1]!).toBeLessThan(starts[0]!);
    expect(starts[2]!).toBeLessThan(starts[1]!);
    // 三种状态写出来的起点互不相同
    expect(new Set(Object.values(states).map((state) => airPickupPauseText(state))).size).toBe(3);
  });

  it('暂停时段的起点跟着现在的电池、提速和货运无人机变：提速之后一趟飞行更短，起点往后挪', () => {
    const { start } = MOUNTAIN_NIGHT_MARKET_AIRSPACE;
    const slow = roomy();
    const fast = structuredClone(slow);
    fast.equipment.speedFactor = 1.15;
    expect(longestTripSteps(fast)).toBeLessThan(longestTripSteps(slow));
    const minutesOf = (text: string | null): number => {
      const [hour = 0, minute = 0] = /每天 (\d+):(\d+)/.exec(text ?? '')?.slice(1).map(Number) ?? [];
      return hour * 60 + minute;
    };
    expect(minutesOf(airPickupPauseText(fast))).toBeGreaterThan(minutesOf(airPickupPauseText(slow)));
    // 起点早于限飞开始的 17:50
    expect(clockText(start)).toBe('17:50');
    for (const state of [slow, fast]) expect(minutesOf(airPickupPauseText(state))).toBeLessThan(17 * 60 + 50);
  });

  it('一趟飞行长过限飞开始之前的整段白天时，起点绕回前一天的晚上，写出来仍是正常的时刻', () => {
    const state = roomy();
    state.equipment.batteryFactor = 20;
    expect(MOUNTAIN_NIGHT_MARKET_AIRSPACE.start - longestTripSteps(state)).toBeLessThan(0);
    expect(airPickupPauseText(state)).toMatch(/^暂停时段　每天 (9|1\d|2[01]):\d{2} 至 18:50$/);
  });
});
