// 标题画面：什么时候显示（每次打开先显示，只有调试参数和游戏自己跳转时写的一次性标记才跳过，itch.io 嵌入页的无关参数不影响），
// 面板开着时藏起游戏名、小票和按钮（设置页、地图与挑战、新开一局、制作人员页），有哪几个按钮（网页版和桌面版不同），
// 小票上写什么和用什么字，方向键怎么移动选中，词表里的文字，游戏菜单里新增的两项。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.ts';
import { MemoryStore, citySlotOptions, readCareerCatalog, rememberCareer, saveGame, startCareer } from '../src/save/index.ts';
import { bootCity, newCampaign } from '../src/ui/boot.ts';
import { challengeIds, challengeUrl } from '../src/ui/challenge-mode.ts';
import { careerUrl, cityUrl } from '../src/ui/cities.ts';
import { KNOWN_PARAMS, fastForward, parseGameParams } from '../src/ui/debug-params.ts';
import { TITLE_SKIP_KEY, markTitleSkip, takeTitleSkip } from '../src/ui/page-leave.ts';
import type { TabStorage } from '../src/ui/page-leave.ts';
import { careerLabel, nextTitleIndex, showsTitle, titleButtonText, titleButtons, titleCovered, titleReceipt } from '../src/ui/title.ts';
import type { TitleCareer } from '../src/ui/title.ts';
import { WALL } from './save-helpers.ts';
import { FakeTab } from './fake-tab.ts';

const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
const SP = '　';

/** 去掉注释，只看代码。 */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 页面载入时的判断，次序和 game.ts 的 startGame 一样：先读并删掉一次性标记，再看网址。 */
function opens(search: string, tab: TabStorage | undefined): boolean {
  return showsTitle(search, takeTitleSkip(tab));
}

