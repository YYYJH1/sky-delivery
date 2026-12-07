// 站长手册的界面：菜单里第一次日结之后才有「站长手册」，水乡没有；手册的十二行写目标和达成的游戏日，没达成的写最好的一次；
// 达成的项数换来的三种屋顶装饰在站点小卡里的选项；界面接线（菜单、关闭、Esc、键盘、焦点）和样式。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DISTRICTS, STR, fmt, starNumeral } from '../src/content/strings.zh.ts';
import { HANDBOOK_DECORATION_IDS, HANDBOOK_GOAL_IDS, HANDBOOK_V1 } from '../src/core/index.ts';
import type { DayRecord, HandbookGoalId, SimState } from '../src/core/index.ts';
import { bestText, goalText, handbookShown, handbookView } from '../src/ui/handbook.ts';
import { decorationView } from '../src/ui/neighborhood.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'src', 'ui');
const read = (file: string): string => readFileSync(join(UI, file), 'utf8');
/** 去掉注释，只看代码。 */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const TEXT = STR.handbook;

/** 一份最简单的日结记录：没有订单，没有片区的行。 */
function emptyDay(day: number): DayRecord {
  return {
    day, step: (day + 1) * 3600, ordered: 0, resolved: 0, onTime: 0, late: 0, cancelled: 0, pending: 0, income: 0, districts: [],
    peaksJudged: 0, peaksCleared: 0, busy: null, effects: [], business: [],
  };
}

/** 已经过了第一次日结的原城经营档，手册里按给的内容记。 */
function booked(done: Partial<Record<HandbookGoalId, number>> = {}, best: Partial<Record<HandbookGoalId, number>> = {}): SimState {
  const state = quietState();
  campaignOf(state).days.push(emptyDay(0));
  campaignOf(state).handbook = { done, best };
  return state;
}

describe('菜单里什么时候有「站长手册」', () => {
  it('原城的经营档，第一次日结之后才有', () => {
    const fresh = quietState();
    expect(handbookShown(fresh)).toBe(false);
    expect(computeUiData(fresh, DEFAULT_VIEW)?.handbookShown).toBe(false);
    expect(handbookShown(booked())).toBe(true);
    expect(computeUiData(booked(), DEFAULT_VIEW)?.handbookShown).toBe(true);
  });

  it('水乡没有，日结了也没有', () => {
    const water = quietState({ city: 'waterTown' });
    campaignOf(water).days.push(emptyDay(0));
    expect(handbookShown(water)).toBe(false);
    expect(computeUiData(water, DEFAULT_VIEW)?.handbookShown).toBe(false);
    expect(handbookView(water)).toBeNull();
  });

  it('手册的内容只在手册开着时才算，没开着是 null', () => {
    const state = booked();
    expect(computeUiData(state, DEFAULT_VIEW)?.handbook).toBeNull();
    const open = computeUiData(state, { ...DEFAULT_VIEW, handbookOpen: true })?.handbook;
    expect(open?.rows).toHaveLength(12);
  });

  it('旧档读进来手册是空的：菜单里照样有，十二行都写尚无记录', () => {
    const state = quietState();
    campaignOf(state).days.push(emptyDay(0));
    expect(campaignOf(state).handbook).toBeUndefined();
    const view = handbookView(state);
    expect(view?.done).toBe(0);
    expect(view?.rows.every((row) => row.status === TEXT.noRecord && !row.done)).toBe(true);
  });
});

