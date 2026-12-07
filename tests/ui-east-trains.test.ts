// 东站两班车接进界面：第六关的开放条件，开班前的选择（界面状态和交给核心的计划），补机只能补东站和南岸，
// 值班纸条和结算纸条上写出所选的做法，另列的大学城晚高峰一行，重试提示，地图册里的预览，成绩记录，开班前的地图视角和文字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, EAST_TRAINS_CHALLENGE, EAST_TRAINS_DEFAULT_PLAN, EAST_TRAINS_STATIONS, challengeDeliveryHotspots, challengeStationRoofs, createChallenge,
  createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge,
} from '../src/app/index.ts';
import type { EastTrainsChallenge } from '../src/app/index.ts';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET } from '../src/core/index.ts';
import { DEFAULT_NAMESPACE, MemoryStore } from '../src/save/index.ts';
import {
  EAST_TRAINS_BUY_STATIONS, EAST_TRAINS_FOCUS, eastTrainsBuyLines, eastTrainsBuyable, eastTrainsChoices, eastTrainsPlanLines, eastTrainsTagStation, listedLine,
} from '../src/ui/challenge-east-trains.ts';
import type { EastTrainsPlan } from '../src/ui/challenge-east-trains.ts';
import {
  challengeIds, challengeMapCards, challengeUnlocked, challengeUrl, firstShiftMapCard, plazaGroundMapCard, readChallengeRecords, saveChallengeRecord, shiftUnlocked,
  stageEntries, stretchEachText, stretchLineShared, twinFerriesMapCard, valleyNightMapCard,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords } from '../src/ui/challenge-mode.ts';
import { careerUrl } from '../src/ui/cities.ts';
import { showsTitle } from '../src/ui/title.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';

const { east, south, campus } = EAST_TRAINS_STATIONS;
const RECORD_KEY = `${DEFAULT_NAMESPACE}challenge.east-trains.v${EAST_TRAINS_CHALLENGE.version}`;
const GAP = '　';
const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
/** 去掉注释之后的源码，用来核对部件和 game.ts 里的接法。 */
const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

type Extra = 'none' | 'east' | 'south';

/** 创建一场，选好做法、按需补一架，不开班。 */
function prepare(plan: Partial<EastTrainsPlan>, extra: Extra = 'none'): EastTrainsChallenge {
  const challenge = createEastTrainsChallenge();
  expect(challenge.eastTrains.setPlan(plan)).toBe(true);
  if (extra !== 'none') {
    const station = extra === 'east' ? east : south;
    expect(challenge.command({ type: 'buyBay', station })).toMatchObject({ ok: true });
    expect(challenge.command({ type: 'buyDrone', station })).toMatchObject({ ok: true });
  }
  return challenge;
}

