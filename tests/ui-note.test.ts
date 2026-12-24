// 片区纸条：按核心的 districtNote 选哪一条句子并填上参数。另测星的写法，以及多个片区时怎么轮换。
// 句子里的准时率线、取消率线、订单的下限都取自内容表（STARS_V1），内容表重新校准之后这里不用改。文字取自词表。
// 还有纸条部件上几个按钮的排法：还差多少写在按钮右边，出现和消失都不推动按钮。
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DISTRICT_RATES_V1 } from '../src/content/districts_v1.ts';
import { EARLY_DAYS_V1 } from '../src/content/early_days_v1.ts';
import { STARS_V1 } from '../src/content/stars_v1.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { DAY_STEPS, advance, applyCommand, districtNote, openEarlyDays, unlock } from '../src/core/index.ts';
import type { NoteKind } from '../src/core/index.ts';
import { noteDistrictFor, nextNoteDistrict, noteText, noteView, openDistricts, starsText } from '../src/ui/note.ts';
import { buildDistrict, buildKind, buildMode, districtAnchors, mapFocus } from '../src/ui/state.ts';
import { batchOrders, campaignOf, campaignState, quietState, withMoney } from './campaign-helpers.ts';

/** 部件在这里直接当函数调用，不经过 Preact 渲染：纸条用到的两个 hook 换掉。 */
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  useState: (initial: unknown) => [initial, () => undefined],
  useLayoutEffect: () => undefined,
}));

/** 部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，用变量路径在运行时载入。 */
const PANELS_PATH = '../src/ui/note-panels.tsx';
const { DistrictNote, OpenTags } = (await import(/* @vite-ignore */ PANELS_PATH)) as Record<'DistrictNote' | 'OpenTags', (props: { d: unknown }) => unknown>;

/** 升到 star 星的条件，二星到五星。 */
function rule(star: number): { onTimeMin: number; cancelBelow: number | null } {
  const found = STARS_V1.rules.find((r) => r.star === star);
  if (found === undefined) throw new Error(`no rule for star ${star}`);
  return found;
}

const MIN = STARS_V1.minSample;
const NOTE = STR.hud.districtNote;

/** 一星片区不到订单下限时的整句。 */
function secondStar(key: 'secondStarToday' | 'secondStarRecent', done: number, district = '老街'): string {
  return fmt(NOTE[key], { district, min: MIN, needOnTime: rule(2).onTimeMin, done });
}

/**
 * 一批订单，各项按占总数的百分数给，总数是下限的 20 倍，所以不管下限是多少，订单都够数，比率也都是整数。
 * 百分数要是 5 的倍数。
 */
function share(parts: { onTime?: number; late?: number; cancelled?: number }): { onTime: number; late: number; cancelled: number } {
  const count = (percent: number | undefined): number => ((percent ?? 0) / 5) * MIN;
  return { onTime: count(parts.onTime), late: count(parts.late), cancelled: count(parts.cancelled) };
}

/** 第 day 天（从 0 数起）、老街、星级为 star 的状态，最近两天里有 counts 这些结果的订单。 */
function stateWith(star: number, day: number, counts: { onTime?: number; late?: number; cancelled?: number }, misses = 0) {
  const state = campaignState();
  const campaign = campaignOf(state);
  campaign.districts[0]!.star = star;
  campaign.rating[0]!.misses = misses;
  state.step = day * DAY_STEPS + 2000;
  batchOrders(state, 0, day, counts);
  return state;
}

describe('星的写法', () => {
  it('五颗：星级是几颗实心，其余空心', () => {
    expect(starsText(1)).toBe('★☆☆☆☆');
    expect(starsText(3)).toBe('★★★☆☆');
    expect(starsText(5)).toBe('★★★★★');
  });

  it('越界的星级夹在 0 到 5 之间', () => {
    expect(starsText(0)).toBe('☆☆☆☆☆');
    expect(starsText(9)).toBe('★★★★★');
    expect(starsText(-2)).toBe('☆☆☆☆☆');
  });
});