describe('什么时候显示标题画面：每次打开游戏先显示', () => {
  it('网址不带参数，或者只有问号、锚点：显示', () => {
    for (const search of ['', '?', '#top']) expect(showsTitle(search), search).toBe(true);
    expect(showsTitle(new URL('https://example.test/game/').search)).toBe(true);
    expect(showsTitle(new URL('https://example.test/game/#roof').search)).toBe(true);
  });

  it('itch.io 嵌入页的地址带 ?v=数字 这类无关参数：照常显示', () => {
    for (const search of ['?v=1', '?v=1764907200', '?v=3&utm_source=itch', '?foo=bar', '?v=1&city_name=x', '?cityid=1&careers=2']) {
      expect(showsTitle(search), search).toBe(true);
    }
    expect(showsTitle(new URL('https://example.test/embed/index.html?v=42').search)).toBe(true);
  });

  it('调试参数：网址带 KNOWN_PARAMS 里的任何一个键就不显示，写不写值都一样', () => {
    expect([...KNOWN_PARAMS]).toEqual(['seed', 'ff', 'money', 'pause', 'unlock', 'open', 'stars', 'misses', 'readtips', 'drones', 'look', 'challenge']);
    for (const key of KNOWN_PARAMS) {
      expect(showsTitle(`?${key}=1`), key).toBe(false);
      expect(showsTitle(`?${key}=`), key).toBe(false);
      expect(showsTitle(`?${key}`), key).toBe(false);
      expect(showsTitle(`?v=3&${key}=1`), key).toBe(false);
      expect(showsTitle(`${key}=1`), key).toBe(false);
    }
  });

  it('挑战页面不显示：网址带 challenge，不管后面是哪一关', () => {
    for (const id of challengeIds) expect(showsTitle(`?challenge=${id}&career=1`), id).toBe(false);
    expect(showsTitle('?challenge=first-shift&career=2')).toBe(false);
    expect(showsTitle('?city=waterTown&career=1&challenge=water-market')).toBe(false);
  });

  it('带调试参数的网址都不显示标题画面', () => {
    const queries = [
      '?seed=42&ff=100&readtips=1&pause=1',
      '?seed=42&ff=100&money=500&unlock=priceTags&readtips=1&pause=1',
      '?seed=42&pause=1&challenge=double-peak',
      '?seed=42&pause=1&city=waterTown',
      '?seed=42&ff=100&stars=3,2&open=1&unlock=selectColumn,priceTags,prioDistrict,poolColumn,zoneColumn&readtips=1&pause=1',
      '?seed=42&ff=14&look=night&readtips=1&pause=1',
    ];
    for (const search of queries) {
      expect(parseGameParams(search).debug, search).toBe(true);
      expect(showsTitle(search), search).toBe(false);
    }
  });

  it('只带 career、city、fromCheckpoint 而没有标记时照常显示：按 F5 或从收藏打开，网址里带的就是这几个参数', () => {
    for (const search of [
      '?career=1', '?career=2', '?city=waterTown', '?city=waterTown&career=1', '?city=waterTown&career=2',
      '?career=2&fromCheckpoint=1', '?fromCheckpoint=1', '?v=3&career=2', '?career=1&v=3&city=waterTown',
    ]) {
      expect(showsTitle(search), search).toBe(true);
    }
  });

  it('网址里 career 是几，标题画面的小票和继续经营对应的就是那一档，不是上次玩的那一档', async () => {
    const store = new MemoryStore();
    const first = newCampaign(11);
    const second = newCampaign(12);
    fastForward(second, 200);
    await saveGame(store, first, WALL, citySlotOptions('original'));
    await startCareer(store, 'original', 2, second, { savedAt: WALL, expectedToken: null });
    await rememberCareer(store, 'original', 1);

    // 网址要第 2 档：读出第 2 档的局面，小票写第 2 档的档名、游戏日和资金
    const wanted = await bootCity(store, WALL + 500, 7, 'original', undefined, false, 2);
    expect(wanted.slot).toBe(2);
    expect(wanted.booted.state.step).toBe(second.step);
    const catalog = await readCareerCatalog(store, 'original');
    const name = careerLabel(catalog.slots.find((entry) => entry.slot === wanted.slot)?.name ?? '', wanted.slot);
    expect(titleReceipt({ city: 'original', name, step: wanted.booted.state.step, money: wanted.booted.state.campaign?.money ?? 0 })[0]).toBe(`原城${SP}经营档 2`);

    // 网址没有 career：用上次玩的第 1 档
    const last = await bootCity(store, WALL + 500, 7, 'original');
    expect(last.slot).toBe(1);
    expect(last.booted.state.step).toBe(first.step);
  });

  it('一次性标记：读到就不显示，立即删掉，所以只管这一次载入', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    expect(opens('?career=2&fromCheckpoint=1', tab)).toBe(false);
    expect(tab.marked).toBe(false);
    // 页面载入后网址被换成 ?career=2，玩家再按 F5：没有标记，显示标题画面
    expect(opens('?career=2', tab)).toBe(true);
    expect(opens('?career=2', tab)).toBe(true);
  });

  it('F5 带 career：没有标记时显示标题画面，跳转之后的第一次载入跳过，再按 F5 又显示', () => {
    const tab = new FakeTab();
    expect(opens('?career=1', tab)).toBe(true);
    markTitleSkip(tab);
    expect(opens('?career=1', tab)).toBe(false);
    expect(opens('?career=1', tab)).toBe(true);
  });

  it('标记在每次载入时都读并删掉，不管这次网址本来显不显示：调试页和挑战页读掉它，不留给后面的页面', () => {
    for (const search of ['?seed=42&pause=1', '?challenge=first-shift&career=1', '?v=3']) {
      const tab = new FakeTab();
      markTitleSkip(tab);
      expect(opens(search, tab), search).toBe(false);
      expect(tab.marked, search).toBe(false);
      expect(opens('?career=1', tab), search).toBe(true);
    }
  });

  it('itch.io 的 ?v= 加标记：跳转之后的页面跳过，之后的刷新显示', () => {
    const tab = new FakeTab();
    markTitleSkip(tab);
    expect(opens('?v=123&career=1', tab)).toBe(false);
    expect(opens('?v=123&career=1', tab)).toBe(true);
    expect(opens('?v=123', tab)).toBe(true);
  });

  it('sessionStorage 读写出错或取不到（例如浏览器禁用了存储）：按没有标记处理，显示标题画面，不抛错', () => {
    const blocked = new FakeTab();
    blocked.failGet = true;
    blocked.failSet = true;
    blocked.failRemove = true;
    expect(() => markTitleSkip(blocked)).not.toThrow();
    expect(opens('?career=2&fromCheckpoint=1', blocked)).toBe(true);
    expect(opens('?v=1', blocked)).toBe(true);
    expect(opens('?career=1', undefined)).toBe(true);
    // 读得出写不进：新页面读不到标记
    const readOnly = new FakeTab();
    readOnly.failSet = true;
    markTitleSkip(readOnly);
    expect(opens('?career=1', readOnly)).toBe(true);
    // 调试参数不受存储影响，照旧不显示
    expect(opens('?seed=42', blocked)).toBe(false);
    expect(opens('?challenge=first-shift', undefined)).toBe(false);
  });

  it('标记的键不是网址参数，网址里写这个名字不起作用', () => {
    expect(showsTitle(`?${TITLE_SKIP_KEY}=1`)).toBe(true);
    expect(showsTitle('?skip-title=1&career=1')).toBe(true);
  });

  const base = 'https://example.test/game/index.html?v=123';

  it('游戏自己生成的跳转网址：没有标记时只有挑战的显示规则（带 challenge）不显示，带上标记都不显示', () => {
    for (const city of ['original', 'waterTown'] as const) {
      for (const slot of [1, 2] as const) {
        // 读档和新开一局之后进入经营档（enterCity）：career 加 fromCheckpoint
        const enter = careerUrl(base, city, slot);
        enter.searchParams.set('fromCheckpoint', '1');
        expect(showsTitle(enter.search), `enterCity ${city} ${slot}`).toBe(true);
        expect(showsTitle(enter.search, true), `enterCity ${city} ${slot} 带标记`).toBe(false);
        // 换经营档、换城（switchCity）：带 career
        expect(showsTitle(careerUrl(base, city, slot).search), `switchCity ${city} ${slot}`).toBe(true);
        expect(showsTitle(careerUrl(base, city, slot).search, true), `switchCity ${city} ${slot} 带标记`).toBe(false);
        // 进挑战、下一关、重试：带 challenge
        for (const id of challengeIds) {
          const stage = challengeUrl(base, id, city, slot);
          expect(showsTitle(stage.search), `challenge ${id} ${city} ${slot}`).toBe(false);
          expect(showsTitle(stage.search, true), `challenge ${id} ${city} ${slot} 带标记`).toBe(false);
          // 从挑战返回经营：challenge 去掉之后 career 还在，网址本身要显示标题画面，靠标记跳过
          const back = challengeUrl(stage.href, null);
          expect(back.searchParams.has('challenge')).toBe(false);
          expect(showsTitle(back.search), `return ${id} ${city} ${slot}`).toBe(true);
          expect(showsTitle(back.search, true), `return ${id} ${city} ${slot} 带标记`).toBe(false);
        }
      }
    }
    // 水乡不带档位的换城网址有 city，原城不带档位的网址什么参数也没有，都靠标记跳过
    expect(showsTitle(cityUrl(base, 'waterTown').search)).toBe(true);
    expect(showsTitle(cityUrl(base, 'waterTown').search, true)).toBe(false);
    expect(showsTitle(cityUrl(base, 'original').search)).toBe(true);
    expect(showsTitle(cityUrl(base, 'original').search, true)).toBe(false);
  });
});

