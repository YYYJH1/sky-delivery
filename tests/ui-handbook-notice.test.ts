// 成就的达成提示：玩家在经营中新达成目标时，用系统提示说一次，写目标的名称，换来装饰时再写装饰。
// 读档时已经达成的、离线收益、推演和对照用的副本里达成的都不提示，只有主状态在经营中推进时新达成的才提示。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createPlay } from '../src/app/play.ts';
import { STR } from '../src/content/strings.zh.ts';
import { DAY_STEPS, HANDBOOK_GOAL_IDS, HANDBOOK_V1, settleAway, step } from '../src/core/index.ts';
import type { HandbookGoalId, SimState } from '../src/core/index.ts';
import { parseSave } from '../src/save/index.ts';
import { createHandbookNotices, goalText, handbookNoticeText } from '../src/ui/handbook.ts';
import { handbookFreshSince, handbookSeenOf } from '../src/ui/notices.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, quietState } from './campaign-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const V = HANDBOOK_V1;

/** 手册里已经达成前 n 项目标（按手册里的次序）的状态，别的什么也没有。 */
function reached(n: number, from = 0): SimState {
  const state = quietState();
  const campaign = campaignOf(state);
  campaign.handbook = { done: {}, best: {} };
  HANDBOOK_GOAL_IDS.slice(from, n).forEach((id, i) => { campaign.handbook!.done[id] = i; });
  return state;
}

/** 在已有的手册上再达成几项目标。 */
function reach(state: SimState, ...ids: HandbookGoalId[]): void {
  const done = campaignOf(state).handbook!.done;
  for (const id of ids) done[id] = 40;
}

/** 记下每次提示的文字。 */
function recorder(): { shown: string[]; show: (text: string) => void } {
  const shown: string[] = [];
  return { shown, show: (text) => { shown.push(text); } };
}

describe('提示的文字', () => {
  it('达成一项目标：写目标的名称，名称与手册里这一项的写法相同', () => {
    expect(handbookNoticeText({ goals: ['onTimeDay'], decorations: [] })).toBe(`已达成成就「单日准时送达不少于 ${V.onTimeDay.orders} 单」。`);
    for (const id of HANDBOOK_GOAL_IDS) {
      expect(handbookNoticeText({ goals: [id], decorations: [] }), id).toBe(`已达成成就「${goalText(id)}」。`);
    }
  });

  it('同时达成两三项：各写名称，用顿号隔开，写成一句', () => {
    expect(handbookNoticeText({ goals: ['onTimeDay', 'groupMeal'], decorations: [] }))
      .toBe(`已达成成就「单日准时送达不少于 ${V.onTimeDay.orders} 单」、「一次团餐全部准时送达」。`);
    const three = handbookNoticeText({ goals: ['cleanPeak', 'onTimeDay', 'groupMeal'], decorations: [] });
    expect(three?.match(/「/g)).toHaveLength(3);
    expect(three?.endsWith('。')).toBe(true);
  });

  it('一次达成四项以上：只写项数', () => {
    expect(handbookNoticeText({ goals: HANDBOOK_GOAL_IDS.slice(0, 4), decorations: [] })).toBe('已达成 4 项成就。');
    expect(handbookNoticeText({ goals: HANDBOOK_GOAL_IDS, decorations: [] })).toBe('已达成 12 项成就。');
  });

  it('达成的项数让一种装饰解锁时，再写一句装饰的名称', () => {
    expect(handbookNoticeText({ goals: ['groupMeal'], decorations: ['windsock'] }))
      .toBe('已达成成就「一次团餐全部准时送达」。屋顶装饰「风向袋」已解锁。');
    expect(handbookNoticeText({ goals: HANDBOOK_GOAL_IDS.slice(0, 5), decorations: ['dovecote', 'clothesline'] }))
      .toBe('已达成 5 项成就。屋顶装饰「鸽笼」、「晾衣绳」已解锁。');
  });

  it('没有新达成的目标就没有提示，装饰名单也不单独提示', () => {
    expect(handbookNoticeText({ goals: [], decorations: [] })).toBeNull();
    expect(handbookNoticeText({ goals: [], decorations: ['windsock'] })).toBeNull();
  });

  it('文字取自词表：名称用词表里的目标写法和装饰名，没有分号和破折号，每句句号收尾', () => {
    const text = handbookNoticeText({ goals: ['noonOnTime', 'steadyDays'], decorations: ['windsock'] }) as string;
    expect(text).toContain(goalText('noonOnTime'));
    expect(text).toContain(goalText('steadyDays'));
    expect(text).toContain(STR.cityLife.decorations.windsock);
    expect(text).not.toMatch(/[；—]/);
    expect(text.split('。').filter((part) => part !== '')).toHaveLength(2);
    expect(text.endsWith('。')).toBe(true);
  });
});

