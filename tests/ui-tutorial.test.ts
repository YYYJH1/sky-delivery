import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STR, fmt } from '../src/content/strings.ts';
import { DAY_STEPS, addOrder, createState, openEarlyDays, pushTip } from '../src/core/index.ts';
import { TUTORIAL_BASICS, completeTutorialTopic, createTutorialView, parseTutorialProgress, reorderTipOn, seedTutorialProgress } from '../src/ui/tutorial.ts';
import { campaignOf } from './campaign-helpers.ts';

const progress = { enabled: true, completed: [] } as const;

describe('新手指南和自动提示', () => {
  it('新局可查地图和存档，未开放的业务和存档说明都不打断首单', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    const guide = createTutorialView(state, progress);
    expect(guide.topics.filter(t => ['maps', 'saves'].includes(t.id))).toEqual([
      { id: 'maps', status: 'ready' }, { id: 'saves', status: 'ready' },
    ]);
    expect(guide.topics.some(t => t.id === 'business')).toBe(false);
    expect(guide.coach).toBeNull();
    const text = createTutorialView(state, progress, 'business', ['business']).coach!.text;
    expect(text).toContain('自动试送');
    expect(text).toContain('换一家');
  });

  it('按实际开局状态显示提示，送完手动单后不再出现旧的首单提示', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    expect(createTutorialView(state, progress).coach).toBeNull();
    expect(createTutorialView(state, progress).topics[0]).toEqual({ id: 'firstOrder', status: 'locked' });
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    pushTip(state, 'firstOrder');
    expect(createTutorialView(state, progress).coach?.id).toBe('firstOrder');
    const afterManual = completeTutorialTopic(progress, 'firstOrder');
    expect(createTutorialView(state, afterManual).coach).toBeNull();

    const opening = campaignOf(state).opening;
    opening.orders.push(order.id);
    opening.done = true;
    pushTip(state, 'autoDispatchOn');
    expect(createTutorialView(state, progress).coach?.id).toBe('autoDispatchOn');
    expect(createTutorialView(state, seedTutorialProgress(state, afterManual, [], true)).coach?.id).toBe('autoDispatchOn');
    const afterAutomatic = completeTutorialTopic(afterManual, 'autoDispatchOn');
    expect(createTutorialView(state, afterAutomatic).coach).toBeNull();
    const next = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 0 });
    next.tAssign = state.step;
    expect(createTutorialView(state, afterAutomatic).coach?.id).toBe('clock');
  });

  it('原城新开的局：买无人机的开放条件是资金够买一架。便签写哪座站有空停机位，买满以后换成通用的一句', () => {
    expect(createTutorialView(createState({ mode: 'campaign', seed: 42 }), progress).buyOnceAffordable).toBe(false);
    const state = createState({ mode: 'campaign', seed: 42 });
    openEarlyDays(state);
    expect(createTutorialView(state, progress).buyOnceAffordable).toBe(true);
    pushTip(state, 'canAddBay');
    expect(createTutorialView(state, progress).coach).toMatchObject({ id: 'canAddBay', text: fmt(STR.tutorial.freeBay, { station: '一' }) });
    state.stations[0]!.bays -= 1;
    expect(createTutorialView(state, progress).coach).toMatchObject({ id: 'canAddBay', text: STR.tips.canAddBay });
    // 指南里那一格的开放条件跟着换
    expect(readFileSync(new URL('../src/ui/tutorial-panel.tsx', import.meta.url), 'utf8'))
      .toContain("active?.id === 'canAddBay' && view.buyOnceAffordable ? TEXT.onceAffordable : selected?.when");
  });

  it('点订单插队的提示等到三张订单在排才出现，出现以后排着两张也留着，只剩一张就收起', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    campaignOf(state).opening.done = true;
    const done = { enabled: true, completed: ['clock'] } as const;
    const wait = () => addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    const shows = (shown: boolean) => createTutorialView(state, done, null, [], reorderTipOn(state, shown)).coach?.id === 'firstRedOrder';
    wait();
    wait();
    pushTip(state, 'firstRedOrder');
    // 两张：玩家还没点，前一张往往已经派走
    expect(shows(false)).toBe(false);
    wait();
    expect(shows(false)).toBe(true);
    expect(createTutorialView(state, done).coach?.id).toBe('firstRedOrder');
    state.pending.pop();
    expect(shows(true)).toBe(true);
    // 只剩一张：点了也没有先后可变
    state.pending.pop();
    expect(shows(true)).toBe(false);
    // 又排起来，还是等到三张
    wait();
    expect(shows(false)).toBe(false);
    wait();
    expect(shows(false)).toBe(true);
    expect(readFileSync(new URL('../src/ui/game.ts', import.meta.url), 'utf8')).toContain('reorderTip = reorderTipOn(game, reorderTip);');
  });

  it('后续功能只在使用所在面板时提示，业务通知始终可见', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    const available = ['procurement', 'business', 'activities'] as const;
    const quiet = createTutorialView(state, progress, null, available);
    expect(quiet.coach).toBeNull();
    expect(quiet.topics).toContainEqual({ id: 'procurement', status: 'ready' });
    expect(quiet.topics.some(({ id }) => id === 'dispatchPlan')).toBe(false);
    expect(createTutorialView(state, progress, 'business', available).coach?.id).toBe('business');
    pushTip(state, 'boardReady');
    expect(createTutorialView(state, progress, 'procurement', available).coach?.id).toBe('procurement');
    campaignOf(state).tips.push({ id: 'businessTrialPassed', step: 130, station: null, read: false, business: { line: 0 } });
    const openProcurement = createTutorialView(state, progress, 'procurement', available);
    expect(openProcurement.coach?.id).toBe('procurement');
    expect(openProcurement.notice).toBeNull();
    for (const view of [createTutorialView(state, progress, 'business', [...available, 'business']),
      createTutorialView(state, { enabled: false, completed: [] }, 'procurement', available)]) {
      expect(view.notice).toMatchObject({ id: 'businessTrialPassed', step: 130 });
      expect(view.coach).toBeNull();
    }
  });

  it('读档不重播过期的试单、已签合同和已用档位，仍能看到待签约和当天的自动签约结果', () => {
    const state = createState({ mode: 'campaign', seed: 42, city: 'harbor' });
    state.step = 15 * DAY_STEPS;
    const { tips, business } = campaignOf(state);
    const line = business.lines[0]!;
    line.phase = 'active';
    line.tier = 2;
    line.maxTier = 3;
    const tip = { step: 5 * DAY_STEPS, station: null, read: false, business: { line: 0 } };
    tips.push({ ...tip, id: 'businessOpened' }, { ...tip, id: 'businessTrialPassed' },
      { ...tip, id: 'businessTierUnlocked', business: { line: 0, tier: 2 } },
      { ...tip, id: 'businessTierUnlocked', business: { line: 0, tier: 3 } });
    const notice = () => createTutorialView(state, progress).notice;
    expect(notice()).toMatchObject({ id: 'businessTierUnlocked', queued: 0 });
    line.tier = 3;
    expect(notice()).toBeNull();
    line.phase = 'ready';
    expect(notice()).toMatchObject({ id: 'businessTrialPassed', queued: 0 });
    line.phase = 'active';
    tips.push({ ...tip, id: 'businessTrialPassed', step: state.step, business: { line: 1, trialSign: 'signed' } });
    expect(notice()).toMatchObject({ id: 'businessTrialPassed', step: state.step });
    expect(tips.every(t => !t.read)).toBe(true);
  });

  it('夜宵跨日送完仍能看到这批试单的结果，旧一批的提醒不再出现', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    state.step = 8 * DAY_STEPS + 12;
    const { tips, business } = campaignOf(state);
    const line = business.lines[2]!;
    line.phase = 'trial';
    line.trialResult = { day: 7, total: 6, onTime: 2 };
    const tip = { id: 'businessTrialFailed', station: null, read: false, business: { line: 2, onTime: 2 } } as const;
    tips.push({ ...tip, step: 6 * DAY_STEPS }, { ...tip, step: state.step });
    expect(createTutorialView(state, progress).notice).toMatchObject({
      id: 'businessTrialFailed', step: state.step, queued: 0,
    });
  });

  it('跨城只共享基础内容，水乡的新旧进度各自保留', () => {
    const state = createState({ mode: 'campaign', city: 'waterTown', seed: 42 });
    const shared = [...TUTORIAL_BASICS, 'gateBusy'] as const;
    const seeded = seedTutorialProgress(state, null, shared, false);
    expect(seeded.completed).toEqual(TUTORIAL_BASICS);
    expect(createTutorialView(state, seeded).coach?.id).toBe('waterTown');
    const finished = completeTutorialTopic(seeded, 'waterTown');
    expect(createTutorialView(state, finished).coach).toBeNull();

    pushTip(state, 'boardReady');
    pushTip(state, 'canAddBay');
    state.step = 6 * DAY_STEPS;
    campaignOf(state).opening.done = true;
    const before = JSON.stringify(state);
    const legacy = seedTutorialProgress(state, null, shared, true);
    expect(createTutorialView(state, legacy).coach).toBeNull();
    expect(legacy.completed).toEqual(expect.arrayContaining(['waterTown', 'boardReady', 'canAddBay']));
    expect(JSON.stringify(state)).toBe(before);
  });

  it('忽略不认识的局部记录，保留提示关闭选择与已读主题', () => {
    expect(parseTutorialProgress('unread')).toBeNull();
    expect(parseTutorialProgress({ enabled: 'false', completed: [] })).toBeNull();
    const saved = parseTutorialProgress({ enabled: false, completed: ['clock', 'old', 'clock', 5] });
    expect(saved).toEqual({ enabled: false, completed: ['clock'] });
    const state = createState({ mode: 'campaign', seed: 42 });
    pushTip(state, 'boardReady');
    const view = createTutorialView(state, saved!);
    expect(view.enabled).toBe(false);
    expect(view.coach).toBeNull();
    expect(view.topics).toContainEqual({ id: 'boardReady', status: 'ready' });
  });
});