describe('标题画面上开着面板时：藏起游戏名、小票和按钮', () => {
  it('设置页、地图与挑战、存档面板（新开一局）、制作人员页任一个开着就算盖着，都关上才恢复', () => {
    const none = { settings: false, maps: false, saves: false, credits: false };
    expect(titleCovered(none)).toBe(false);
    expect(titleCovered({ ...none, settings: true })).toBe(true);
    expect(titleCovered({ ...none, maps: true })).toBe(true);
    expect(titleCovered({ ...none, saves: true })).toBe(true);
    expect(titleCovered({ ...none, credits: true })).toBe(true);
    expect(titleCovered({ settings: true, maps: true, saves: true, credits: true })).toBe(true);
  });

  const screen = codeOf(readFileSync(join(UI, 'title-screen.tsx'), 'utf8'));
  const css = readFileSync(join(UI, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('画面按四个面板的开关算盖着没有，盖着时根节点加 covered 类并带 data-covered，按钮同时不响应', () => {
    expect(screen).toMatch(/titleCovered\(\{ settings: settingsOpen\.value, maps: mapPickerOpen\.value, saves: savePanel\.value !== null, credits: creditsOpen\.value \}\)/);
    expect(screen).toContain("class={covered ? 'title-layer covered' : 'title-layer'}");
    expect(screen).toContain('data-covered={String(covered)}');
    expect(screen).toContain('disabled={covered}');
  });

  it('样式：盖着时只藏游戏名、小票和按钮所在的一列，压暗的一层照旧', () => {
    const hidden = /\.title-layer\.covered\s+\.title-stage\s*\{([^}]*)\}/.exec(css);
    expect(hidden?.[1]).toMatch(/visibility:\s*hidden/);
    expect(css).not.toMatch(/\.covered[^{]*\.title-dim/);
    // 游戏名、小票和按钮都在 .title-stage 里，压暗的一层在它外面
    expect(screen.indexOf('<div class="title-dim"')).toBeLessThan(screen.indexOf('<div class="title-stage">'));
    const stage = screen.slice(screen.indexOf('<div class="title-stage">'));
    for (const part of ['data-part="title-name"', 'part="title-receipt"', '<nav class="title-menu"']) expect(stage).toContain(part);
  });

  it('面板是画面的兄弟节点，不在被藏起的那一列里，所以盖着时仍然看得见', () => {
    const components = codeOf(readFileSync(join(UI, 'components.tsx'), 'utf8'));
    const layer = components.slice(components.indexOf('function TitleLayer()'), components.indexOf('// ---- 全部 ----'));
    expect(layer).toMatch(/<TitleScreen \/>/);
    for (const panel of ['<MapPicker />', '<SavePanel view={saves} />', '<SettingsPanel />', '<CreditsPanel />']) expect(layer).toContain(panel);
  });

  it('面板关上之后恢复：选中的按钮重新拿到键盘焦点', () => {
    expect(screen).toMatch(/if \(!covered\) buttons\.current\[index\]\?\.focus\(\{ preventScroll: true \}\);\s*\}, \[covered\]\)/);
  });
});

