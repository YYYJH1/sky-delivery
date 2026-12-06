/// <reference path="../src/ui/raw-text.d.ts" />
// 制作人员页：字体和程序库的清单与随游戏附带的说明一致，许可全文怎样拆成块排版，打进游戏的原文就是文件的内容，
// 存档提示在网页版和桌面版的文字，桌面版的退出怎样收尾，界面接线（标题画面、结局纸条、菜单、Esc、键盘）。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.zh.ts';
import { CREDIT_FONTS, CREDIT_LIBRARIES, cellLines, inlineParts, parseDocument } from '../src/ui/credits.ts';
import type { DocBlock } from '../src/ui/credits.ts';
import { FONT_SOURCES_TEXT, THIRD_PARTY_TEXT } from '../src/ui/credits-text.ts';
import { quitDesktop, storageHint } from '../src/ui/desktop.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'src', 'ui');
const NOTICES_PATH = join(ROOT, 'licenses', 'third-party_zh.md');
const SOURCES_PATH = join(ROOT, 'public', 'fonts', 'SOURCES_zh.md');
const notices = readFileSync(NOTICES_PATH, 'utf8');
const sources = readFileSync(SOURCES_PATH, 'utf8');

/** 去掉注释，只看代码。 */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const read = (file: string): string => readFileSync(join(UI, file), 'utf8');

type TableBlock = Extract<DocBlock, { kind: 'table' }>;
const tablesOf = (text: string): TableBlock[] => parseDocument(text).filter((block): block is TableBlock => block.kind === 'table');

describe('字体和程序库的清单与随游戏附带的说明一致', () => {
  it('程序库：第三方许可说明里「是否进入构建产物」一列写着游戏页面的包，名称、许可证和次序都和清单一样', () => {
    const [packages] = tablesOf(notices);
    expect(packages?.header).toEqual(['包', '版本', '许可证', '版权', '是否进入构建产物']);
    const shipped = (packages?.rows ?? []).filter((row) => row[4] === '游戏页面');
    expect(shipped.map((row) => ({ name: row[0], license: row[2] }))).toEqual(CREDIT_LIBRARIES.map((entry) => ({ ...entry })));
    expect(CREDIT_LIBRARIES).toHaveLength(10);
  });

  it('没有打进游戏页面的包不列在清单里', () => {
    const [packages] = tablesOf(notices);
    const notShipped = (packages?.rows ?? []).filter((row) => row[4] !== '游戏页面').map((row) => row[0]);
    expect(notShipped.length).toBeGreaterThan(0);
    for (const name of notShipped) expect(CREDIT_LIBRARIES.map((entry) => entry.name)).not.toContain(name);
  });

  it('字体：四种，次序和来源说明的来源表一致，名称出现在来源表的第一格，许可证都是说明里写的 SIL Open Font License 1.1', () => {
    const origins = tablesOf(sources)[1];
    expect(origins?.header[0]).toBe('字体');
    expect(origins?.rows).toHaveLength(4);
    CREDIT_FONTS.forEach((font, i) => {
      expect(origins?.rows[i]?.[0], font.name).toContain(font.name);
      expect(sources).toContain(font.license);
      expect(notices).toContain(font.license);
    });
    expect(CREDIT_FONTS.map((font) => font.license)).toEqual(Array(4).fill('SIL Open Font License 1.1'));
  });

  it('字体的名称也出现在第三方许可说明的字体表里', () => {
    const fonts = tablesOf(notices)[1];
    expect(fonts?.rows).toHaveLength(4);
    CREDIT_FONTS.forEach((font, i) => expect(fonts?.rows[i]?.[1], font.name).toContain(font.name));
  });

  it('清单里的名称没有重复，也没有中文：中文都在词表里', () => {
    for (const list of [CREDIT_FONTS, CREDIT_LIBRARIES]) {
      expect(new Set(list.map((entry) => entry.name)).size).toBe(list.length);
      for (const entry of list) expect(`${entry.name}${entry.license}`).not.toMatch(/[㐀-鿿＀-￯　-〿]/);
    }
  });
});