describe('片区纸条选哪一条', () => {
  it('游戏的第一天，一星：只看今天，写二星的准时率线，取自内容表', () => {
    const state = stateWith(1, 0, share({ onTime: 75, late: 25 }));
    const note = districtNote(state, 0);
    expect(note.kind).toBe('firstDay');
    expect(noteText(note)).toBe(fmt(NOTE.firstDay, { district: '老街', onTime: 75, needOnTime: rule(2).onTimeMin }));
  });

  it('第一天一个完成的订单也没有：一星写升二星要做到什么和已完成 0 单，不写准时率。二星以上写暂无完成订单', () => {
    const state = campaignState();
    const note = districtNote(state, 0);
    expect(note.kind).toBe('noData');
    expect(noteText(note)).toBe(secondStar('secondStarToday', 0));
    expect(noteText(districtNote(stateWith(2, 1, {}), 0))).toBe(fmt(NOTE.noData, { district: '老街' }));
  });

  it('完成的订单少于下限：一星写升二星要做到什么和已完成数，第一天写今天，之后写近两日。二星以上写不足下限的单数，日结星级不变', () => {
    const first = districtNote(stateWith(1, 0, { onTime: MIN - 1 }), 0);
    expect(first.kind).toBe('tooFew');
    expect(noteText(first)).toBe(secondStar('secondStarToday', MIN - 1));
    const later = districtNote(stateWith(1, 1, { onTime: 1, late: MIN - 2 }), 0);
    expect(later.kind).toBe('tooFew');
    expect(noteText(later)).toBe(secondStar('secondStarRecent', MIN - 1));
    const tooFew = fmt(NOTE.tooFew, { district: '老街', min: MIN });
    for (const star of [2, 3]) expect(noteText(districtNote(stateWith(star, 1, { onTime: MIN - 1 }), 0))).toBe(tooFew);
  });

  it('片区今天刚开通也写今天，开通后的下一天写近两日', () => {
    const state = quietState({}, false);
    advance(state, DAY_STEPS + 2000);
    // 第二天：老街开局就开着，日结记录里有它
    batchOrders(state, 0, 1, { onTime: 3 });
    expect(noteView(state, 0).text).toBe(secondStar('secondStarRecent', 3));
    // 写字楼区这一天才开通
    campaignOf(state).districts[1] = { open: true, star: 1 };
    expect(noteView(state, 1).text).toBe(secondStar('secondStarToday', 0, '写字楼区'));
    advance(state, DAY_STEPS);
    expect(noteView(state, 1).text).toBe(secondStar('secondStarRecent', 0, '写字楼区'));
  });

  it('恰好等于下限：照常写升星的条件', () => {
    const note = districtNote(stateWith(1, 0, { onTime: MIN }), 0);
    expect(note.kind).toBe('firstDay');
    expect(noteText(note)).toBe(fmt(NOTE.firstDay, { district: '老街', onTime: 100, needOnTime: rule(2).onTimeMin }));
  });

  it('第二天起仍是一星：近两日准时率，写二星的准时率线', () => {
    const state = stateWith(1, 1, share({ onTime: 50, late: 50 }));
    const note = districtNote(state, 0);
    expect(note.kind).toBe('toTwoStars');
    expect(noteText(note)).toBe(fmt(NOTE.toTwoStars, { district: '老街', onTime: 50, needOnTime: rule(2).onTimeMin }));
  });

  it('二星：写升三星的条件，准时率线和取消率线都取自内容表', () => {
    const state = stateWith(2, 1, share({ onTime: 75, late: 25 }));
    const note = districtNote(state, 0);
    expect(note.kind).toBe('toNextStar');
    expect(noteText(note)).toBe(
      fmt(NOTE.toThreeStarsUp, { district: '老街', star: '三', needOnTime: rule(3).onTimeMin, needCancelRate: rule(3).cancelBelow as number, onTime: 75, cancelRate: 0 }),
    );
  });

  it('三星和四星：升高一星的条件跟着变，星写成汉字', () => {
    expect(noteText(districtNote(stateWith(3, 1, share({ onTime: 80, late: 20 })), 0))).toBe(
      fmt(NOTE.toThreeStarsUp, { district: '老街', star: '四', needOnTime: rule(4).onTimeMin, needCancelRate: rule(4).cancelBelow as number, onTime: 80, cancelRate: 0 }),
    );
    expect(noteText(districtNote(stateWith(4, 1, share({ onTime: 90, late: 10 })), 0))).toBe(
      fmt(NOTE.toThreeStarsUp, { district: '老街', star: '五', needOnTime: rule(5).onTimeMin, needCancelRate: rule(5).cancelBelow as number, onTime: 90, cancelRate: 0 }),
    );
  });

  it('五星：写已达五星', () => {
    const note = districtNote(stateWith(5, 1, share({ onTime: 95, cancelled: 5 })), 0);
    expect(note.kind).toBe('maxStars');
    expect(noteText(note)).toBe(fmt(NOTE.maxStars, { district: '老街', onTime: 95, cancelRate: 5 }));
  });

  it('可能降星，准时率没达到：三星，上次日结没有达到，现在近两日准时率 25%，要保持在二星的准时率线以上', () => {
    const state = stateWith(3, 1, share({ onTime: 25, late: 75 }), 1);
    const note = districtNote(state, 0);
    expect(note.kind).toBe('dropByOnTime');
    expect(noteText(note)).toBe(fmt(NOTE.dropByOnTime, { district: '老街', needOnTime: rule(2).onTimeMin, onTime: 25 }));
  });

  it('可能降星，取消率没达到：四星，准时率够但取消率不低于三星的线，写要低于这条线', () => {
    // 取消率取三星的线再多一些，准时率远高于三星的线
    const need = rule(3).cancelBelow as number;
    const cancelled = Math.ceil((need + 1) / 5) * 5;
    const state = stateWith(4, 1, share({ onTime: 100 - cancelled, cancelled }), 1);
    const note = districtNote(state, 0);
    expect(note.kind).toBe('dropByCancel');
    expect(noteText(note)).toBe(fmt(NOTE.dropByCancel, { district: '老街', needCancelRate: need, cancelRate: cancelled }));
  });

  it('可能降星的状态里，现在的统计已经达到了要保持的线：仍写升星的那一条', () => {
    const state = stateWith(3, 1, share({ onTime: 80, late: 20 }), 1);
    expect(districtNote(state, 0).kind).toBe('toNextStar');
  });

  it('可能降星的两条优先于订单太少：订单够数就写降星，不够数写订单太少，一张也没有写暂无完成订单', () => {
    expect(districtNote(stateWith(3, 1, share({ late: 100 }), 1), 0).kind).toBe('dropByOnTime');
    expect(districtNote(stateWith(3, 1, { late: MIN - 1 }, 1), 0).kind).toBe('tooFew');
    expect(districtNote(stateWith(3, 1, {}, 1), 0).kind).toBe('noData');
  });

  it('八种写法都能出整句，都从片区名写起：界面把片区名和星画在一起，后面接这一句的其余部分', () => {
    const seen = new Set<NoteKind>();
    const cases = [
      stateWith(1, 0, share({ onTime: 100 })),
      stateWith(1, 1, share({ onTime: 100 })),
      stateWith(2, 1, share({ onTime: 100 })),
      stateWith(5, 1, share({ onTime: 100 })),
      stateWith(3, 1, share({ late: 100 }), 1),
      stateWith(4, 1, share({ onTime: 90, cancelled: 10 }), 1),
      stateWith(1, 0, {}),
      stateWith(1, 0, { onTime: 1 }),
    ];
    for (const state of cases) {
      const view = noteView(state, 0);
      seen.add(view.kind);
      expect(view.text.startsWith(view.name)).toBe(true);
      expect(view.name + view.rest).toBe(view.text);
      expect(view.rest.startsWith('　')).toBe(true);
      expect(view.text).not.toMatch(/undefined|NaN|\{|\}/);
    }
    expect([...seen].sort()).toEqual(['dropByCancel', 'dropByOnTime', 'firstDay', 'maxStars', 'noData', 'toNextStar', 'toTwoStars', 'tooFew']);
  });

  it('只读：算纸条不改状态', () => {
    const state = stateWith(3, 1, share({ onTime: 25, late: 75 }), 1);
    const json = JSON.stringify(state);
    noteView(state, 0);
    expect(JSON.stringify(state)).toBe(json);
  });
});