describe('标题画面上的按钮', () => {
  it('网页版有经营档：继续经营、新开一局、地图与挑战、设置、制作人员，没有退出', () => {
    expect([...titleButtons(true, false)]).toEqual(['resume', 'newGame', 'maps', 'settings', 'credits']);
    expect(titleButtons(true, false).map(titleButtonText)).toEqual(['继续经营', '新开一局', '地图与挑战', '设置', '制作人员']);
  });

  it('网页版还没有经营档：开始经营、地图与挑战、设置、制作人员，没有新开一局，没有退出', () => {
    expect([...titleButtons(false, false)]).toEqual(['start', 'maps', 'settings', 'credits']);
    expect(titleButtons(false, false).map(titleButtonText)).toEqual(['开始经营', '地图与挑战', '设置', '制作人员']);
  });

  it('桌面版在最后多一个退出：有经营档和没有经营档都一样，别的按钮的次序和网页版相同', () => {
    expect([...titleButtons(true, true)]).toEqual(['resume', 'newGame', 'maps', 'settings', 'credits', 'quit']);
    expect([...titleButtons(false, true)]).toEqual(['start', 'maps', 'settings', 'credits', 'quit']);
    expect(titleButtons(true, true).map(titleButtonText)).toEqual(['继续经营', '新开一局', '地图与挑战', '设置', '制作人员', '退出']);
    expect(titleButtons(false, true).map(titleButtonText)).toEqual(['开始经营', '地图与挑战', '设置', '制作人员', '退出']);
    for (const hasCareer of [true, false]) {
      expect([...titleButtons(hasCareer, true)].slice(0, -1)).toEqual([...titleButtons(hasCareer, false)]);
    }
  });

  it('退出只在桌面版出现，也只在最后；制作人员在设置的下面', () => {
    for (const hasCareer of [true, false]) {
      expect(titleButtons(hasCareer, false)).not.toContain('quit');
      expect(titleButtons(hasCareer, true).filter((id) => id === 'quit')).toHaveLength(1);
      expect(titleButtons(hasCareer, true).at(-1)).toBe('quit');
      const web = titleButtons(hasCareer, false);
      expect(web.indexOf('credits')).toBe(web.indexOf('settings') + 1);
    }
  });

  it('第一个按钮是进入经营的那个，回车默认点它，网页版和桌面版都一样', () => {
    for (const desktop of [false, true]) {
      expect(titleButtons(true, desktop)[0]).toBe('resume');
      expect(titleButtons(false, desktop)[0]).toBe('start');
    }
  });

  it('按钮的文字都取自词表', () => {
    const text = STR.shell.title;
    expect(titleButtonText('resume')).toBe(text.resume);
    expect(titleButtonText('start')).toBe(text.start);
    expect(titleButtonText('newGame')).toBe(text.newGame);
    expect(titleButtonText('maps')).toBe(text.maps);
    expect(titleButtonText('settings')).toBe(text.settings);
    expect(titleButtonText('credits')).toBe(text.credits);
    expect(titleButtonText('quit')).toBe(text.quit);
  });
});