describe('手册的内容', () => {
  it('十二行按内容表的次序，每行有目标的写法，门槛是内容表里的数', () => {
    const view = handbookView(booked());
    expect(view?.rows.map((row) => row.id)).toEqual([...HANDBOOK_GOAL_IDS]);
    for (const row of view?.rows ?? []) expect(row.text).toBe(goalText(row.id));
    const text = (id: HandbookGoalId): string => goalText(id);
    expect(text('noonOnTime')).toBe(fmt(TEXT.goals.noonOnTime, { orders: HANDBOOK_V1.noonOnTime.minOrders, pct: HANDBOOK_V1.noonOnTime.pct }));
    expect(text('noonOnTime')).toContain(String(HANDBOOK_V1.noonOnTime.minOrders));
    expect(text('incomeDay')).toContain(`¥${HANDBOOK_V1.incomeDay.income}`);
    expect(text('fewStations')).toContain(starNumeral(HANDBOOK_V1.fewStations.stars));
    expect(text('fewStations')).toContain(String(HANDBOOK_V1.fewStations.maxStations));
    expect(text('businessTier')).toContain('三档');
    expect(text('steadyDays')).toContain(String(HANDBOOK_V1.steadyDays.minOrders));
    expect(text('allFiveStars')).toContain('五星');
  });

  it('达成的一行写达成的游戏日（从 1 数起），没达成的写最好的一次，一次也没有写尚无记录', () => {
    const view = handbookView(booked({ cleanPeak: 2, incomeDay: 40 }, { eveningOnTime: 87, droneDay: 19, noCancelDay: 4 }));
    const row = (id: HandbookGoalId) => view?.rows.find((entry) => entry.id === id);
    expect(row('cleanPeak')).toMatchObject({ done: true, day: 3, status: '第 3 天' });
    expect(row('incomeDay')).toMatchObject({ done: true, day: 41, status: '第 41 天' });
    expect(row('eveningOnTime')).toMatchObject({ done: false, day: null, status: '最好一次 87%' });
    expect(row('droneDay')?.status).toBe('最好一次 19 单');
    expect(row('noCancelDay')?.status).toBe('最好一次 取消 4 单');
    expect(row('groupMeal')?.status).toBe(TEXT.noRecord);
  });

  it('第 1 天达成的写第 1 天：游戏日从 0 数起，界面从 1 数起', () => {
    const view = handbookView(booked({ onTimeDay: 0 }));
    expect(view?.rows.find((row) => row.id === 'onTimeDay')?.status).toBe('第 1 天');
  });

  it('每一项没达成时最好一次的写法：业务按「条」数，片区只写已达到的个数', () => {
    expect(bestText('noonOnTime', 91)).toBe('最好一次 91%');
    expect(bestText('cleanPeak', 3)).toBe('最好一次 超时和取消共 3 单');
    expect(bestText('incomeDay', 4210)).toBe('最好一次 ¥4210');
    expect(bestText('steadyDays', 2)).toBe('最好一次 连续 2 天');
    expect(bestText('groupMeal', 83)).toBe('最好一次 83%');
    expect(bestText('businessTier', 2)).toBe('最好一次 2 条业务达到三档');
    expect(bestText('fewStations', 2)).toBe('最好一次 2 个片区达到三星');
    expect(bestText('allFiveStars', 3)).toBe('最好一次 3 个片区达到五星');
  });

  it('目标的写法同核心的判定：片区写出名称，星级写「达到」，业务写「条」，数量写「不少于」', () => {
    expect(goalText('fewStations')).toBe(`老街、写字楼区和大学城同时达到三星时，站点和起降点合计不超过 ${HANDBOOK_V1.fewStations.maxStations} 个`);
    expect(goalText('allFiveStars')).toBe('结局之后，原城的每个片区都达到五星');
    expect(goalText('businessTier')).toBe(`签下不少于 ${HANDBOOK_V1.businessTier.minSigned} 条业务且全部在三档及以上`);
    expect(goalText('onTimeDay')).toBe(`一天准时送达不少于 ${HANDBOOK_V1.onTimeDay.orders} 单`);
    expect(goalText('droneDay')).toBe(`一架无人机一天送达不少于 ${HANDBOOK_V1.droneDay.orders} 单`);
    // 少量站点一项里写的三个片区，就是核心判定的前三个片区，名称取自词表
    expect(goalText('fewStations')).toContain([DISTRICTS[0], DISTRICTS[1]].join('、') + `和${DISTRICTS[2]}`);
    for (const id of HANDBOOK_GOAL_IDS) expect(goalText(id), id).not.toMatch(/(?<!达)到[一二三四五]星|份业务/);
  });

  it('上面写已达成的项数，和每满几项解锁一种装饰，三种装饰各写解锁了没有', () => {
    const none = handbookView(booked());
    expect(none?.progress).toBe('已达成 0 项，共 12 项');
    expect(none?.rewardLine).toBe(`每达成 ${HANDBOOK_V1.goalsPerDecoration} 项，解锁一种屋顶装饰`);
    expect(none?.rewards.map((reward) => reward.text)).toEqual(['风向袋　达成 4 项后解锁', '鸽笼　达成 8 项后解锁', '晾衣绳　达成 12 项后解锁']);
    const done = Object.fromEntries(HANDBOOK_GOAL_IDS.slice(0, 5).map((id, i) => [id, i]));
    const five = handbookView(booked(done));
    expect(five?.done).toBe(5);
    expect(five?.progress).toBe('已达成 5 项，共 12 项');
    expect(five?.rewards.map((reward) => reward.unlocked)).toEqual([true, false, false]);
    expect(five?.rewards[0]?.text).toBe('风向袋　已解锁');
    expect(five?.rows.filter((row) => row.done)).toHaveLength(5);
  });

  it('三种装饰的名称取自词表，和站点小卡里的一样', () => {
    const view = handbookView(booked());
    expect(view?.rewards.map((reward) => reward.name)).toEqual(HANDBOOK_DECORATION_IDS.map((id) => STR.cityLife.decorations[id]));
  });
});