describe('纸条的视图', () => {
  it('带星级、是不是可能掉星', () => {
    const risky = noteView(stateWith(3, 1, share({ late: 100 }), 1), 0);
    expect(risky).toMatchObject({ district: 0, name: '老街', star: 3, kind: 'dropByOnTime', atRisk: true });
    expect(noteView(stateWith(2, 1, share({ onTime: 100 })), 0).atRisk).toBe(false);
  });

  it('别的片区开通之后，也能看它的纸条', () => {
    const state = stateWith(2, 1, share({ onTime: 100 }));
    campaignOf(state).districts[1]!.open = true;
    campaignOf(state).districts[1]!.star = 3;
    const view = noteView(state, 1);
    expect(view).toMatchObject({ name: '写字楼区', star: 3 });
    expect(view.text.startsWith('写字楼区　')).toBe(true);
    expect(view.kind).toBe('noData'); // 老街的订单不算写字楼区的
  });

  it('原城大学城从开通当天起显示各天开业倍率，开业期结束后收起', () => {
    const state = quietState({}, false);
    const campaign = campaignOf(state);
    const campus = 2;
    const openDay = 5;
    advance(state, openDay * DAY_STEPS + 2700);
    campaign.money = 10_000;
    campaign.districts[1] = { open: true, star: 4 };
    unlock(state, 'showCampus');
    expect(noteView(state, campus).opening).toBeNull();
    expect(applyCommand(state, { type: 'openDistrict', district: campus }).ok).toBe(true);

    for (const [index, multiplier] of DISTRICT_RATES_V1[campus]!.opening!.entries()) {
      expect(noteView(state, campus).opening).toBe(`开业第 ${index + 1} 天，订单量约为平时的 ${Math.round(100 * multiplier)}%`);
      advance(state, (openDay + index + 1) * DAY_STEPS + 1 - state.step);
    }
    for (let day = 3; day <= 7; day++) {
      expect(noteView(state, campus).opening).toBe(`开业第 ${day} 天，普通单约为平时的 65%。配齐 4 架或到第 8 天恢复正常。`);
      advance(state, DAY_STEPS);
    }
    expect(noteView(state, campus).opening).toBeNull();
  });

  it('新开的原城经营，写字楼区开业头一周写今天和明天各约几成，第八天收起', () => {
    const state = withMoney(quietState());
    openEarlyDays(state);
    campaignOf(state).districts[0]!.star = 3;
    expect(noteView(state, 1).opening).toBeNull();
    expect(applyCommand(state, { type: 'openDistrict', district: 1 }).ok).toBe(true);
    const table = EARLY_DAYS_V1.officeOpening;
    table.forEach((multiplier, i) => {
      const next = i + 1 < table.length ? Math.round(100 * table[i + 1]!) : 100;
      expect(noteView(state, 1).opening).toBe(`开业第 ${i + 1} 天，订单量约为平时的 ${Math.round(100 * multiplier)}%，明天 ${next}%`);
      advance(state, (i + 1) * DAY_STEPS + 1 - state.step);
    });
    expect(noteView(state, 1).opening).toBeNull();
  });

  it('旧规则的局写字楼区、水乡大学城开通时不显示此提示', () => {
    const original = campaignState();
    campaignOf(original).districts[1]!.open = true;
    expect(noteView(original, 1).opening).toBeNull();

    const waterTown = campaignState({ city: 'waterTown' });
    campaignOf(waterTown).districts[2]!.open = true;
    expect(noteView(waterTown, 2).opening).toBeNull();
  });
});