describe('打进游戏的许可全文就是这两份文件', () => {
  it('第三方许可说明和字体来源说明：?raw 引入的字符串和文件内容完全一样', () => {
    expect(THIRD_PARTY_TEXT).toBe(notices);
    expect(FONT_SOURCES_TEXT).toBe(sources);
    expect(THIRD_PARTY_TEXT.length).toBeGreaterThan(20_000);
    expect(FONT_SOURCES_TEXT.length).toBeGreaterThan(2_000);
  });

  it('credits-text.ts 只做这两个 ?raw 引入，路径指向 licenses/ 和 public/fonts/', () => {
    const text = codeOf(read('credits-text.ts'));
    expect(text).toContain("from '../../licenses/third-party_zh.md?raw'");
    expect(text).toContain("from '../../public/fonts/SOURCES_zh.md?raw'");
    expect([...text.matchAll(/^import /gm)]).toHaveLength(2);
  });

  it('网页和桌面版都带着这些说明：vite 的公共目录里有字体来源说明，第三方许可说明在 licenses/ 下', () => {
    expect(readFileSync(NOTICES_PATH).length).toBeGreaterThan(0);
    expect(readFileSync(SOURCES_PATH).length).toBeGreaterThan(0);
  });
});

describe('许可全文拆成块', () => {
  const sample = [
    '<p align="center"><a href="a.md">English</a> · <b>中文</b></p>',
    '',
    '# 标题一',
    '',
    '一段文字，',
    '接着写。',
    '',
    '## 标题二',
    '',
    '- 第一项',
    '  接着第一项',
    '- 第二项',
    '',
    '| 包 | 版本 |',
    '|---|---|',
    '| a | 1 |',
    '| b | 2 |',
    '',
    '```text',
    'The MIT License',
    '',
    '    indented line',
    '```',
    '',
    '收尾。',
  ].join('\n');

  it('标题、段落、列表、表格、代码块；语言切换那一行 HTML 去掉', () => {
    expect(parseDocument(sample)).toEqual([
      { kind: 'heading', level: 1, text: '标题一' },
      { kind: 'paragraph', text: '一段文字，\n接着写。' },
      { kind: 'heading', level: 2, text: '标题二' },
      { kind: 'list', items: ['第一项 接着第一项', '第二项'] },
      { kind: 'table', header: ['包', '版本'], rows: [['a', '1'], ['b', '2']] },
      { kind: 'code', text: 'The MIT License\n\n    indented line' },
      { kind: 'paragraph', text: '收尾。' },
    ]);
  });

  it('代码块原样保留：空行、缩进、行尾空格都不动，里面的 # 和 | 不当作标题和表格', () => {
    const blocks = parseDocument('```text\n# not a heading\n| a | b |\n|---|---|\n  keep  \n```\n');
    expect(blocks).toEqual([{ kind: 'code', text: '# not a heading\n| a | b |\n|---|---|\n  keep  ' }]);
  });

  it('Windows 的换行也认；围栏没有闭合时到文件尾为止，不丢内容', () => {
    expect(parseDocument('# a\r\n\r\ntext\r\n')).toEqual([{ kind: 'heading', level: 1, text: 'a' }, { kind: 'paragraph', text: 'text' }]);
    expect(parseDocument('```\nopen\nforever')).toEqual([{ kind: 'code', text: 'open\nforever' }]);
  });

  it('竖线开头但没有分隔行的不是表格，按段落处理，内容不丢', () => {
    const blocks = parseDocument('| lonely |\n\nnext');
    expect(blocks).toEqual([{ kind: 'paragraph', text: '| lonely |' }, { kind: 'paragraph', text: 'next' }]);
  });

  it('单元格里转义的竖线是内容，不分格', () => {
    expect(parseDocument('| a | b |\n|---|---|\n| x\\|y | z |')).toEqual([{ kind: 'table', header: ['a', 'b'], rows: [['x|y', 'z']] }]);
  });

  it('行内：反引号里是代码，<网址> 去掉尖括号，邮箱的尖括号保留', () => {
    expect(inlineParts('见 `public/x.txt` 和 <https://example.com/a> 以及 Vlad <vlad@example.com>')).toEqual([
      { text: '见 ', code: false },
      { text: 'public/x.txt', code: true },
      { text: ' 和 https://example.com/a 以及 Vlad <vlad@example.com>', code: false },
    ]);
    expect(inlineParts('plain')).toEqual([{ text: 'plain', code: false }]);
    expect(inlineParts('')).toEqual([]);
    expect(inlineParts('unclosed `tick')).toEqual([{ text: 'unclosed `tick', code: false }]);
  });

  it('单元格里的 <br> 分成几行', () => {
    expect(cellLines('a<br>b<br/>c')).toEqual(['a', 'b', 'c']);
    expect(cellLines('one')).toEqual(['one']);
  });

  it('第三方许可说明：每个许可证原文都完整进了代码块，和文件里围栏之间的文字一样', () => {
    const blocks = parseDocument(notices);
    const code = blocks.filter((block) => block.kind === 'code').map((block) => (block.kind === 'code' ? block.text : ''));
    const raw = [...notices.matchAll(/^```[^\n]*\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '');
    expect(raw).toHaveLength(13);
    expect(code).toEqual(raw);
    for (const text of ['Permission is hereby granted, free of charge', 'Redistribution and use in source and binary forms', 'ISC License']) {
      expect(code.some((block) => block.includes(text)), text).toBe(true);
    }
  });

  it('两份说明排出来之后，没有留下 Markdown 的记号和 HTML：围栏、表格分隔行、语言切换行', () => {
    for (const text of [notices, sources]) {
      const blocks = parseDocument(text);
      expect(blocks.length).toBeGreaterThan(10);
      for (const block of blocks) {
        if (block.kind === 'code') continue;
        const shown = JSON.stringify(block);
        expect(shown).not.toContain('```');
        expect(shown).not.toContain('|---');
        expect(shown).not.toContain('<p align');
      }
    }
    expect(parseDocument(notices)[0]).toEqual({ kind: 'heading', level: 1, text: '第三方许可说明' });
    expect(parseDocument(sources)[0]).toEqual({ kind: 'heading', level: 1, text: '字体来源和许可' });
  });

  it('表格：每一行的格数和表头一样，才能按「列名 内容」排成小条', () => {
    for (const text of [notices, sources]) {
      for (const table of tablesOf(text)) {
        expect(table.rows.length).toBeGreaterThan(0);
        for (const row of table.rows) expect(row).toHaveLength(table.header.length);
      }
    }
  });
});