describe('标题画面的小票', () => {
  const career: TitleCareer = { city: 'original', name: '老店', step: 3600 * 2 + 600, money: 1234.56 };

  it('有经营档时三行：城市和档名，游戏日和时刻，资金。资金取整', () => {
    expect(titleReceipt(career)).toEqual([`原城${SP}老店`, `第 3 天${SP}11:30`, '资金 ¥1234']);
  });

  it('城市写词表里已有的名称，没改过名的经营档写「经营档 {slot}」', () => {
    expect(titleReceipt({ ...career, city: 'waterTown', name: careerLabel('', 2) })[0]).toBe(`水乡${SP}经营档 2`);
    expect(careerLabel('', 1)).toBe('经营档 1');
    expect(careerLabel('分店', 1)).toBe('分店');
    expect(STR.city.original).toBe('原城');
    expect(STR.city.waterTown).toBe('水乡');
  });

  it('新档的第一天：第 1 天 9:30', () => {
    expect(titleReceipt({ ...career, step: 0, money: 120 })).toEqual([`原城${SP}老店`, `第 1 天${SP}9:30`, '资金 ¥120']);
  });

  it('日结之后的第二天开头：第 2 天 9:30，资金的小数部分不进位', () => {
    expect(titleReceipt({ ...career, step: 3600, money: 0.999 })[1]).toBe(`第 2 天${SP}9:30`);
    expect(titleReceipt({ ...career, money: 99.99 })[2]).toBe('资金 ¥99');
  });

  it('没有经营档时只写一行：还没有经营档', () => {
    expect(titleReceipt(null)).toEqual(['还没有经营档']);
  });

  it('档名是玩家起的，带花括号也原样写，不当成占位符，也不会让标题画面出错', () => {
    expect(titleReceipt({ ...career, name: '{city}' })[0]).toBe(`原城${SP}{city}`);
    expect(titleReceipt({ ...career, name: '{' })[0]).toBe(`原城${SP}{`);
    expect(titleReceipt({ ...career, name: '}{career}{' })[0]).toBe(`原城${SP}}{career}{`);
    expect(titleReceipt({ ...career, name: '$&' })[0]).toBe(`原城${SP}$&`);
    expect(titleReceipt({ ...career, name: '' })[0]).toBe(`原城${SP}`);
  });
});