function play(plan: Partial<EastTrainsPlan>, extra: Extra = 'none'): EastTrainsChallenge {
  const challenge = prepare(plan, extra);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

const done: ChallengeRecord = { stretch: false, rates: [80, 80], onTime: 10 };
/** 前 n 关都有成绩。 */
const clearedUpTo = (n: number): ChallengeRecords => Object.fromEntries(challengeIds.slice(0, n).map((id) => [id, done]));

describe('第六关的开放条件', () => {
  it('排在 CHALLENGES 末尾，前五关原来的顺序不变', () => {
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(CHALLENGES.at(-1)).toBe(EAST_TRAINS_CHALLENGE);
    expect(challengeIds).toEqual(CHALLENGES.map(({ id }) => id));
    expect(challengeIds.at(-1)).toBe('east-trains');
  });

  it('前面五关都有成绩，也就是通关广场接驳之后才开放，缺一关或只有老街首班的成绩都不开放', () => {
    expect(challengeUnlocked({}, 'east-trains')).toBe(false);
    expect(challengeUnlocked(clearedUpTo(4), 'plaza-relay')).toBe(true);
    expect(challengeUnlocked(clearedUpTo(4), 'east-trains')).toBe(false);
    expect(challengeUnlocked(clearedUpTo(5), 'east-trains')).toBe(true);
    expect(challengeUnlocked({ 'plaza-relay': done }, 'east-trains')).toBe(false);
    expect(challengeUnlocked({ ...clearedUpTo(4), 'first-shift': done }, 'east-trains')).toBe(false);
    // 东站两班车自己的成绩不影响前面的关
    expect(challengeUnlocked({ 'east-trains': done }, 'double-peak')).toBe(true);
    expect(challengeUnlocked({ 'east-trains': done }, 'water-market')).toBe(false);
  });

  it('地图册里的卡排在最后：原城没完成时写原来的话，前一关没通关写「上一关通过后开放」，通关之后可以进', () => {
    const last = (records: ChallengeRecords, firstShiftOpen: boolean, available: boolean) => stageEntries(records, firstShiftOpen, available).sequence.at(-1)!;
    expect(last({}, false, true)).toMatchObject({ unlocked: false, lockedText: STR.challenge.locked, part: 'menu-challenge-east-trains' });
    expect(last({}, false, true).card.id).toBe('east-trains');
    expect(last(clearedUpTo(4), false, true).unlocked).toBe(false);
    expect(last(clearedUpTo(5), false, true)).toMatchObject({ unlocked: true, record: undefined });
    expect(last(clearedUpTo(5), false, false)).toMatchObject({ unlocked: false, lockedText: STR.mapPicker.locked });
    // 老街首班开放与否不影响它，老街首班的成绩也不算在顺序里
    expect(last(clearedUpTo(5), true, true).unlocked).toBe(true);
    expect(shiftUnlocked(clearedUpTo(4), true, 'east-trains')).toBe(false);
    expect(shiftUnlocked(clearedUpTo(5), false, 'east-trains')).toBe(true);
    expect(stageEntries(clearedUpTo(5), true, true).firstShift.card.id).toBe('first-shift');
  });

  it('网址带 challenge=east-trains 和经营档，不显示标题画面，返回经营时回到出发时的经营档', () => {
    const base = 'https://example.test/game/index.html?v=123';
    for (const slot of [1, 2] as const) {
      const entered = challengeUrl(base, 'east-trains', 'original', slot);
      expect(entered.searchParams.get('challenge')).toBe('east-trains');
      expect(entered.searchParams.get('career')).toBe(String(slot));
      expect(showsTitle(entered.search)).toBe(false);
      expect(challengeUrl(entered.href, null).href).toBe(careerUrl(base, 'original', slot).href);
    }
  });

  it('createChallenge 按编号创建，会话带开班前的选择，别的关卡没有', () => {
    const session = createChallenge('east-trains');
    expect(session.definition).toBe(EAST_TRAINS_CHALLENGE);
    expect(session.eastTrains?.plan()).toEqual(EAST_TRAINS_DEFAULT_PLAN);
    expect(session.eastTrains?.setPlan({ staging: true })).toBe(true);
    expect(session.view().eastTrains?.plan.staging).toBe(true);
    for (const id of challengeIds.slice(0, 5)) {
      const other = createChallenge(id);
      expect(other.eastTrains, id).toBeNull();
      expect(other.view().eastTrains, id).toBeNull();
      expect(other.view().listed, id).toBeNull();
    }
  });
});

describe('开班纸条上的选择', () => {
  it('什么都没选时：东站留机没按下，借 0 架按下，接哪一班那一组不出现', () => {
    const choices = eastTrainsChoices(EAST_TRAINS_DEFAULT_PLAN);
    expect(choices.staging).toEqual({ key: 'staging', text: '东站留机', pressed: false, change: { staging: true } });
    expect(choices.loan.map(({ text, pressed, change }) => [text, pressed, change])).toEqual([
      ['借 0 架', true, { loanCount: 0 }], ['借 1 架', false, { loanCount: 1 }], ['借 2 架', false, { loanCount: 2 }],
    ]);
    expect(choices.trains).toBeNull();
  });

  it('借了以后才选接哪一班：只接第一班、只接第二班、两班都接，按下的是计划里的那个', () => {
    for (const loanTrains of ['first', 'second', 'both'] as const) {
      const choices = eastTrainsChoices({ staging: true, loanCount: 1, loanTrains });
      expect(choices.staging.pressed).toBe(true);
      expect(choices.staging.change).toEqual({ staging: false });
      expect(choices.trains?.map(({ text }) => text)).toEqual(['只接第一班', '只接第二班', '两班都接']);
      expect(choices.trains?.map(({ pressed }) => pressed)).toEqual([loanTrains === 'first', loanTrains === 'second', loanTrains === 'both']);
      expect(choices.trains?.map(({ change }) => change)).toEqual([{ loanTrains: 'first' }, { loanTrains: 'second' }, { loanTrains: 'both' }]);
    }
  });

  it('点按钮交给核心的改动被核心接受，核心里的计划就是界面上按下的状态', () => {
    const challenge = createEastTrainsChallenge();
    const shown = () => eastTrainsChoices(challenge.eastTrains.plan());
    const press = (pick: (choices: ReturnType<typeof eastTrainsChoices>) => { change: Partial<EastTrainsPlan> } | undefined) => {
      const choice = pick(shown());
      expect(choice).toBeDefined();
      expect(challenge.eastTrains.setPlan(choice!.change)).toBe(true);
      // 面板读的是会话视图里的计划，它和核心里的计划是同一个
      expect(challenge.view().eastTrains?.plan).toEqual(challenge.eastTrains.plan());
    };
    press((choices) => choices.staging);
    expect(challenge.eastTrains.plan()).toEqual({ staging: true, loanCount: 0, loanTrains: 'both' });
    expect(shown().staging.pressed).toBe(true);
    press((choices) => choices.loan[2]);
    expect(challenge.eastTrains.plan()).toEqual({ staging: true, loanCount: 2, loanTrains: 'both' });
    expect(shown().loan.map(({ pressed }) => pressed)).toEqual([false, false, true]);
    expect(shown().trains?.map(({ pressed }) => pressed)).toEqual([false, false, true]);
    press((choices) => choices.trains?.[1]);
    expect(challenge.eastTrains.plan().loanTrains).toBe('second');
    expect(shown().trains?.map(({ pressed }) => pressed)).toEqual([false, true, false]);
    // 改回借 0 架，接哪一班那一组收起，再借时还是原来选的那一班
    press((choices) => choices.loan[0]);
    expect(shown().trains).toBeNull();
    expect(challenge.eastTrains.plan()).toEqual({ staging: true, loanCount: 0, loanTrains: 'second' });
    press((choices) => choices.loan[1]);
    expect(shown().trains?.map(({ pressed }) => pressed)).toEqual([false, true, false]);
    // 再点一下东站留机就关掉
    press((choices) => choices.staging);
    expect(challenge.eastTrains.plan().staging).toBe(false);
  });

  it('开班时按选择安排：留机的两架本地机和借出的南岸机进专班，开班之后选择不再被接受', () => {
    const challenge = prepare({ staging: true, loanCount: 1, loanTrains: 'second' });
    expect(challenge.view().eastTrains).toEqual({ plan: { staging: true, loanCount: 1, loanTrains: 'second' }, lent: [] });
    challenge.start();
    expect(challenge.view().eastTrains?.plan).toEqual({ staging: true, loanCount: 1, loanTrains: 'second' });
    expect(challenge.view().eastTrains?.lent).toHaveLength(1);
    expect(challenge.state.campaign?.districtActivity?.crew?.drones).toHaveLength(3);
    expect(challenge.eastTrains.setPlan({ staging: false })).toBe(false);
    expect(challenge.eastTrains.setPlan({ loanCount: 0 })).toBe(false);
    expect(challenge.eastTrains.plan()).toEqual({ staging: true, loanCount: 1, loanTrains: 'second' });
  });

  it('没有收到不合法的选择：整体不生效，界面状态不变', () => {
    const challenge = createEastTrainsChallenge();
    expect(challenge.eastTrains.setPlan({ loanCount: 3 as never })).toBe(false);
    expect(eastTrainsChoices(challenge.eastTrains.plan())).toEqual(eastTrainsChoices(EAST_TRAINS_DEFAULT_PLAN));
  });

  it('选择经 actions.setEastTrainsPlan 交给会话的 setPlan，只有这一关的开班纸条带这些按钮', () => {
    expect(code('game.ts')).toMatch(/actions\.setEastTrainsPlan = \(change\) => \{/);
    expect(code('game.ts')).toContain('controls.setPlan(change)');
    expect(code('components.tsx')).toContain("onEastPlan={challenge.id === 'east-trains' ? actions.setEastTrainsPlan : undefined}");
    const panel = code('challenge-panel.tsx');
    const slice = (from: string, until: string): string => panel.slice(panel.indexOf(from), panel.indexOf(until));
    const prep = slice('function ChallengePrep(', 'function ChallengeRunning(');
    expect(prep).toContain('<EastTrainsPlanChoices view={view} onChange={onEastPlan} />');
    // 每个按钮是一个可以按下的按钮：按下的状态来自计划，点击把改动交给 onChange
    const choices = slice('function EastTrainsPlanChoices(', 'function MealBatches(');
    expect(choices).toContain('aria-pressed={choice.pressed}');
    expect(choices).toContain('onClick={() => onChange(choice.change)}');
    expect(choices).toContain('if (view.eastTrains === null || onChange === undefined) return null;');
  });
});

describe('补机只能补东站和南岸', () => {
  it('价签和小卡只对东站和南岸开放，大学城站和退回的开局站点不开放', () => {
    expect(EAST_TRAINS_BUY_STATIONS).toEqual([east, south]);
    expect([0, east, south, campus].map(eastTrainsBuyable)).toEqual([false, true, true, false]);
    // 没选中站点时价签参照东站，选中南岸就对着南岸，选中大学城站时没有价签
    expect(eastTrainsTagStation(null, east)).toBe(east);
    expect(eastTrainsTagStation(south, east)).toBe(south);
    expect(eastTrainsTagStation(campus, east)).toBeNull();
    expect(eastTrainsTagStation(null, null)).toBeNull();
    const lines = [{ key: 'bay' }, { key: 'drone' }, { key: 'gate' }];
    expect(eastTrainsBuyLines(east, lines).map(({ key }) => key)).toEqual(['bay', 'drone']);
    expect(eastTrainsBuyLines(south, lines).map(({ key }) => key)).toEqual(['bay', 'drone']);
    expect(eastTrainsBuyLines(campus, lines)).toEqual([]);
  });

  it('界面数据里没有退回的站点，价签参照东站，会话只接受东站和南岸站的补机', () => {
    const challenge = createEastTrainsChallenge();
    const data = computeUiData(challenge.state, DEFAULT_VIEW)!;
    expect(data.stations.map(({ id }) => id)).toEqual([east, south, campus]);
    expect(data.fallbackStation).toBe(east);
    expect(data.tagsShown).toBe(true);
    for (const id of [0, east, south, campus]) {
      for (const type of ['buyBay', 'buyDrone'] as const) {
        expect(challenge.commandAllowed({ type, station: id }), `${type} ${id}`).toBe(eastTrainsBuyable(id));
      }
    }
    // 小卡里的购买项取自核心给出的价，东站和南岸能买停机位和无人机，补机用的就是它们
    for (const id of [east, south]) {
      const card = data.stations.find((station) => station.id === id)!;
      expect(eastTrainsBuyLines(id, card.buy).map(({ key }) => key).sort()).toEqual(['bay', 'drone']);
    }
    expect(eastTrainsBuyLines(campus, data.stations.find((station) => station.id === campus)!.buy)).toEqual([]);
    expect(challenge.command({ type: 'buyDrone', station: campus })).toMatchObject({ ok: false, reason: 'unknownCommand' });
  });

  it('补的钱记在开班纸条的准备预算里：东站补一架后还剩一些，南岸补一架正好用完', () => {
    const challenge = prepare({}, 'east');
    const { budget, remainingBudget, spent } = challenge.view();
    expect(remainingBudget).toBeGreaterThan(0);
    expect(spent).toBe(budget - remainingBudget);
    expect(challenge.state.stations.filter((station) => !station.removed)).toHaveLength(3);
    expect(prepare({}, 'south').view().remainingBudget).toBe(0);
  });

  it('部件用这几个函数决定价签和小卡里列什么，没有别的路径绕过', () => {
    const components = code('components.tsx');
    expect(components).toContain("challengePanel.value?.id === 'east-trains' ? eastTrainsTagStation(sel, d.fallbackStation) : sel ?? d.fallbackStation");
    expect(components).toContain("challenge?.id === 'east-trains' ? eastTrainsBuyLines(card.id, card.buy)");
    // 这一关没有改装单和调度员的价签
    expect(components).toContain("challenge?.id !== 'first-shift' && challenge?.id !== 'east-trains'");
    expect(components).toContain("challenge.id === 'first-shift' || challenge.id === 'east-trains' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night')) return null;");
    // 没选中站点时点价签买的是东站
    expect(code('game.ts')).toContain("const single = stage?.id === FIRST_SHIFT_ID || stage?.id === 'east-trains';");
  });
});

describe('值班纸条和结算纸条上写出所选的做法', () => {
  it('所选的做法一项一行：东站留机，向南岸借了几架、接哪一班，没选的项不写', () => {
    expect(eastTrainsPlanLines(EAST_TRAINS_DEFAULT_PLAN)).toEqual([]);
    expect(eastTrainsPlanLines({ staging: true, loanCount: 0, loanTrains: 'first' })).toEqual([{ key: 'staging', text: '东站留机' }]);
    expect(eastTrainsPlanLines({ staging: false, loanCount: 2, loanTrains: 'first' })).toEqual([
      { key: 'loan', text: `向南岸借机${GAP}借 2 架${GAP}只接第一班` },
    ]);
    expect(eastTrainsPlanLines({ staging: true, loanCount: 1, loanTrains: 'both' })).toEqual([
      { key: 'staging', text: '东站留机' }, { key: 'loan', text: `向南岸借机${GAP}借 1 架${GAP}两班都接` },
    ]);
    expect(eastTrainsPlanLines({ staging: false, loanCount: 1, loanTrains: 'second' })[0]!.text).toBe(
      [STR.challenge.eastTrains.loan, fmt(STR.challenge.eastTrains.loanCount, { count: 1 }), STR.challenge.eastTrains.trains.second].join('　'),
    );
  });

  it('开班后的会话视图仍带着开班时的选择，值班中和结算时写的是同一份', () => {
    const plan = { staging: true, loanCount: 2, loanTrains: 'first' } as const;
    const challenge = prepare(plan);
    const lines = eastTrainsPlanLines(plan);
    challenge.start();
    expect(eastTrainsPlanLines(challenge.view().eastTrains!.plan)).toEqual(lines);
    while (challenge.phase() === 'running') challenge.step();
    expect(challenge.view().phase).toBe('complete');
    expect(eastTrainsPlanLines(challenge.view().eastTrains!.plan)).toEqual(lines);
  });

  it('值班纸条和结算纸条有这几行，开班前的准备纸条上是可以按的按钮，不写这几行', () => {
    const panel = code('challenge-panel.tsx');
    const slice = (from: string, until: string): string => panel.slice(panel.indexOf(from), panel.indexOf(until));
    expect(slice('function ChallengePrep(', 'function ChallengeRunning(')).not.toContain('<EastTrainsPlanLines');
    expect(slice('function ChallengeRunning(', 'function retryAction(')).toContain('<EastTrainsPlanLines view={view} />');
    expect(slice('function ChallengeResult(', 'export function ChallengePanel(')).toContain('<EastTrainsPlanLines view={view} />');
    // 这几行是只读的文字，没有数据时什么也不画
    const lines = slice('function EastTrainsPlanLines(', 'function EastTrainsPlanChoices(');
    expect(lines).toContain('if (lines.length === 0) return null;');
    expect(lines).not.toMatch(/onClick|<button/);
  });
});

describe('另列的大学城晚高峰', () => {
  it('判定之前没有这一行，判定之后写准时率的整数百分数', () => {
    const challenge = prepare({ staging: true });
    expect(listedLine(challenge.view().listed)).toBeNull();
    challenge.start();
    expect(listedLine(challenge.view().listed)).toBeNull();
    while (challenge.phase() === 'running') challenge.step();
    expect(listedLine(challenge.view().listed)).toBe(`大学城晚高峰准时率${GAP}100%（不计入通关）`);
    expect(listedLine(challenge.view().listed)).toBe(fmt(STR.challenge.listed, { rate: challenge.view().listed!.rate! }));
  });

  it('借 2 架两班都接时南岸站接不了大学城里离它近的单，这一行写下降后的准时率，通关与否只看两项目标', () => {
    const challenge = play({ loanCount: 2, loanTrains: 'both' });
    const view = challenge.view();
    expect(listedLine(view.listed)).toBe(`大学城晚高峰准时率${GAP}92%（不计入通关）`);
    // 另列的一项不在目标里，也不改变通关和进阶的判定
    expect(view.goals.map(({ key }) => key)).toEqual(['east-trains-orders', 'south-market-evening']);
    expect(view.goals.map(({ key }) => key as string)).not.toContain(view.listed!.key);
    expect(view.passed).toBe(view.goals.every(({ result }) => result?.passed === true));
    const steady = play({ staging: true });
    expect(steady.view().listed?.rate).toBe(100);
    expect(steady.view().passed).toBe(true);
  });

  it('这一时段没有订单或没有判定时没有这一行', () => {
    expect(listedLine(null)).toBeNull();
    expect(listedLine({ rate: null })).toBeNull();
    expect(listedLine({ rate: 0 })).toBe(`大学城晚高峰准时率${GAP}0%（不计入通关）`);
  });

  it('结算纸条在各项目标后面单列一行，值班纸条上没有；别的关卡没有这一行', () => {
    const panel = code('challenge-panel.tsx');
    const result = panel.slice(panel.indexOf('function ChallengeResult('), panel.indexOf('export function ChallengePanel('));
    expect(result).toContain('const listed = listedLine(view.listed);');
    expect(result).toContain('data-part="challenge-listed"');
    expect(result.indexOf('data-part="challenge-listed"')).toBeGreaterThan(result.indexOf('data-part={`challenge-goal-${index}`}'));
    expect(panel.slice(panel.indexOf('function ChallengeRunning('), panel.indexOf('function retryAction('))).not.toContain('listed');
    expect(createChallenge('plaza-relay').view().listed).toBeNull();
  });
});

describe('重试提示按目标分组', () => {
  it('两个目标各有自己的提示，文字照词表', () => {
    const hints = STR.challenge.retryHint.goals;
    expect(hints['east-trains-orders']).toBe('开班前试让东站留机，或向南岸借机接第二班。');
    expect(hints['south-market-evening']).toBe('借机时只接一班，给南岸留下傍晚的运力。');
    for (const { key } of EAST_TRAINS_CHALLENGE.goals) {
      expect(STR.challenge.goals[key]).toBeTruthy();
      expect(hints[key]).toBeTruthy();
    }
  });

  it('什么都不做时列车单没通过：只有列车单目标带最集中的未准时订单，提示取列车单那一条', () => {
    const view = play({}).view();
    const [trains, market] = view.goals;
    expect(trains!.result).toMatchObject({ passed: false });
    expect(trains!.missedCluster).toMatchObject({ district: DISTRICT_EAST_STATION });
    expect(market!.result).toMatchObject({ passed: true });
    expect(market!.missedCluster).toBeNull();
    expect(view.passed).toBe(false);
    expect(STR.challenge.retryHint.goals[trains!.key]).toBe('开班前试让东站留机，或向南岸借机接第二班。');
  });

  it('借 2 架接第二班时南岸傍晚的运力被占：只有南岸目标没通过，提示取南岸那一条', () => {
    const view = play({ loanCount: 2, loanTrains: 'second' }).view();
    const [trains, market] = view.goals;
    expect(trains!.result).toMatchObject({ passed: true });
    expect(trains!.missedCluster).toBeNull();
    expect(market!.result).toMatchObject({ passed: false });
    expect(market!.missedCluster).toMatchObject({ district: DISTRICT_SOUTH_MARKET });
    expect(STR.challenge.retryHint.goals[market!.key]).toBe('借机时只接一班，给南岸留下傍晚的运力。');
  });

  it('结算纸条只给没通过的目标写提示，提示按目标的键取词表里的那一条', () => {
    const panel = code('challenge-panel.tsx');
    expect(panel).toContain('return retryHint.goals[goal.key];');
    expect(panel).toContain('{result.passed ? null : <ChallengeRetryHint view={view} goal={goal} index={index} />}');
  });
});

describe('开班前的地图视角和地图册里的预览', () => {
  it('预览和开班前的地图视角都对准东站街区和南岸街市', () => {
    expect(EAST_TRAINS_FOCUS).toEqual([DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET]);
    expect(EAST_TRAINS_FOCUS).toEqual(EAST_TRAINS_CHALLENGE.focusDistricts);
    const card = challengeMapCards.at(-1)!;
    expect(card).toMatchObject({ id: 'east-trains', city: 'original', focusDistricts: [DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET] });
    expect(code('challenge-panel.tsx')).toContain("'east-trains': EAST_TRAINS_FOCUS,");
    expect(STR.challenge.stages['east-trains'].area).toBe('原城 · 东站街区、南岸街市');
  });

  it('预览按这一关实际的站画：东站两班车只画东站、南岸、大学城三座站，开局自带的老街站点已经退回，不画', () => {
    const card = challengeMapCards.at(-1)!;
    expect(card.stationRoofs).toEqual([19, 17, 11]);
    expect(card.stationRoofs).not.toContain(0);
    expect(card.stationRoofs).toEqual(EAST_TRAINS_CHALLENGE.stationRoofs);
    // 别的关卡画开局自带的站点，再加关卡建的站
    expect(challengeMapCards[0]!.stationRoofs).toEqual([0, 6, 11]);
    expect(firstShiftMapCard.stationRoofs).toEqual([0]);
    const mapPicker = code('map-picker.tsx');
    expect(mapPicker).toContain('const isStation = focus.length > 0 && stationRoofs.includes(index);');
    expect(mapPicker).not.toMatch(/\bopening\b/);
  });

  it('每张卡上画的站点就是开班时地图上营业站点的屋顶，包括东站两班车', () => {
    for (const card of [firstShiftMapCard, ...challengeMapCards, twinFerriesMapCard, plazaGroundMapCard, valleyNightMapCard]) {
      const { state } = card.id === 'first-shift' ? createFirstShiftChallenge()
        : card.id === 'twin-ferries' ? createTwinFerriesChallenge()
          : card.id === 'plaza-ground' ? createPlazaGroundChallenge()
            : card.id === 'valley-night' ? createValleyNightChallenge() : createChallenge(card.id);
      const live = state.stations.filter((station) => !station.removed).map((station) => state.campaign!.stations[station.id]!.roof);
      expect([...card.stationRoofs].sort((a, b) => a - b), card.id).toEqual(live.sort((a, b) => a - b));
    }
  });

  it('challengeStationRoofs 在东站两班车里不带开局的屋顶，在别的关卡里带', () => {
    expect(challengeStationRoofs(EAST_TRAINS_CHALLENGE)).toEqual([19, 17, 11]);
    for (const stage of CHALLENGES.slice(0, 5)) expect(challengeStationRoofs(stage), stage.id).toContain(0);
  });

  it('收货热点是两班车的 8 栋住宅和南岸晚间最集中的两处', () => {
    const card = challengeMapCards.at(-1)!;
    expect(card.deliveryHotspots).toEqual(challengeDeliveryHotspots(EAST_TRAINS_CHALLENGE));
    expect(card.deliveryHotspots).toHaveLength(10);
  });
});

describe('成绩记录', () => {
  it('没通关不记，通关按现有方式记最佳一班：先比进阶，再比两项目标合计的准时单量，用定义里的版本号', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play({}).view());
    expect(await store.get(RECORD_KEY)).toBeNull();

    // 只用留机：列车单 6/8，南岸 14/16，通关不进阶
    await saveChallengeRecord(store, play({ staging: true }).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [75, 87], onTime: 20 });
    // 留机加给东站补一架：列车单 8/8，南岸 14/16，进阶
    const best = play({ staging: true }, 'east').view();
    expect(best).toMatchObject({ id: 'east-trains', passed: true, stretch: true });
    await saveChallengeRecord(store, best);
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 87], onTime: 22 });
    // 进阶之后，普通通关不覆盖
    await saveChallengeRecord(store, play({ staging: true }).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 87], onTime: 22 });
    // 大学城晚高峰另列，不进成绩
    expect(await store.get(RECORD_KEY)).not.toContain('campus');

    expect(await readChallengeRecords(store)).toEqual({ 'east-trains': { stretch: true, rates: [100, 87], onTime: 22 } });
  });

  it('成绩记在自己的键下，不解锁也不影响别的关；通关之后地图册里的卡显示最佳成绩', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play({ staging: true }).view());
    const records = await readChallengeRecords(store);
    expect(Object.keys(records)).toEqual(['east-trains']);
    expect(challengeUnlocked(records, 'water-market')).toBe(false);
    const entry = stageEntries({ ...clearedUpTo(5), ...records }, false, true).sequence.at(-1)!;
    expect(entry).toMatchObject({ unlocked: true, record: { stretch: false, rates: [75, 87], onTime: 20 } });
    expect(fmt(STR.challenge.bestRates, { first: 75, second: 87 })).toBe('最佳一班　75% / 87%');
  });

  it('题面版本变了，旧版本的成绩不当作新版的', async () => {
    const store = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.east-trains.v${EAST_TRAINS_CHALLENGE.version + 1}`]: JSON.stringify({ stretch: true, rates: [100, 100], onTime: 24 }) });
    expect(await readChallengeRecords(store)).toEqual({});
  });
});

describe('进阶说明和接着打的流程', () => {
  it('两个目标的进阶线不同时，纸条上逐项写进阶要求，别的关卡照常写整关的一句', () => {
    const view = createEastTrainsChallenge().view();
    expect(view.stretchTarget).toBe(100);
    expect(view.goals.map((goal) => ('stretchTarget' in goal ? goal.stretchTarget : undefined))).toEqual([undefined, 75]);
    expect(stretchLineShared(view)).toBe(false);
    expect(stretchEachText(view)).toBe('列车单准时率达到 100%、南岸普通单准时率达到 75%，可获进阶成绩。');
    for (const id of challengeIds.slice(0, 5)) expect(stretchLineShared(createChallenge(id).view()), id).toBe(true);
    expect(stretchLineShared(createFirstShiftChallenge().view())).toBe(true);
    expect(stretchEachText({ stretchTarget: null, goals: view.goals })).toBeNull();
    expect(code('challenge-panel.tsx')).toContain('data-part="challenge-stretch-each"');
  });

  it('广场接驳的结算纸条有「下一关」，东站两班车是最后一关，通关写「调度挑战六关全部通过」', () => {
    expect(challengeIds[challengeIds.indexOf('plaza-relay') + 1]).toBe('east-trains');
    expect(code('components.tsx')).toContain("onNext={challenge.id === 'first-shift' || challenge.id === 'twin-ferries' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night' || challenge.id === challengeIds.at(-1) ? undefined : actions.nextChallenge}");
    expect(code('game.ts')).toContain('CHALLENGES[CHALLENGES.findIndex((item) => item.id === stage.id) + 1]');
    expect(STR.challenge.allCleared).toBe('调度挑战六关全部通过');
  });

  it('开班纸条上的站点数和飞机数不算退回的开局站点和它的飞机', () => {
    expect(code('game.ts')).toContain('stations: game.stations.filter((station) => !station.removed).length,');
    expect(code('game.ts')).toContain('drones: game.drones.filter((drone) => !drone.removed).length +');
    const { state } = createEastTrainsChallenge();
    expect(state.stations).toHaveLength(4);
    expect(state.stations.filter((station) => !station.removed)).toHaveLength(3);
    expect(state.drones.filter((drone) => !drone.removed)).toHaveLength(9);
  });
});

describe('东站两班车的文字', () => {
  const text = STR.challenge;

  it('题面、目标、选项和另列的一行照作者给的写法', () => {
    expect(text.stages['east-trains']).toEqual({
      title: '东站两班车',
      area: '原城 · 东站街区、南岸街市',
      brief: '两班车各到 4 单。东站留机能接住列车单，从南岸借来的无人机会占用南岸傍晚的运力。',
      help: '开班前可以让东站留机，也可以让林晓从南岸借 1 到 2 架，选接哪一班。准备预算能补一架无人机。',
    });
    expect(text.goals['east-trains-orders']).toBe('列车单');
    expect(text.goals['south-market-evening']).toBe('南岸普通单');
    expect(text.listed).toBe('大学城晚高峰准时率　{rate}%（不计入通关）');
    expect(text.eastTrains).toEqual({
      staging: '东站留机',
      loan: '向南岸借机',
      loanCount: '借 {count} 架',
      trains: { first: '只接第一班', second: '只接第二班', both: '两班都接' },
    });
  });
});
