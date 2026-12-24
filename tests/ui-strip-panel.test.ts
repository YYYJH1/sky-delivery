// 窄条界面的部件：左栏的资金、时刻、片区和目标，右栏在标题、平时、高峰、日结、选中站点、试玩结束时各放什么，按钮接到哪个动作。
// 部件是 Preact 元素树，不开浏览器就能读。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { DAY_STEPS, createState, openEarlyDays, step } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { actions, dayEndOpen, demoEnd, dispatcherOpen, docked, menuOpen, run, selected, summaryPhase, titleOpen, titleView } from '../src/ui/state.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import type { StationCard, UiData } from '../src/ui/view-model.ts';
import { playGame } from '../tools/autoplay-lib.ts';

/** 部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，用变量路径在运行时载入。 */
const PANEL_PATH = '../src/ui/strip-panel.tsx';
const { StripHud } = (await import(/* @vite-ignore */ PANEL_PATH)) as { StripHud: (props: { d: UiData; buy: (card: StationCard) => unknown }) => unknown };

type Props = Record<string, unknown> & { onClick?: () => void };
interface Host {
  readonly name: string | undefined;
  readonly props: Props;
}

/** 展开函数部件（纸 Sheet 和星星除外），收集带名字的元素和全部文字。 */
function read(root: unknown): { hosts: Host[]; text: string } {
  const hosts: Host[] = [];
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node));
    } else if (node !== null && typeof node === 'object') {
      const { type, props } = node as { type?: unknown; props?: Props };
      const own = props ?? {};
      if (typeof type === 'function' && type.name === 'Stars') {
        texts.push(String(own.label));
      } else if (typeof type === 'function' && type.name !== 'Sheet') {
        walk((type as (value: unknown) => unknown)(own));
      } else {
        hosts.push({ name: (own['data-part'] ?? own.part) as string | undefined, props: own });
        walk(own.children);
      }
    }
  };
  walk(root);
  return { hosts, text: texts.join('\n') };
}

const bought: StationCard[] = [];
const show = (d: UiData): { hosts: Host[]; text: string } => read(StripHud({ d, buy: (card) => { bought.push(card); return `buy:${card.id}`; } }));
const part = (hosts: readonly Host[], name: string): Host | undefined => hosts.find((host) => host.name === name);
function click(hosts: readonly Host[], name: string): void {
  const host = part(hosts, name);
  if (host?.props.onClick === undefined) throw new Error(`no button ${name}`);
  host.props.onClick();
}
function dataOf(state: SimState): UiData {
  const d = computeUiData(state, { noteDistrict: 0, boardPeak: null, dayEndOpen: true });
  if (d === null) throw new Error('no ui data');
  return d;
}

/** 原城的一局玩到第 days 天过了 seconds 秒。 */
function playedTo(days: number, seconds: number): SimState {
  const { state } = playGame('balanced', 42, { days });
  const until = days * DAY_STEPS + seconds * 10;
  while (state.step < until) step(state);
  return state;
}

const noon = playedTo(3, 100);
const calm = playedTo(3, 20);
const night = playedTo(4, 0);
const original = { ...actions };

afterEach(() => {
  Object.assign(actions, original);
  bought.length = 0;
  docked.value = false;
  dayEndOpen.value = false;
  demoEnd.value = null;
  dispatcherOpen.value = false;
  menuOpen.value = false;
  selected.value = null;
  summaryPhase.value = 'closed';
  titleOpen.value = false;
  run.value = { paused: false, speed: 1 };
});

describe('左栏', () => {
  it('写资金、今日收入、第几天和时刻、高峰、每个开通片区的星级、当前片区的目标。点哪个片区就看哪个', () => {
    const d = dataOf(noon);
    const { hosts, text } = show(d);
    const words = fmt(STR.hud.ticket, { balance: d.balance, earned: d.earned }).split(String.fromCodePoint(0x3000));
    expect(words).toHaveLength(3);
    expect(text.split('\n')).toEqual(expect.arrayContaining([words[1], words[2], fmt(STR.hud.schedule.dayTime, { day: d.day, time: d.clock }), d.note.rest.trim()]));
    expect(d.districtStars.map((row) => row.district)).toEqual(d.noteChoices);
    const picked: number[] = [];
    actions.pickNoteDistrict = (district) => picked.push(district);
    for (const row of d.districtStars) {
      expect(text).toContain(row.name);
      expect(part(hosts, `strip-district-${row.district}`)?.props['aria-pressed']).toBe(row.district === d.note.district);
      click(hosts, `strip-district-${row.district}`);
    }
    expect(picked).toEqual(d.noteChoices);
  });
});