describe('已经见过的和新达成的', () => {
  it('已经达成的目标按手册里的次序，没有手册的状态是空的', () => {
    const state = reached(0);
    reach(state, 'groupMeal', 'cleanPeak');
    expect(handbookSeenOf(state)).toEqual(['cleanPeak', 'groupMeal']);
    expect(handbookSeenOf(quietState())).toEqual([]);
    expect(handbookSeenOf(quietState({ city: 'waterTown' }))).toEqual([]);
  });

  it('比见过的多出来的目标是新达成的，没有变化时什么也没有', () => {
    const state = reached(3);
    const seen = handbookSeenOf(state);
    expect(handbookFreshSince(seen, state)).toEqual({ goals: [], decorations: [] });
    reach(state, 'steadyDays', 'droneDay');
    expect(handbookFreshSince(seen, state)).toEqual({ goals: ['droneDay', 'steadyDays'], decorations: ['windsock'] });
  });

  it('每满四项换一种装饰：只有这一次跨过的那几档才算新解锁的', () => {
    const cases: [number, number, string[]][] = [
      [0, 3, []], [3, 4, ['windsock']], [4, 7, []], [7, 8, ['dovecote']], [3, 8, ['windsock', 'dovecote']], [7, 12, ['dovecote', 'clothesline']],
      [0, 12, ['windsock', 'dovecote', 'clothesline']], [11, 12, ['clothesline']],
    ];
    for (const [before, after, decorations] of cases) {
      const state = reached(before);
      const seen = handbookSeenOf(state);
      HANDBOOK_GOAL_IDS.slice(before, after).forEach((id) => reach(state, id));
      expect(handbookFreshSince(seen, state).decorations, `${before} 到 ${after}`).toEqual(decorations);
    }
  });
});

describe('提示只说一次，只看主状态', () => {
  it('创建时手册里已有的目标当作见过：读档不提示，之后新达成的才提示，每一项只提示一次', () => {
    const state = reached(3);
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    notices.check();
    notices.check();
    expect(shown).toEqual([]);
    reach(state, 'droneDay');
    notices.check();
    notices.check();
    expect(shown).toEqual([`已达成成就「${goalText('droneDay')}」。屋顶装饰「风向袋」已解锁。`]);
    reach(state, 'noonOnTime');
    notices.check();
    expect(shown).toHaveLength(2);
    expect(shown[1]).toBe(`已达成成就「${goalText('noonOnTime')}」。`);
  });

  it('一次推进里同时达成几项，提示一次，装饰跨过两档时两种都写', () => {
    const state = reached(7);
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    reach(state, ...HANDBOOK_GOAL_IDS.slice(7));
    notices.check();
    expect(shown).toEqual(['已达成 5 项成就。屋顶装饰「鸽笼」、「晾衣绳」已解锁。']);
    notices.check();
    expect(shown).toHaveLength(1);
  });

  it('水乡没有手册，一直没有提示', () => {
    const { state } = playGame('balanced', 17, { city: 'waterTown', days: 3, newCareer: true });
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    for (let i = 0; i < DAY_STEPS * 3; i++) {
      step(state);
      notices.check();
    }
    expect(campaignOf(state).handbook).toBeUndefined();
    expect(shown).toEqual([]);
  });

  it('离线收益只加资金，不会让目标达成，也不会引出提示', () => {
    const state = reached(3);
    campaignOf(state).income = [200, 300];
    state.step = 2 * DAY_STEPS;
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    const before = JSON.stringify(campaignOf(state).handbook);
    expect(settleAway(state, 600)).not.toBeNull();
    notices.check();
    expect(JSON.stringify(campaignOf(state).handbook)).toBe(before);
    expect(shown).toEqual([]);
  });

  it('推演和对照用的副本是另一份状态：副本里达成的目标不提示，主状态之后达成时才提示', () => {
    const state = reached(3);
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    const copy = structuredClone(state);
    reach(copy, 'droneDay', 'steadyDays');
    notices.check();
    expect(shown).toEqual([]);
    expect(handbookSeenOf(state)).toHaveLength(3);
    reach(state, 'droneDay');
    notices.check();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain(goalText('droneDay'));
    expect(shown[0]).not.toContain(goalText('steadyDays'));
  });
});

