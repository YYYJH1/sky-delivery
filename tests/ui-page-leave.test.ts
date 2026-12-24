// 游戏自己让页面跳转或重新载入之前先写一次性标记，新页面读到标记就不显示标题画面：
// 标记的写、读、删，存储出错时的处理，跳转函数的次序，七个内部跳转点都经过它，没有别的地方绕开它直接改页面位置。
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TITLE_SKIP_KEY, assignPage, markTitleSkip, reloadPage, replacePage, takeTitleSkip } from '../src/ui/page-leave.ts';
import type { LeaveEnv } from '../src/ui/page-leave.ts';
import { FakeTab, fakeLocation } from './fake-tab.ts';
import type { Visit } from './fake-tab.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

function envOf(tab: FakeTab | undefined, visits: Visit[], throws = false): LeaveEnv {
  return { tab, location: fakeLocation(tab ?? new FakeTab(), visits, throws) };
}

describe('一次性标记', () => {
  it('写下之后读到一次，读到时马上删掉，第二次读不到', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    expect(tab.marked).toBe(true);
    expect(takeTitleSkip(tab)).toBe(true);
    expect(tab.marked).toBe(false);
    expect(tab.items.size).toBe(0);
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('没写过的标签页读不到标记', () => {
    expect(takeTitleSkip(new FakeTab())).toBe(false);
  });

  it('连写两次也只管一次载入', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    markTitleSkip(tab);
    expect(takeTitleSkip(tab)).toBe(true);
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('键在 sky-delivery. 下，别的键的值不会被当成标记', () => {
    expect(TITLE_SKIP_KEY.startsWith('sky-delivery.')).toBe(true);
    const tab = new FakeTab();
    tab.items.set('sky-delivery.ui.guide.basics', '1');
    tab.items.set('other', '1');
    expect(takeTitleSkip(tab)).toBe(false);
    expect(tab.items.size).toBe(2);
  });

  it('浏览器禁用了存储，取不到标签页存储时：写不抛错，读不到标记', () => {
    expect(() => markTitleSkip(undefined)).not.toThrow();
    expect(takeTitleSkip(undefined)).toBe(false);
  });

  it('写出错时不抛错，新页面读不到标记', () => {
    const tab = new FakeTab();
    tab.failSet = true;
    expect(() => markTitleSkip(tab)).not.toThrow();
    tab.failSet = false;
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('读出错时按没有标记处理，不抛错', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    tab.failGet = true;
    expect(() => takeTitleSkip(tab)).not.toThrow();
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('读到了标记却删不掉时，也按没有标记处理，免得它一直留着让每次载入都跳过标题画面', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    tab.failRemove = true;
    expect(takeTitleSkip(tab)).toBe(false);
    expect(takeTitleSkip(tab)).toBe(false);
  });
});

describe('跳转函数：先写标记，再让页面位置动', () => {
  const target = new URL('https://example.test/game/index.html?v=123&career=2&fromCheckpoint=1');

  it('assign、replace、reload 都在页面位置被调用之前写好了标记，网址原样交过去', () => {
    const visits: Visit[] = [];
    const tab = new FakeTab();
    const env = envOf(tab, visits);
    assignPage(env, target);
    tab.items.clear();
    replacePage(env, target);
    tab.items.clear();
    reloadPage(env);
    expect(visits).toEqual([
      { how: 'assign', url: target.href, marked: true },
      { how: 'replace', url: target.href, marked: true },
      { how: 'reload', url: null, marked: true },
    ]);
  });

  it('跳转之后新页面读到标记，只读到一次', () => {
    const tab = new FakeTab();
    replacePage(envOf(tab, []), target);
    expect(takeTitleSkip(tab)).toBe(true);
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('存储写不进去时仍然跳转，不抛错', () => {
    const tab = new FakeTab();
    tab.failSet = true;
    const visits: Visit[] = [];
    const env = envOf(tab, visits);
    expect(() => assignPage(env, target)).not.toThrow();
    expect(() => replacePage(env, target)).not.toThrow();
    expect(() => reloadPage(env)).not.toThrow();
    expect(visits.map((visit) => visit.how)).toEqual(['assign', 'replace', 'reload']);
    expect(visits.every((visit) => !visit.marked)).toBe(true);
  });

  it('取不到标签页存储时仍然跳转', () => {
    const visits: Visit[] = [];
    const env = envOf(undefined, visits);
    assignPage(env, target);
    replacePage(env, target);
    reloadPage(env);
    expect(visits.map((visit) => visit.how)).toEqual(['assign', 'replace', 'reload']);
  });

  it('重新载入回到标题画面（换语言时用）：不写标记，新页面照常先显示标题画面', () => {
    const visits: Visit[] = [];
    const tab = new FakeTab();
    reloadPage(envOf(tab, visits), true);
    expect(visits).toEqual([{ how: 'reload', url: null, marked: false }]);
    expect(takeTitleSkip(tab)).toBe(false);
  });

  it('页面位置自己抛错时，标记不留给下一次载入，错误照样抛出', () => {
    for (const go of [assignPage, replacePage] as const) {
      const tab = new FakeTab();
      expect(() => go(envOf(tab, [], true), target)).toThrow('navigation refused');
      expect(tab.marked).toBe(false);
    }
    const tab = new FakeTab();
    expect(() => reloadPage(envOf(tab, [], true))).toThrow('navigation refused');
    expect(tab.marked).toBe(false);
  });
});

// ---- 源码：七个内部跳转点 ----

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
}

/** 去掉注释，只看代码。 */
function codeOf(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 从 from 第一次出现的地方，到它后面第一个 until 出现的地方，不含 until。找不到时让测试失败。 */
function between(code: string, from: string, until: string): string {
  const start = code.indexOf(from);
  expect(start, `找不到 ${from}`).toBeGreaterThanOrEqual(0);
  const end = code.indexOf(until, start + from.length);
  expect(end, `${from} 之后找不到 ${until}`).toBeGreaterThan(start);
  return code.slice(start, end);
}

const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;

describe('七个内部跳转点都经过 page-leave.ts', () => {
  const game = codeOf(join(SRC, 'ui', 'game.ts'));
  const CALLS = /\b(assignPage|replacePage|reloadPage)\(/g;
  // import 那一行不算调用
  const body = game.replace(/^import .*$/gm, '');

  it('game.ts 里恰好七处调用跳转函数', () => {
    expect(count(body, CALLS)).toBe(7);
  });

  it('读档和新开一局之后进入经营档（enterCity）：替换当前页，网址带 career 和 fromCheckpoint', () => {
    const part = between(body, 'enterCity(target, slot) {', 'continueCity:');
    expect(part).toContain("searchParams.set('fromCheckpoint', '1')");
    expect(count(part, CALLS)).toBe(1);
    expect(part).toMatch(/replacePage\(leaveEnv\(\), url\)/);
  });

  it('进入挑战（openChallenge）：存档之后跳到挑战的网址', () => {
    const part = between(body, 'actions.openChallenge = (id, orders = 0) => {', 'actions.startChallenge = ');
    expect(count(part, CALLS)).toBe(1);
    expect(part).toMatch(/assignPage\(leaveEnv\(\), challengeUrl\(/);
  });

  it('挑战里的重试、下一关、返回经营（leaveChallenge）：重试重新载入，下一关和返回替换当前页', () => {
    const part = between(body, 'function leaveChallenge(', 'actions.retryChallenge = ');
    expect(count(part, CALLS)).toBe(3);
    expect(part).toMatch(/action === 'retry'\) reloadPage\(leaveEnv\(\)\)/);
    expect(part).toMatch(/replacePage\(leaveEnv\(\), challengeUrl\(window\.location\.href, nextStage\.id\)\)/);
    expect(part).toMatch(/replacePage\(leaveEnv\(\), challengeUrl\(window\.location\.href, null\)\)/);
  });

  it('换语言（setLanguage）：存档之后记下语言再重新载入，从标题画面换的仍先显示标题画面', () => {
    const part = between(body, 'actions.setLanguage = (language) => {', 'actions.openHandbook = ');
    expect(count(part, CALLS)).toBe(1);
    expect(part.indexOf('prepareSaveChange(true)')).toBeGreaterThanOrEqual(0);
    expect(part.indexOf('storeLanguage(language)')).toBeGreaterThan(part.indexOf('prepareSaveChange(true)'));
    expect(part).toMatch(/reloadPage\(leaveEnv\(\), titleOpen\.peek\(\)\)/);
  });

  it('换经营档、换城（switchCity）：存档之后跳到那座城那一档的网址', () => {
    const part = between(body, 'actions.switchCity = (target, slot) => {', 'actions.quit = ');
    expect(count(part, CALLS)).toBe(1);
    expect(part).toMatch(/assignPage\(leaveEnv\(\), entry === undefined \? cityUrl\(/);
  });

  it('跳转用的标签页存储和页面位置只在 leaveEnv 里取', () => {
    const part = between(body, 'function leaveEnv(): LeaveEnv {', '\n}\n');
    expect(part).toContain('tab: pickTabStorage()');
    expect(part).toContain('location: window.location');
  });

  it('没有别的地方直接改页面位置：整个 src 里只有 page-leave.ts 调用 location 的 assign、replace、reload，或给 location 赋值', () => {
    const direct = /\blocation\s*\.\s*(assign|replace|reload)\s*\(|\blocation\s*\.\s*(href|search|hash|pathname)\s*=[^=]|\b(window|document|self|top|parent|globalThis)\s*\.\s*location\s*=[^=]/m;
    const hits = listFiles(SRC).filter((file) => relative(SRC, file) !== join('ui', 'page-leave.ts') && direct.test(codeOf(file)));
    expect(hits.map((file) => relative(ROOT, file))).toEqual([]);
    expect(direct.test(codeOf(join(SRC, 'ui', 'page-leave.ts')))).toBe(true);
  });

  it('界面里的链接只在页内跳转，不会把游戏页面带走', () => {
    const bad: string[] = [];
    for (const file of listFiles(join(SRC, 'ui')).filter((name) => name.endsWith('.tsx'))) {
      for (const m of codeOf(file).matchAll(/\bhref=(?:"([^"]*)"|\{([^}]*)\})/g)) {
        if (!(m[1] ?? '').startsWith('#')) bad.push(`${relative(ROOT, file)}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('startGame 一开头先读并删掉标记，再做别的事，标题画面的判断带上它', () => {
    const start = between(game, 'export async function startGame(', 'acquireRunLock(');
    expect(start).toContain('takeTitleSkip(pickTabStorage())');
    expect(game).toMatch(/showsTitle\(search, skipTitle\)/);
  });
});