describe('几个片区之间换着看', () => {
  it('已开通的片区按编号：开局只有老街', () => {
    expect(openDistricts(campaignState())).toEqual([0]);
  });

  it('想看的片区没开通时，看编号最小的已开通的片区', () => {
    const state = campaignState();
    expect(noteDistrictFor(state, 1)).toBe(0);
    expect(noteDistrictFor(state, 0)).toBe(0);
  });

  it('点片区名：在已开通的片区里轮换，到头回到第一个；只有一个时不变', () => {
    const state = campaignState();
    expect(nextNoteDistrict(state, 0)).toBe(0);
    campaignOf(state).districts[1]!.open = true;
    expect(nextNoteDistrict(state, 0)).toBe(1);
    expect(nextNoteDistrict(state, 1)).toBe(0);
    campaignOf(state).districts[2]!.open = true;
    expect(nextNoteDistrict(state, 1)).toBe(2);
    expect(nextNoteDistrict(state, 2)).toBe(0);
  });

  it('当前的片区不在已开通的片区里时，轮换从第一个开始', () => {
    const state = campaignState();
    campaignOf(state).districts[1]!.open = true;
    expect(nextNoteDistrict(state, 2)).toBe(0);
  });
});

/** 页面上的一个元素：函数部件（Sheet 除外）展开成它画出来的东西。 */
interface Drawn {
  readonly tag: string;
  readonly props: Record<string, unknown>;
  readonly children: readonly Drawn[];
}