describe('一局真实的推进', () => {
  /** 版本 8 的存档样本读进来：手册还是空的，经营档开通了日结二选一。样本在第 9 天的第 1081 步。 */
  function loaded(): SimState {
    const text = gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v8-campaign.json.gz'))).toString('utf8');
    const result = parseSave(text);
    if (!result.ok) throw new Error(result.reason.message);
    return result.state;
  }

  it('读档之后的第一次日结同时达成两项：读档时没有提示，日结之后提示一次，之后推进到下一项再提示', () => {
    const state = loaded();
    expect(campaignOf(state).handbook).toBeUndefined();
    const play = createPlay(state);
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    notices.check();
    expect(shown).toEqual([]);
    // 推进到日结之后：经过 play，和界面推进主状态的路径相同，每一步之后检查一次
    const settle = Math.ceil(state.step / DAY_STEPS) * DAY_STEPS + 1;
    while (state.step <= settle) {
      play.step();
      notices.check();
    }
    expect(shown).toEqual([`已达成成就「单日准时送达不少于 ${V.onTimeDay.orders} 单」、「一次团餐全部准时送达」。`]);
    expect(handbookSeenOf(state)).toEqual(['onTimeDay', 'groupMeal']);
    // 接着推进，下一项达成时再提示一次，前面两项不再提。下一项是哪一项由这一局的进程决定。样本在第 9 天，之后每 3 天有一次事件，各场高峰的准时率随之改变
    while (shown.length < 2 && state.step < settle + 30 * DAY_STEPS) {
      play.step();
      notices.check();
    }
    expect(shown).toHaveLength(2);
    const third = handbookSeenOf(state)[2] as HandbookGoalId;
    expect(shown[1]).toBe(`已达成成就「${goalText(third)}」。`);
    expect(handbookSeenOf(state)).toHaveLength(3);
  });

  it('对照用的副本照常运行，提示只来自主状态：每次提示的项数合起来等于主状态手册里多出来的项数', () => {
    const state = loaded();
    const play = createPlay(state, { baseline: true, twins: true });
    const { shown, show } = recorder();
    const notices = createHandbookNotices(state, show);
    let named = 0;
    const settle = Math.ceil(state.step / DAY_STEPS) * DAY_STEPS + 1;
    while (state.step <= settle + DAY_STEPS) {
      play.step();
      notices.check();
    }
    for (const text of shown) named += text.match(/「/g)?.length ?? 0;
    expect(named).toBe(handbookSeenOf(state).length);
    expect(shown.length).toBeGreaterThan(0);
  });
});

describe('接进游戏循环', () => {
  const game = readFileSync(join(HERE, '..', 'src', 'ui', 'game.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('只有经营档的主状态推进之后才检查，挑战不检查，提示走游戏现有的系统提示', () => {
    const advance = game.slice(game.indexOf('function advanceSteps('), game.indexOf('const session = createSession('));
    expect(advance).toMatch(/if \(challenge === null\) \{\s*checkNotices\(\);\s*handbookNotices\.check\(\);\s*\}/);
    expect(game).toContain('const handbookNotices = createHandbookNotices(game, showToast);');
    // 创建在读档之后、循环开始之前：用的是读进来的主状态 game
    expect(game.indexOf('const handbookNotices')).toBeGreaterThan(game.indexOf('let seen = seenOf(game);'));
  });
});