describe('右栏上面一行', () => {
  it('暂停和三档速度各接到自己的动作，现在的一档标成按下', () => {
    const calls: string[] = [];
    actions.togglePause = () => calls.push('pause');
    actions.setSpeed = (speed) => calls.push(`x${speed}`);
    run.value = { paused: false, speed: 2 };
    const { hosts } = show(dataOf(calm));
    for (const name of ['pause', 'x1', 'x2', 'x3']) {
      expect(part(hosts, name)?.props['aria-pressed'], name).toBe(name === 'x2');
      click(hosts, name);
    }
    expect(calls).toEqual(['pause', 'x1', 'x2', 'x3']);
  });

  it('贴在屏幕底边时有「回到完整窗口」，压矮的浏览器窗口里没有。菜单里的「窗口贴到屏幕底边」只有桌面版有', () => {
    const calls: boolean[] = [];
    actions.setDocked = (next) => calls.push(next);
    const d = dataOf(calm);
    expect(part(show(d).hosts, 'strip-undock')).toBeUndefined();
    docked.value = true;
    click(show(d).hosts, 'strip-undock');
    expect(calls).toEqual([false]);
    // 菜单用了 hook，不能直接展开，读源码核对这一项的条件和动作
    const code = readFileSync(new URL('../src/ui/components.tsx', import.meta.url), 'utf8');
    expect(code).toMatch(/\{!dockAvailable\.value \? null : \(\s*<button[^\n]*data-part="menu-dock" onClick=\{\(\) => actions\.setDocked\(true\)\}>\{STR\.strip\.dock\}/);
  });
});

describe('右栏下面放什么', () => {
  it('平时放第一座站点和它可以购买的几项，不用先点站点。点开另一座就换成那一座，有「关闭」', () => {
    const d = dataOf(calm);
    expect(d.stations.length).toBeGreaterThan(0);
    const { hosts, text } = show(d);
    expect(text).toContain(`buy:${d.fallbackStation}`);
    expect(part(hosts, 'strip-station-close')).toBeUndefined();
    const last = d.stations.at(-1) as StationCard;
    selected.value = last.id;
    let closed = 0;
    actions.closeStation = () => { closed += 1; };
    const picked = show(d);
    expect(picked.text).toContain(`buy:${last.id}`);
    click(picked.hosts, 'strip-station-close');
    expect(closed).toBe(1);
  });

  it('停机位有空的写空几个，没有空的不写', () => {
    const d = dataOf(calm);
    const card = d.stations[0] as StationCard;
    const bays = (free: number): string => show({ ...d, stations: [{ ...card, bays: 3, freeBays: free, bayLimit: 6 }] }).text;
    expect(bays(0)).toContain(fmt(STR.hud.card.bays, { count: 3, limit: 6 }));
    expect(bays(2)).toContain(fmt(STR.hud.card.baysFree, { count: 3, free: 2, limit: 6 }));
  });

  it('原城新开的局：价签开放以前点开站点，写资金到多少就能买无人机，开放以后换成购买的几项', () => {
    const fresh = createState({ mode: 'campaign', seed: 42 });
    openEarlyDays(fresh);
    selected.value = 0;
    const soon = fmt(STR.hud.card.buySoon, { price: ECONOMY_V1.droneBase });
    const before = show(dataOf(fresh));
    expect(before.text).toContain(soon);
    expect(before.text).not.toContain('buy:');
    expect(show(dataOf(calm)).text).not.toContain(soon.slice(0, 8));
    expect(show(dataOf(calm)).text).toContain('buy:0');
  });

  it('开局的几张订单要玩家自己点，自动派单打开以前右栏写这句，高峰开始了也还写着', () => {
    const fresh = createState({ mode: 'campaign', seed: 42 });
    expect(show(dataOf(fresh)).text).toContain(STR.tips.firstOrder);
    while (dataOf(fresh).live === null) step(fresh);
    expect(fresh.campaign?.opening.done).toBe(false);
    expect(show(dataOf(fresh)).text).toContain(STR.tips.firstOrder);
    expect(show(dataOf(noon)).text).not.toContain(STR.tips.firstOrder);
  });

  it('高峰里写各片区的单数和本场目标，点开站点时先看站点', () => {
    const d = dataOf(noon);
    expect(d.live?.rows.length).toBeGreaterThan(0);
    const { hosts, text } = show(d);
    for (const row of d.live?.rows ?? []) {
      expect(part(hosts, `strip-live-${row.district}`), row.counts).toBeDefined();
      // 片区名一段，三个数一段，一行放不下时三个数整个换行
      const [name, ...counts] = row.counts.split(String.fromCodePoint(0x3000));
      expect(counts).toHaveLength(3);
      expect(text).toContain(`${name}\n${counts.join(String.fromCodePoint(0x3000))}`);
      if (row.goal !== null) expect(text).toContain(row.goal);
    }
    selected.value = d.stations[0]?.id ?? null;
    expect(part(show(d).hosts, `strip-live-${d.live?.rows[0]?.district}`)).toBeUndefined();
  });

  it('能开通新片区时写在最上面，站点的停机位和无人机两行让给它，购买的几项还在。点开了站点就只看站点', () => {
    const d = dataOf(calm);
    const tag = { ...d.openTags[0], district: 1, ok: true } as UiData['openTags'][number];
    const line = fmt(STR.strip.openDistrictWeb, { district: '写字楼区' });
    const drones = fmt(STR.hud.card.drones, { count: (d.stations[0] as StationCard).drones });
    const { text } = show({ ...d, openTags: [tag] });
    expect(text).toContain(line);
    expect(text).not.toContain(drones);
    expect(text.indexOf(line)).toBeLessThan(text.indexOf('buy:'));
    selected.value = d.stations[0]?.id ?? null;
    const picked = show({ ...d, openTags: [tag] }).text;
    expect(picked).not.toContain(line);
    expect(picked).toContain(drones);
  });

  it('只列现在买得到的和只差钱的，没有空停机位这种买不了的不列', () => {
    const d = dataOf(calm);
    const card = d.stations[0] as StationCard;
    const line = (key: 'bay' | 'drone', reason: string | null) => ({ key, text: key, dim: true, reason, forecast: null });
    show({ ...d, stations: [{ ...card, buy: [line('bay', null), line('drone', STR.reasons.noFreeBay)] }] });
    expect(bought.at(-1)?.buy.map((item) => item.key)).toEqual(['bay']);
    expect(bought.at(-1)?.id).toBe(card.id);
  });

  it('高峰小结排成两列，「其中仍未送达」离开了它上面那一行读不懂，换成「超时未送达」', () => {
    const d = dataOf(playedTo(3, 185));
    summaryPhase.value = 'peek';
    const { text } = show(d);
    expect(text).toContain(d.summary?.title);
    expect(text).not.toContain(STR.summary.rows.lateOpen);
    expect(text.split('\n')).toEqual(expect.arrayContaining([STR.summary.rows.late, STR.strip.lateOpen, STR.strip.onTime]));
  });

  it('日结写标题、几行数和「继续」，有奖励可选时放两张奖励卡', () => {
    const d = dataOf(night);
    dayEndOpen.value = true;
    const { dayEnd } = d;
    if (dayEnd === null) throw new Error('no day report');
    let next = 0;
    actions.clickDayEndContinue = () => { next += 1; };
    const { hosts, text } = show(d);
    expect(text).toContain(dayEnd.title);
    for (const row of dayEnd.rows.slice(0, 4)) expect(text).toContain(row.label);
    click(hosts, 'strip-dayend-continue');
    expect(next).toBe(1);
    const cards: number[] = [];
    actions.clickRewardCard = (card) => cards.push(card);
    const reward = { selected: 1, locked: false, title: '', cards: [{ kind: 'a', name: '甲', effect: '甲的用处' }, { kind: 'b', name: '乙', effect: '乙的用处' }] };
    const offered = show({ ...d, dayEnd: { ...dayEnd, reward } as unknown as NonNullable<UiData['dayEnd']> });
    expect(offered.text).toContain('乙的用处');
    expect([part(offered.hosts, 'strip-reward-a'), part(offered.hosts, 'strip-reward-b')].map((host) => (host?.props.attrs as Record<string, string>)['aria-pressed'])).toEqual(['false', 'true']);
    click(offered.hosts, 'strip-reward-a');
    expect(cards).toEqual([0]);
  });

  it('刚打开程序停在标题画面时，写存档的几行和开始的按钮', () => {
    titleOpen.value = true;
    titleView.value = { hasCareer: true, lines: ['经营档一', '第 3 天'] };
    let entered = 0;
    actions.titleEnter = () => { entered += 1; };
    const { hosts, text } = show(dataOf(calm));
    expect(text).toContain('经营档一\n第 3 天');
    // 时钟停着，暂停和倍速不摆出来
    expect(part(hosts, 'pause')).toBeUndefined();
    expect(part(hosts, 'x1')).toBeUndefined();
    expect(text).toContain(STR.shell.title.resume);
    click(hosts, 'strip-start');
    expect(entered).toBe(1);
  });

  it('开着窄条里画不下的一页时，写在哪里看，给一个关上它的按钮。网页里没有「窗口」可回，写把窗口拉高', () => {
    dispatcherOpen.value = true;
    let back = 0;
    actions.stepBack = () => { back += 1; };
    const web = show(dataOf(calm));
    expect(web.text).toContain(STR.strip.elsewhereWeb);
    click(web.hosts, 'strip-back');
    expect(back).toBe(1);
    docked.value = true;
    expect(show(dataOf(calm)).text).toContain(STR.strip.elsewhere);
  });

  it('试玩版走完，日结小票收起之后，写去哪里看结果。左栏不再写升星还差什么', () => {
    const d = dataOf(night);
    expect(part(show(d).hosts, 'strip-goal')).toBeDefined();
    demoEnd.value = {} as unknown as NonNullable<typeof demoEnd.value>;
    dayEndOpen.value = true;
    expect(part(show(d).hosts, 'strip-goal')).toBeUndefined();
    expect(show(d).text).not.toContain(STR.strip.endedWeb);
    dayEndOpen.value = false;
    expect(show(d).text).toContain(STR.strip.endedWeb);
    docked.value = true;
    expect(show(d).text).toContain(STR.strip.ended);
  });
});