describe('操作说明的打开和关闭（game.ts 的接线）', () => {
  const game = readFileSync(new URL('../src/ui/game.ts', import.meta.url), 'utf8');
  const body = (from: string, to: string): string => game.slice(game.indexOf(from), game.indexOf(to));

  it('便签的「查看说明」连着菜单打开，关掉说明就连菜单一起关。菜单里打开的只关说明', () => {
    expect(body('actions.openGuide = ', 'actions.closeGuide = ')).toMatch(/if \(!menuOpen\.peek\(\)\) \{\s*actions\.openMenu\(\);\s*guideOpenedMenu = true;\s*\}/);
    expect(body('actions.closeGuide = ', 'async function prepareSaveChange'))
      .toMatch(/if \(guideOpenedMenu\) closeMenu\(\);\s*else guideOpen\.value = false;/);
    // 关菜单放开菜单的暂停，游戏回到打开之前的运行或暂停；记号同时忘掉，之后从菜单里打开的说明只关自己
    const close = body('function closeMenu(', 'actions.closeMenu = ');
    expect(close).toContain('guideOpenedMenu = false;');
    expect(close).toContain("release('menu', stayPaused);");
    // Esc 和右键走同一个动作
    expect(game).toContain('else if (guideOpen.peek()) actions.closeGuide();');
  });
});