describe('站点小卡里的三种装饰选项', () => {
  /** 达成前 n 项的状态，结局还没到。 */
  function reached(n: number): SimState {
    const state = withMoney(quietState());
    campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.slice(0, n).map((id, i) => [id, i])), best: {} };
    return state;
  }

  it('达成的项数不够时锁着，选项上写要达成几项', () => {
    const state = withMoney(quietState());
    campaignOf(state).ending = { step: 0, days: 1, orders: 0 };
    const view = decorationView(state, 0, true);
    const lock = (id: string): string | null | undefined => view?.choices.find((choice) => choice.id === id)?.locked;
    expect(lock('windsock')).toBe(fmt(STR.cityLife.decorationHandbookGate, { count: 4 }));
    expect(lock('dovecote')).toBe(fmt(STR.cityLife.decorationHandbookGate, { count: 8 }));
    expect(lock('clothesline')).toBe(fmt(STR.cityLife.decorationHandbookGate, { count: 12 }));
    expect(lock('windsock')).toBe('达成 4 项站长手册目标后解锁');
  });

  it('每满四项放开一种，已经放开的不再写条件', () => {
    const locked = (n: number): string[] => (decorationView(reached(n), 0, true)?.choices ?? []).filter((choice) => choice.locked !== null && HANDBOOK_DECORATION_IDS.includes(choice.id as never)).map((choice) => choice.id);
    expect(locked(4)).toEqual(['dovecote', 'clothesline']);
    expect(locked(8)).toEqual(['clothesline']);
    expect(locked(12)).toEqual([]);
  });

  it('结局之前，手册换来了装饰，小卡里就有装饰选项；没换来时没有', () => {
    expect(decorationView(reached(3), 0, true)).toBeNull();
    expect(computeUiData(reached(3), DEFAULT_VIEW)?.stations[0]?.decorations).toBeNull();
    const four = computeUiData(reached(4), DEFAULT_VIEW)?.stations[0]?.decorations;
    expect(four?.choices.find((choice) => choice.id === 'windsock')?.locked).toBeNull();
    // 结局之前盆栽和信号旗仍是锁着的
    expect(four?.choices.find((choice) => choice.id === 'plants')?.locked).not.toBeNull();
    expect(four?.choices.find((choice) => choice.id === 'flag')?.locked).not.toBeNull();
  });

  it('装上之后选中的是它', () => {
    const state = reached(4);
    must(state, { type: 'decorateStation', station: 0, decoration: 'windsock' });
    expect(decorationView(state, 0, false)?.selected).toBe('windsock');
  });

  it('水乡和山城没有手册：小卡里只有撤下、盆栽、灯串、条纹遮阳棚、信号旗，没有手册的三种，也没有「站长手册」的锁定说明', () => {
    const ids = ['none', 'plants', 'lantern', 'awning', 'flag'];
    for (const city of ['waterTown', 'mountain'] as const) {
      const state = withMoney(quietState({ city }));
      campaignOf(state).days.push(emptyDay(0), emptyDay(1));
      const view = decorationView(state, 0, true);
      expect(view?.choices.map((choice) => choice.id), city).toEqual(ids);
      expect(view?.choices.map((choice) => choice.label), city).toEqual(ids.map((id) => STR.cityLife.decorations[id as keyof typeof STR.cityLife.decorations]));
      expect(view?.choices.some((choice) => (choice.locked ?? '').includes('站长手册')), city).toBe(false);
      // 界面数据里是同一份
      expect(computeUiData(state, DEFAULT_VIEW)?.stations[0]?.decorations?.choices.map((choice) => choice.id), city).toEqual(ids);
      // 存档里即使有手册的记录，也不多出这三种
      campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id, i) => [id, i])), best: {} };
      expect(decorationView(state, 0, true)?.choices.map((choice) => choice.id), city).toEqual(ids);
    }
  });

  it('对照：原城的八个选项里手册的三种排在最后，选项里的字没有变', () => {
    const view = decorationView(reached(4), 0, true);
    expect(view?.choices.map((choice) => choice.id)).toEqual(['none', 'plants', 'lantern', 'awning', 'flag', ...HANDBOOK_DECORATION_IDS]);
  });
});