function drawn(node: unknown): Drawn[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (node === null || typeof node !== 'object') return [];
  const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
  if (props === undefined) return [];
  if (typeof type === 'function' && type.name !== 'Sheet') return drawn((type as (value: unknown) => unknown)(props));
  return [{ tag: typeof type === 'string' ? type : 'sheet', props, children: drawn(props.children) }];
}

function all(nodes: readonly Drawn[], match: (node: Drawn) => boolean): Drawn[] {
  return nodes.flatMap((node) => [...(match(node) ? [node] : []), ...all(node.children, match)]);
}

/** 一个元素写成 data-part，没有的写类名。 */
const label = (node: Drawn): unknown => node.props['data-part'] ?? node.props.class;

/** 纸条上和按钮排法有关的数据，别的项都没有。 */
function noteData(part: { note?: object; officeSetup?: object | null; canFocusDistricts?: boolean }): unknown {
  return {
    note: { district: 1, name: '写字楼区', star: 3, rest: '', extra: null, opening: null, padRoofs: false, campusFleet: null, ...part.note },
    noteChoices: [], officeSetup: part.officeSetup ?? null, southMarketSetup: null, eastStationSetup: null, districtGuide: null,
    canFocusDistricts: part.canFocusDistricts ?? false, districtActivities: { tabs: [{ district: 1 }] }, southFair: null,
  };
}

const render = (d: unknown): Drawn[] => drawn(DistrictNote({ d }));
/** 每一组按钮和它右边的位置：按钮是哪个，位置里现在写了什么。 */
const groups = (tree: Drawn[]) => all(tree, (node) => node.props.class === 'note-buy').map((group) => {
  const [button, slot] = group.children;
  expect([group.children.length, button!.tag, slot!.props.class]).toEqual([2, 'button', 'note-gap']);
  return { button: label(button!), sample: slot!.props['data-size'], gap: slot!.children.map(label) };
});

describe('写字楼区的开通牌', () => {
  /** 牌子上从上到下有哪几行，每行写了什么。 */
  function sign(office: object): [unknown, unknown][] {
    districtAnchors.value = [{ district: 1, x: 0, y: 0, w: 100, h: 60 }];
    const tag = { district: 1, price: 200, ok: true, dim: false, reason: null, office: { readyDay: null, roofs: [], budget: null, ...office } };
    const paper = all(drawn(OpenTags({ d: { openTags: [tag] } })), (node) => node.props.part === 'office-preparation')[0]!;
    districtAnchors.value = [];
    return paper.children.map((node) => [label(node), node.props.children]);
  }
  const text = STR.hud.office;

  it('写开通、建站和两架无人机一共要预留多少，还差多少', () => {
    expect(sign({ budget: { total: 601, station: 251, fleet: 150, shortfall: 300 } })).toEqual([
      ['office-startup-budget', fmt(text.budget, { total: 601 })],
      ['office-cost-breakdown', fmt(text.breakdown, { opening: 200, station: 251, fleet: 150 })],
      ['office-startup-gap', fmt(text.shortfall, { amount: 300 })],
    ]);
  });
});