describe('存档页底部的提示：网页版和桌面版各一句', () => {
  it('网页版：进度保存在这个浏览器中，桌面版：进度保存在这台电脑上，后半句都是换设备前可导出存档码', () => {
    expect(storageHint(false)).toBe('进度保存在这个浏览器中。换设备前可导出存档码。');
    expect(storageHint(true)).toBe('进度保存在这台电脑上。换设备前可导出存档码。');
    expect(storageHint(false)).toBe(STR.savePanel.storageHint);
    expect(storageHint(true)).toBe(STR.savePanel.storageHintDesktop);
  });

  it('存档页按 desktopShell 取提示，别处没有再写死网页版的那一句', () => {
    const panel = codeOf(read('save-panel.tsx'));
    expect(panel).toContain('storageHint(desktopShell.value)');
    expect(panel).not.toContain('COPY.storageHint');
  });
});

describe('桌面版的「退出」：先收尾存档，再请外壳关闭程序', () => {
  it('存好了才退出：先写存档，再调 quit，各一次', async () => {
    const calls: string[] = [];
    const outcome = await quitDesktop(
      { quit: async () => { calls.push('quit'); } },
      async () => { calls.push('save'); return true; },
    );
    expect(outcome).toBe('quit');
    expect(calls).toEqual(['save', 'quit']);
  });

  it('存档没写成：不退出，玩家还在标题画面上', async () => {
    const calls: string[] = [];
    const outcome = await quitDesktop(
      { quit: async () => { calls.push('quit'); } },
      async () => { calls.push('save'); return false; },
    );
    expect(outcome).toBe('unsaved');
    expect(calls).toEqual(['save']);
  });

  it('网页里没有外壳：什么也不做，存档也不动', async () => {
    let saved = false;
    const outcome = await quitDesktop(undefined, async () => { saved = true; return true; });
    expect(outcome).toBe('web');
    expect(saved).toBe(false);
  });

  it('外壳的 quit 出错时把错误交给调用者，不当作退出成功', async () => {
    await expect(quitDesktop({ quit: () => Promise.reject(new Error('ipc')) }, async () => true)).rejects.toThrow('ipc');
  });

  it('game.ts：按钮调用的是外壳的 quit，存档用 session.close 加 flush 收尾，没写成时提示保存失败', () => {
    const game = codeOf(read('game.ts'));
    const quit = game.slice(game.indexOf('actions.titleQuit = () => {'), game.indexOf('actions.openCredits = () => {'));
    expect(quit).toContain('quitDesktop(desktop, async () => {');
    expect(quit).toContain('session.close(Date.now());');
    expect(quit).toContain('await session.flush();');
    expect(quit).toContain('return lastSaveOk !== false;');
    expect(quit).toContain("showToast(STR.system.saveFailed)");
    expect(quit).toContain('if (!titlePanelFree()) return;');
    // 桌面版由外壳的接口决定，页面里有 window.skyDesktop 才有退出按钮和桌面版的存档提示
    expect(game).toContain('const desktop = pickDesktop();');
    expect(game).toContain('desktopShell.value = desktop !== undefined;');
    expect(game).toMatch(/return window\.skyDesktop \?\? undefined;/);
    // 外壳的接口：quit 返回承诺，在预加载脚本里也有
    expect(game).toMatch(/quit\(\): Promise<void>;/);
  });

  it('退出按钮只在桌面版画出来：标题画面的按钮表由 desktopShell 决定', () => {
    const screen = codeOf(read('title-screen.tsx'));
    expect(screen).toContain('titleButtons(view.hasCareer, desktopShell.value)');
    expect(screen).toContain("quit: 'title-quit'");
    expect(screen).toContain('else actions.titleQuit();');
    expect(screen).toContain("credits: 'title-credits'");
    expect(screen).toContain("else if (id === 'credits') actions.openCredits();");
  });
});