describe('界面接线', () => {
  const game = codeOf(read('game.ts'));
  const components = codeOf(read('components.tsx'));
  const panel = codeOf(read('handbook-panel.tsx'));
  const state = codeOf(read('state.ts'));
  const css = readFileSync(join(UI, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('状态和动作：手册开着的信号，打开和关上两个动作', () => {
    expect(state).toContain('export const handbookOpen = signal(false);');
    expect(state).toContain('openHandbook(): void;');
    expect(state).toContain('closeHandbook(): void;');
    expect(state).toContain('openHandbook: none,');
    expect(state).toContain('closeHandbook: none,');
  });

  it('打开：要菜单开着，不是挑战，菜单里有这一项；打开之后马上刷新界面数据', () => {
    const open = game.slice(game.indexOf('actions.openHandbook = () => {'), game.indexOf('actions.closeHandbook = () => {'));
    expect(open).toContain('!menuOpen.peek()');
    expect(open).toContain('challenge !== null');
    expect(open).toContain('uiData.peek()?.handbookShown !== true');
    expect(open).toContain('handbookOpen.value = true;');
    expect(open).toContain('refreshUi();');
  });

  it('关上手册回到菜单：只收起手册，不收菜单；菜单关上时手册一起关上', () => {
    const close = game.slice(game.indexOf('actions.closeHandbook = () => {'), game.indexOf('const shownPeak'));
    expect(close).toContain('handbookOpen.value = false;');
    expect(close).not.toContain('closeMenu');
    const menu = game.slice(game.indexOf('function closeMenu('), game.indexOf('actions.closeMenu = () => closeMenu();'));
    expect(menu).toContain('handbookOpen.value = false;');
  });

  it('Esc 和右键一层一层取消：手册排在制作人员页和设置页前面，在菜单前面', () => {
    const cancel = game.slice(game.indexOf('function cancelOne(): void {'), game.indexOf("canvas.addEventListener('contextmenu'"));
    expect(cancel).toContain('else if (handbookOpen.peek()) actions.closeHandbook();');
    expect(cancel.indexOf('handbookOpen.peek()')).toBeLessThan(cancel.indexOf('creditsOpen.peek()'));
    expect(cancel.indexOf('handbookOpen.peek()')).toBeLessThan(cancel.indexOf('menuOpen.peek()'));
  });

  it('界面数据按手册开没开着来算内容', () => {
    expect(game).toContain('handbookOpen: handbookOpen.peek(),');
  });

  it('菜单：「站长手册」按钮只在有这一项时画，手册开着时代替菜单，收起之后焦点回到这个按钮', () => {
    expect(components).toContain('{!d.handbookShown ? null : (');
    expect(components).toContain('data-part="menu-handbook"');
    expect(components).toContain('onClick={actions.openHandbook}');
    expect(components).toContain('{STR.handbook.title}');
    expect(components).toContain('if (handbook && d.handbook !== null) return <HandbookPanel view={d.handbook} />;');
    expect(components).toContain('if (!handbook && handbookWasOpen.current) handbookButton.current?.focus();');
    // 挑战里的菜单没有这一项：挑战分支先返回
    const menu = components.slice(components.indexOf('export function Menu('), components.indexOf('// ---- 同一个浏览器里另有页面在运行 ----'));
    expect(menu.indexOf('if (challenge !== null) {')).toBeLessThan(menu.indexOf('<HandbookPanel'));
  });

  it('手册的面板：「关闭」调 actions.closeHandbook，打开时焦点在清单上，清单能拿到键盘焦点并有名字，Esc 照常传上去', () => {
    expect(panel).toContain('<PanelClose part="handbook-close" label={TEXT.close} onClose={actions.closeHandbook} inline />');
    expect(panel).toContain('useLayoutEffect(() => body.current?.focus(), []);');
    expect(panel).toContain('tabIndex={0}');
    expect(panel).toContain('aria-label={view.title}');
    expect(panel).toContain("if (event.key !== 'Escape') event.stopPropagation();");
    expect(panel).toContain("role: 'region', 'aria-labelledby': 'handbook-title'");
  });

  it('面板里每一项一行，达成的才盖章，章是图形，读屏看不到，达成与否写在行的属性上', () => {
    expect(panel).toContain("row.done ? 'handbook-row done' : 'handbook-row'");
    expect(panel).toContain('{row.done ? <Stamp /> : null}');
    expect(panel).toContain('aria-hidden="true"');
    expect(panel).toContain("data-done={row.done ? 'true' : 'false'}");
    expect(panel).toContain('{view.rows.map((row) => (');
  });

  it('面板里没有写死的中文：文字都在词表里', () => {
    expect(/[㐀-鿿＀-￯　-〿]/.test(panel)).toBe(false);
    expect(/[㐀-鿿＀-￯　-〿]/.test(codeOf(read('handbook.ts')))).toBe(false);
  });

  it('样式：有手册的几处样式，颜色都用现有的变量，面板和设置页一样不自己滚动，清单滚动', () => {
    for (const selector of ['.handbook-panel', '.handbook-body', '.handbook-row', '.handbook-row.done .handbook-status', '.handbook-status', '.handbook-stamp', '.handbook-reward-list li.unlocked']) {
      expect(css, selector).toContain(`${selector} {`);
    }
    const handbook = css.slice(css.indexOf('.handbook-corner {'));
    expect(handbook).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(handbook).not.toMatch(/rgba?\(/);
    expect(css.slice(css.indexOf('.handbook-panel {'), css.indexOf('.handbook-body {'))).toContain('overflow: visible;');
    expect(css.slice(css.indexOf('.handbook-body {'), css.indexOf('.handbook-body:focus-visible'))).toContain('overflow-y: auto;');
  });

  it('菜单里的这一项和别的菜单项同一个样式', () => {
    const at = components.indexOf('data-part="menu-handbook"');
    expect(components.slice(at - 120, at)).toContain('class="menu-item city-menu-item"');
  });
});