describe('纸条上的按钮：还差多少写在右边', () => {
  const roof = (shortfall: number) => ({ kind: 'roof', build: 'buildStation', total: 500, shortfall });

  it('写字楼区配齐行：按钮在前，右边的位置钱够不够都在', () => {
    for (const shortfall of [3, 0]) {
      const fleet = { kind: 'fleet', station: 1, count: 0, total: 135, shortfall, buy: { ok: shortfall === 0, reason: shortfall === 0 ? null : 'notEnoughMoney', price: 60 } };
      for (const [setup, button] of [[roof(shortfall), 'note-office-build'], [fleet, 'note-office-buy']] as const) {
        expect(groups(render(noteData({ officeSetup: setup })))).toEqual([{
          button, sample: fmt(STR.hud.office.shortfall, { amount: 9999 }), gap: shortfall === 0 ? [] : ['note-office-setup-gap'],
        }]);
      }
    }
  });

  it('大学城配齐行：选屋顶和买无人机两种按钮都是这样排，选屋顶时预算的位置还占着', () => {
    const campus = (action: object) => noteData({ note: { district: 2, campusFleet: { text: '本区 0 架无人机', action } } });
    for (const shortfall of [3, 0]) {
      expect(groups(render(campus(roof(shortfall))))).toEqual([{
        button: 'note-campus-roofs', sample: fmt(STR.hud.campus.gap, { amount: 9999 }), gap: shortfall === 0 ? [] : ['note-campus-gap'],
      }]);
      const station = campus({ kind: 'station', station: 1, next: { type: 'buyDrone', price: 60, shortfall } });
      expect(groups(render(station))).toEqual([{
        button: 'note-campus-buy', sample: fmt(STR.hud.campus.gap, { amount: 9999 }), gap: shortfall === 0 ? [] : ['note-campus-gap'],
      }]);
      const row = all(render(station), (node) => node.props.class === 'note-extra note-local-setup')[0]!;
      expect(row.children.map(label)).toEqual(['note-campus-fleet', 'note-campus-station', 'note-buy']);
    }
    // 一键配齐的选屋顶状态：预算和还差多少都不写，预算的位置还在，按钮前面的东西不变
    const bundle = { kind: 'roof', build: 'buildLandingPad', total: 900, shortfall: 3, bundle: true };
    const before = all(render(campus(bundle)), (node) => node.props.class === 'note-extra note-local-setup')[0]!.children;
    buildMode.value = true;
    buildKind.value = 'buildLandingPad';
    buildDistrict.value = 2;
    const choosing = all(render(campus(bundle)), (node) => node.props.class === 'note-extra note-local-setup')[0]!.children;
    buildMode.value = false;
    buildDistrict.value = null;
    expect(before.map(label)).toEqual(['note-campus-fleet', 'note-campus-budget', 'note-buy']);
    expect(choosing.map(label)).toEqual(['note-campus-fleet', 'note-held', 'note-buy']);
    expect(choosing[1]!.props['aria-hidden']).toBe('true');
    expect(choosing[1]!.props.children).toBe(before[1]!.props.children);
  });

  it('划起降点和看地图的按钮排在会变的东西前面', () => {
    const row = all(render(noteData({ note: { padRoofs: true, extra: '准时率比保星线高 3 个百分点' } })),
      (node) => node.props.class === 'note-extra')[0]!;
    expect(row.children.map(label)).toEqual(['note-pad-roofs', 'note-extra']);
    mapFocus.value = 1;
    const actions = all(render(noteData({ canFocusDistricts: true })), (node) => node.props.class === 'note-map-actions')[0]!;
    mapFocus.value = null;
    expect(actions.children.map(label)).toEqual(['district-focus', 'district-activities-open', 'district-overview']);
  });

  it('样式：按钮和右边的位置不分行，位置的宽按那个够大的数目留着', () => {
    const css = readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.note-buy\s*\{[^}]*white-space:\s*nowrap;/);
    expect(css).toMatch(/\.note-gap::before\s*\{\s*content:\s*attr\(data-size\);\s*visibility:\s*hidden;\s*\}/);
    expect(css).toMatch(/\.note-gap::before,\s*\.note-gap > span\s*\{\s*grid-area:\s*1 \/ 1;\s*\}/);
    expect(css).toMatch(/\.note-held\s*\{\s*visibility:\s*hidden;\s*\}/);
  });
});