describe('小票上每一行都用同一套点阵字，空档的一行也一样', () => {
  const screen = codeOf(readFileSync(join(UI, 'title-screen.tsx'), 'utf8'));
  const style = readFileSync(join(UI, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('没有经营档的一行和有经营档的三行走同一处排版：每一行都是 receipt 里的 px-row，小票是 slip 类（点阵字）', () => {
    // 小票的行只在一处排出来，没有给空档单独写一套
    expect(screen.match(/px-row/g)?.length).toBe(1);
    expect(screen).toMatch(/view\.lines\.map\(\(line, i\) => <span key=\{i\} class="px-row">\{line\}<\/span>\)/);
    expect(screen).toMatch(/class="block slip receipt title-receipt"/);
    // slip 类把字体换成点阵字，.receipt .px-row 只管行高
    expect(/\.slip\s*\{[^}]*font-family:\s*var\(--pixel\)/.test(style)).toBe(true);
    expect(/--pixel:\s*SkyPixel,/.test(style)).toBe(true);
  });
});

describe('方向键移动选中', () => {
  it('下方向键往下，上方向键往上，到头了从另一头接着数', () => {
    expect(nextTitleIndex(0, 'ArrowDown', 4)).toBe(1);
    expect(nextTitleIndex(2, 'ArrowDown', 4)).toBe(3);
    expect(nextTitleIndex(3, 'ArrowDown', 4)).toBe(0);
    expect(nextTitleIndex(3, 'ArrowUp', 4)).toBe(2);
    expect(nextTitleIndex(0, 'ArrowUp', 4)).toBe(3);
    expect(nextTitleIndex(0, 'ArrowUp', 3)).toBe(2);
  });

  it('Home 和 End 到第一个和最后一个', () => {
    expect(nextTitleIndex(2, 'Home', 4)).toBe(0);
    expect(nextTitleIndex(1, 'End', 4)).toBe(3);
  });

  it('只有一个按钮时留在原地，没有按钮时不动', () => {
    expect(nextTitleIndex(0, 'ArrowDown', 1)).toBe(0);
    expect(nextTitleIndex(0, 'ArrowUp', 1)).toBe(0);
    expect(nextTitleIndex(0, 'ArrowDown', 0)).toBeNull();
  });

  it('别的键不动选中：回车、空格、左右方向键、字母', () => {
    for (const key of ['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'Tab', 'Escape', 'a', '1']) expect(nextTitleIndex(1, key, 4), key).toBeNull();
  });
});

describe('词表：标题画面、菜单里新增的两项、设置页、制作人员页', () => {
  it('文字照抄，一个字不改', () => {
    expect(STR.shell).toEqual({
      title: {
        name: '楼顶外卖站',
        career: `{city}${SP}{career}`,
        progress: `第 {day} 天${SP}{clock}`,
        money: '资金 ¥{money}',
        noCareer: '还没有经营档',
        resume: '继续经营',
        start: '开始经营',
        newGame: '新开一局',
        maps: '地图与挑战',
        settings: '设置',
        credits: '制作人员',
        quit: '退出',
      },
      menu: { backToTitle: '返回标题画面', settings: '设置' },
      settings: {
        title: '设置',
        master: '总音量',
        effects: '音效',
        ambient: '环境声',
        music: '音乐',
        sound: '声音',
        soundOn: '开',
        muteOnBlur: '窗口在后台时静音',
        fullscreen: '全屏',
        enterFullscreen: '进入全屏',
        exitFullscreen: '退出全屏',
        language: '语言',
        languageName: '中文',
        version: '版本',
        close: '关闭',
      },
      ending: { credits: '制作人员' },
      credits: {
        title: '制作人员',
        make: '制作',
        fonts: '字体',
        libraries: '程序库',
        licenses: '许可全文',
        author: 'Jiahao You',
        showLicenses: '查看许可全文',
        hideLicenses: '收起',
        licenseIntro: '《楼顶外卖站》的游戏代码以 MIT 许可发布。下面列出游戏用到的第三方程序库和字体。每一项附有许可证原文或许可说明的位置。',
        desktopRuntimeNote: 'Electron 运行时所含 Chromium 等组件的许可说明见程序目录中的 LICENSES.chromium.html。',
      },
    });
  });
});

describe('游戏菜单', () => {
  const components = readFileSync(join(UI, 'components.tsx'), 'utf8');
  const menu = components.slice(components.indexOf('export function Menu('), components.indexOf('// ---- 同一个浏览器里另有页面在运行 ----'));
  const main = menu.slice(menu.lastIndexOf('<div class="menu-corner">'));

  it('经营时的菜单最上面是「返回标题画面」，原来的声音开关一项换成了「设置」', () => {
    const order = ['menu-title', 'menu-resume', 'menu-new-game', 'menu-maps', 'menu-guide', 'menu-saves', 'menu-settings', 'menu-quit'].map((part) => main.indexOf(`data-part="${part}"`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(main).toContain('STR.shell.menu.backToTitle');
    expect(main).toContain('STR.shell.menu.settings');
    expect(main).not.toContain('menu-sound');
  });

  it('挑战里的菜单没有「返回标题画面」，声音开关一项也换成了「设置」', () => {
    const challenge = menu.slice(menu.indexOf('if (challenge !== null)'), menu.indexOf('if (pickerOpen) return <MapPicker />;'));
    expect(challenge).toContain('data-part="menu-settings"');
    expect(challenge).not.toContain('menu-title');
    expect(challenge).not.toContain('menu-sound');
  });
});