describe('制作人员页的接线', () => {
  const game = codeOf(read('game.ts'));
  const panel = codeOf(read('credits-panel.tsx'));
  const components = codeOf(read('components.tsx'));
  const css = readFileSync(join(UI, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('标题画面和结局纸条都调 actions.openCredits：游戏停着（借用菜单的暂停），关上时一起收起', () => {
    const open = game.slice(game.indexOf('actions.openCredits = () => {'), game.indexOf('let returningToTitle = false;'));
    expect(open).toContain('actions.openMenu();');
    expect(open).toContain('creditsOpen.value = true;');
    expect(open).toContain('actions.closeCredits = () => {');
    expect(open).toMatch(/creditsOpen\.value = false;\s*closeMenu\(\);/);
    // 标题画面开着时，要它上面没有别的面板才能打开。经营中菜单开着时不能打开
    expect(open).toContain('if (titleOpen.peek() ? !titlePanelFree() : menuOpen.peek()) return;');
    // 菜单关上时（回到游戏、读档、换城）制作人员页一起关上，不会留下半开的状态
    const closeMenu = game.slice(game.indexOf('function closeMenu('), game.indexOf('actions.closeMenu = () => closeMenu();'));
    expect(closeMenu).toContain('creditsOpen.value = false;');
  });

  it('标题画面在制作人员页开着时不响应第一个按钮：titlePanelFree 要求制作人员页没开', () => {
    expect(game).toContain('!settingsOpen.peek() && !creditsOpen.peek() && !changingCityOrSave');
  });

  it('Esc 和右键一层一层取消，制作人员页排在设置页前面，页里的 Esc 不被许可全文的框拦下', () => {
    const cancel = game.slice(game.indexOf('function cancelOne(): void {'), game.indexOf("canvas.addEventListener('contextmenu'"));
    expect(cancel).toContain('else if (creditsOpen.peek()) actions.closeCredits();');
    expect(cancel.indexOf('creditsOpen.peek()')).toBeLessThan(cancel.indexOf('settingsOpen.peek()'));
    expect(panel).toContain("if (event.key !== 'Escape') event.stopPropagation();");
  });

  it('菜单（结局纸条打开时用的）和标题画面里都画制作人员页', () => {
    const menu = components.slice(components.indexOf('export function Menu('), components.indexOf('// ---- 同一个浏览器里另有页面在运行 ----'));
    expect(menu).toContain('if (creditsOpen.value) return <CreditsPanel />;');
    const layer = components.slice(components.indexOf('function TitleLayer()'), components.indexOf('// ---- 全部 ----'));
    expect(layer).toContain('{creditsOpen.value ? <CreditsPanel /> : null}');
  });

  it('结局纸条有「制作人员」按钮：点它不收起纸条（stopPropagation），打开制作人员页，页开着时纸条让位，关上之后焦点回到按钮', () => {
    const notes = codeOf(read('note-panels.tsx'));
    const ending = notes.slice(notes.indexOf('export function EndingNote('), notes.indexOf('// ---- 地图上：还没开通的片区的开通价签 ----'));
    expect(ending).toContain('data-part="ending-credits"');
    expect(ending).toContain('actions.openCredits();');
    expect(ending).toMatch(/event\.stopPropagation\(\);\s*actions\.openCredits\(\);/);
    expect(ending).toContain('{STR.shell.ending.credits}');
    expect(ending).toContain('if (!endingOpen.value || d.ending === null || credits) return null;');
    expect(ending).toContain('creditsButton.current?.focus();');
  });

  it('页里：「关闭」调 actions.closeCredits，打开时焦点在「查看许可全文」上，按钮带 aria-expanded，许可全文的框能拿到键盘焦点并有名字', () => {
    expect(panel).toContain('<PanelClose part="credits-close" onClose={actions.closeCredits} inline />');
    expect(panel).toContain('useLayoutEffect(() => toggle.current?.focus(), []);');
    expect(panel).toContain('aria-expanded={expanded}');
    expect(panel).toContain('aria-controls="credits-license"');
    expect(panel).toMatch(/id="credits-license"[^>]*role="region" aria-label=\{TEXT\.licenses\} tabIndex=\{0\}/);
    expect(panel).toContain('{expanded ? TEXT.hideLicenses : TEXT.showLicenses}');
    expect(panel).toContain("role: 'region', 'aria-labelledby': 'credits-title'");
  });

  it('页里的分节和清单都取自词表和清单：制作一行、字体、程序库、许可全文', () => {
    expect(panel).toContain('{TEXT.make}');
    expect(panel).toContain('{TEXT.author}');
    expect(panel).toContain('title={TEXT.fonts} entries={CREDIT_FONTS}');
    expect(panel).toContain('title={TEXT.libraries} entries={CREDIT_LIBRARIES}');
    expect(panel).toContain('<h3>{TEXT.licenses}</h3>');
    expect(panel).not.toMatch(/[㐀-鿿＀-￯　-〿]/);
  });

  it('样式：面板够宽放得下 80 列的等宽行，许可全文的框自己滚动，颜色都用现有的变量', () => {
    const width = /\.credits-panel\s*\{[^}]*width:\s*(\d+)px/.exec(css);
    expect(Number(width?.[1])).toBeGreaterThanOrEqual(800);
    const box = /\.credits-license-text\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(box).toMatch(/overflow-y:\s*auto/);
    expect(box).toMatch(/max-height:/);
    expect(box).toMatch(/user-select:\s*text/);
    const credits = css.slice(css.indexOf('.credits-panel'));
    expect(credits).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(credits).not.toMatch(/rgba?\(/);
    expect(credits).toMatch(/\.credits-doc-code\s*\{[^}]*white-space:\s*pre-wrap/);
  });
});
