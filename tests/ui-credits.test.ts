/// <reference path="../src/ui/raw-text.d.ts" />
// 制作人员页：字体和程序库的清单与随游戏附带的说明一致，许可全文怎样拆成块排版，打进游戏的原文就是文件的内容，
// 第一份说明开头的段落换成写给玩家的一段，桌面版的程序库清单多一行 Electron 和一句说明，
// 存档提示在网页版和桌面版的文字，桌面版的退出怎样收尾，界面接线（标题画面、结局纸条、菜单、Esc、键盘）。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.ts';
import { CREDIT_DESKTOP_RUNTIME, CREDIT_FONTS, CREDIT_LIBRARIES, cellLines, creditLibraries, inlineParts, parseDocument, replaceFirstParagraph } from '../src/ui/credits.ts';
import type { DocBlock } from '../src/ui/credits.ts';
import { FONT_SOURCES_TEXT, THIRD_PARTY_TEXT } from '../src/ui/credits-text.ts';
import { quitDesktop, storageHint } from '../src/ui/desktop.ts';

/**
 * 制作人员页的部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。
 * 清单部件不用 hook，直接调用就得到 Preact 的元素树，不开浏览器就能读。
 */
const PANEL_PATH = '../src/ui/credits-panel.tsx';
const { CreditList } = (await import(/* @vite-ignore */ PANEL_PATH)) as {
  CreditList: (props: { part: string; title: string; entries: readonly { name: string; license: string }[]; note?: string }) => unknown;
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'src', 'ui');
const NOTICES_PATH = join(ROOT, 'licenses', 'third-party_zh.md');
const SOURCES_PATH = join(ROOT, 'public', 'fonts', 'SOURCES_zh.md');
const notices = readFileSync(NOTICES_PATH, 'utf8');
const sources = readFileSync(SOURCES_PATH, 'utf8');
const noticesEn = readFileSync(join(ROOT, 'licenses', 'third-party.md'), 'utf8');
const sourcesEn = readFileSync(join(ROOT, 'public', 'fonts', 'SOURCES.md'), 'utf8');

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

  it('英文版的两份说明和清单同样一致：游戏页面的包、来源表和字体表', () => {
    const [packages, fonts] = tablesOf(noticesEn);
    expect(packages?.header).toEqual(['Package', 'Version', 'License', 'Copyright', 'In the build output']);
    const shipped = (packages?.rows ?? []).filter((row) => row[4] === 'game page');
    expect(shipped.map((row) => ({ name: row[0], license: row[2] }))).toEqual(CREDIT_LIBRARIES.map((entry) => ({ ...entry })));
    const origins = tablesOf(sourcesEn)[1];
    expect(origins?.header[0]).toBe('Font');
    expect(origins?.rows).toHaveLength(4);
    expect(fonts?.rows).toHaveLength(4);
    CREDIT_FONTS.forEach((font, i) => {
      expect(origins?.rows[i]?.[0], font.name).toContain(font.name);
      expect(fonts?.rows[i]?.[1], font.name).toContain(font.name);
      expect(sourcesEn).toContain(font.license);
      expect(noticesEn).toContain(font.license);
    });
  });

  it('清单里的名称没有重复，也没有中文：中文都在词表里', () => {
    for (const list of [CREDIT_FONTS, CREDIT_LIBRARIES, creditLibraries(true)]) {
      expect(new Set(list.map((entry) => entry.name)).size).toBe(list.length);
      for (const entry of list) expect(`${entry.name}${entry.license}`).not.toMatch(/[㐀-鿿＀-￯　-〿]/);
    }
  });
});

describe('打进游戏的许可全文就是这两份文件', () => {
  it('第三方许可说明和字体来源说明：?raw 引入的字符串和文件内容完全一样，中文界面用中文版', () => {
    expect(THIRD_PARTY_TEXT).toBe(notices);
    expect(FONT_SOURCES_TEXT).toBe(sources);
    expect(THIRD_PARTY_TEXT.length).toBeGreaterThan(20_000);
    expect(FONT_SOURCES_TEXT.length).toBeGreaterThan(2_000);
  });

  it('credits-text.ts 只做中英文各两份的 ?raw 引入，另外只取界面语言，路径指向 licenses/ 和 public/fonts/', () => {
    const text = codeOf(read('credits-text.ts'));
    expect(text).toContain("from '../../licenses/third-party_zh.md?raw'");
    expect(text).toContain("from '../../public/fonts/SOURCES_zh.md?raw'");
    expect(text).toContain("from '../../licenses/third-party.md?raw'");
    expect(text).toContain("from '../../public/fonts/SOURCES.md?raw'");
    expect([...text.matchAll(/^import .*\?raw';$/gm)]).toHaveLength(4);
    expect([...text.matchAll(/^import /gm)]).toHaveLength(5);
    expect(text).toContain("from '../content/language.ts'");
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
    for (const file of [notices, noticesEn]) {
      const blocks = parseDocument(file);
      const code = blocks.filter((block) => block.kind === 'code').map((block) => (block.kind === 'code' ? block.text : ''));
      const raw = [...file.matchAll(/^```[^\n]*\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '');
      expect(raw).toHaveLength(14);
      expect(code).toEqual(raw);
      for (const text of ['Permission is hereby granted, free of charge', 'Redistribution and use in source and binary forms', 'ISC License']) {
        expect(code.some((block) => block.includes(text)), text).toBe(true);
      }
    }
  });

  it('两份说明排出来之后，没有留下 Markdown 的记号和 HTML：围栏、表格分隔行、语言切换行', () => {
    for (const text of [notices, sources, noticesEn, sourcesEn]) {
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
    expect(parseDocument(noticesEn)[0]).toEqual({ kind: 'heading', level: 1, text: 'Third-party notices' });
    expect(parseDocument(noticesEn)[1]?.kind).toBe('paragraph');
    expect(parseDocument(sourcesEn)[0]).toEqual({ kind: 'heading', level: 1, text: 'Font sources and licenses' });
  });

  it('表格：每一行的格数和表头一样，才能按「列名 内容」排成小条', () => {
    for (const text of [notices, sources, noticesEn, sourcesEn]) {
      for (const table of tablesOf(text)) {
        expect(table.rows.length).toBeGreaterThan(0);
        for (const row of table.rows) expect(row).toHaveLength(table.header.length);
      }
    }
  });
});

describe('第一份说明开头的段落换成写给玩家的一段', () => {
  const heading = (text: string): DocBlock => ({ kind: 'heading', level: 1, text });
  const paragraph = (text: string): DocBlock => ({ kind: 'paragraph', text });
  const INTRO = STR.shell.credits.licenseIntro;

  it('换的是第一个段落：别的块原样不动，还是同一个对象，传进来的数组不改', () => {
    const blocks: DocBlock[] = [heading('标题'), paragraph('第一段'), { kind: 'list', items: ['a'] }, paragraph('第二段'), { kind: 'code', text: 'MIT' }];
    const before = [...blocks];
    const out = replaceFirstParagraph(blocks, '新的一段');
    expect(out).toEqual([blocks[0], paragraph('新的一段'), blocks[2], blocks[3], blocks[4]]);
    for (const i of [0, 2, 3, 4]) expect(out[i], `第 ${i} 块`).toBe(blocks[i]);
    expect(blocks).toEqual(before);
    expect(blocks[1]).toEqual(paragraph('第一段'));
    expect(out).not.toBe(blocks);
  });

  it('文档里没有段落时，块原样返回；段落在标题前面时换的还是第一个', () => {
    const blocks: DocBlock[] = [heading('标题'), { kind: 'code', text: 'x' }];
    expect(replaceFirstParagraph(blocks, '新的一段')).toEqual(blocks);
    expect(replaceFirstParagraph([], '新的一段')).toEqual([]);
    expect(replaceFirstParagraph([paragraph('a'), heading('b'), paragraph('c')], 'z')).toEqual([paragraph('z'), heading('b'), paragraph('c')]);
  });

  it('第三方许可说明：第一块是标题，第二块是原来写给仓库读者的那一段，换完只有这一块不一样', () => {
    const blocks = parseDocument(notices);
    expect(blocks[0]).toEqual({ kind: 'heading', level: 1, text: '第三方许可说明' });
    expect(blocks[1]?.kind).toBe('paragraph');
    expect(JSON.stringify(blocks[1])).toContain('本仓库的游戏代码');
    const out = replaceFirstParagraph(blocks, INTRO);
    expect(out).toHaveLength(blocks.length);
    expect(out[1]).toEqual(paragraph(INTRO));
    expect(JSON.stringify(out)).not.toContain('本仓库');
    out.forEach((block, i) => {
      if (i !== 1) expect(block, `第 ${i} 块`).toBe(blocks[i]);
    });
    // 之后的表格和许可证原文原样都在：代码块个数不变，每一块和原来相同
    expect(out.filter((block) => block.kind === 'code')).toEqual(blocks.filter((block) => block.kind === 'code'));
    expect(out.filter((block) => block.kind === 'table')).toEqual(blocks.filter((block) => block.kind === 'table'));
  });

  it('写给玩家的一段：游戏名加书名号，游戏代码以 MIT 许可发布，列出第三方程序库和字体，每一项附有许可证原文或许可说明的位置，不提仓库，不用分号和破折号', () => {
    expect(INTRO).toContain('《楼顶外卖站》');
    expect(INTRO).toContain('MIT 许可发布');
    expect(INTRO).toContain('第三方程序库和字体');
    expect(INTRO).toContain('许可证原文或许可说明的位置');
    // 桌面版运行时里的 Chromium 等组件只给出许可说明的位置（LICENSES.chromium.html），不承诺附有原文
    expect(INTRO).not.toMatch(/每一项附有许可证原文。/);
    expect(INTRO).not.toMatch(/仓库|LICENSE|node_modules|package|[；;—–]|不是.*而是|而不是|并非|而非/);
    expect(INTRO).not.toContain('，每一项');
  });

  it('页面只换第一份说明开头的段落，字体来源说明照原样排版', () => {
    const panel = codeOf(read('credits-panel.tsx'));
    expect(panel).toContain('replaceFirstParagraph(parseDocument(THIRD_PARTY_TEXT), TEXT.licenseIntro), parseDocument(FONT_SOURCES_TEXT)');
    expect(panel.match(/replaceFirstParagraph\(/g)).toHaveLength(1);
    expect(parseDocument(sources)[1]?.kind).toBe('paragraph');
  });
});

describe('桌面版的程序库清单多一行 Electron，清单下多一句说明，网页版没有', () => {
  const blocks = parseDocument(notices);
  const headingAt = (text: string): number => blocks.findIndex((block) => block.kind === 'heading' && block.text === text);
  const runtimeAt = headingAt('桌面版的运行时');

  it('网页版的清单还是打进游戏页面的十个库，没有 Electron；桌面版在最后多一行 Electron，许可证 MIT', () => {
    expect(creditLibraries(false)).toBe(CREDIT_LIBRARIES);
    expect(CREDIT_LIBRARIES.map((entry) => entry.name)).not.toContain('Electron');
    expect(creditLibraries(true)).toHaveLength(CREDIT_LIBRARIES.length + 1);
    expect(creditLibraries(true).slice(0, CREDIT_LIBRARIES.length)).toEqual([...CREDIT_LIBRARIES]);
    expect(creditLibraries(true).at(-1)).toEqual({ name: 'Electron', license: 'MIT' });
    expect(CREDIT_DESKTOP_RUNTIME).toEqual({ name: 'Electron', license: 'MIT' });
  });

  it('Electron 不在第三方许可说明的 npm 包表里：它写在最后一节「桌面版的运行时」，那一节里没有表格', () => {
    const [packages] = tablesOf(notices);
    expect((packages?.rows ?? []).map((row) => row[0])).not.toContain('Electron');
    expect(runtimeAt).toBeGreaterThan(0);
    expect(blocks.filter((block) => block.kind === 'heading' && block.level === 2).at(-1)).toEqual({ kind: 'heading', level: 2, text: '桌面版的运行时' });
    expect(blocks.slice(runtimeAt).some((block) => block.kind === 'table')).toBe(false);
  });

  it('「桌面版的运行时」写名称、版本、许可证、版权行和许可证原文，Electron 的许可证和清单里写的一样', () => {
    const section = blocks.slice(runtimeAt);
    const electron = section.findIndex((block) => block.kind === 'heading' && block.text === 'Electron 45.6.1');
    expect(electron).toBeGreaterThan(0);
    const texts = section.map((block) => (block.kind === 'paragraph' ? block.text : '')).join('\n');
    expect(texts).toContain(`许可证：${CREDIT_DESKTOP_RUNTIME.license}。版权：Copyright (c) Electron contributors / Copyright (c) 2013-2020 GitHub Inc.`);
    const code = section.filter((block) => block.kind === 'code').map((block) => (block.kind === 'code' ? block.text : ''));
    expect(code).toHaveLength(1);
    expect(code[0]?.startsWith('Copyright (c) Electron contributors\nCopyright (c) 2013-2020 GitHub Inc.\n\nPermission is hereby granted, free of charge')).toBe(true);
    expect(code[0]?.endsWith('WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.')).toBe(true);
    // 程序目录里 Electron 自己的许可文件，和 Chromium 等组件的许可说明
    expect(texts).toContain('`LICENSE.electron.txt`');
    expect(texts).toContain('`LICENSES.chromium.html`');
    expect(texts).toContain('Chromium、Node.js');
  });

  it('桌面版清单下的那句话说的是同一个文件：Electron 运行时所含 Chromium 等组件的许可说明，见程序目录中的 LICENSES.chromium.html', () => {
    const note = STR.shell.credits.desktopRuntimeNote;
    expect(note).toBe('Electron 运行时所含 Chromium 等组件的许可说明见程序目录中的 LICENSES.chromium.html。');
    expect(note).toContain('Electron');
    expect(note).toContain('Chromium');
    expect(note).toContain('程序目录');
    expect(note).toContain('LICENSES.chromium.html');
    expect(note).not.toMatch(/[；;—–]/);
    expect(note.match(/。/g)).toHaveLength(1);
    expect(notices).toContain('`LICENSES.chromium.html`');
  });

  /** 清单部件展开之后的 data-part、文字和条目数。 */
  function rendered(props: { entries: readonly { name: string; license: string }[]; note?: string }): { parts: string[]; texts: string[]; items: number } {
    const parts: string[] = [];
    const texts: string[] = [];
    let items = 0;
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (typeof node === 'string' || typeof node === 'number') {
        texts.push(String(node));
      } else if (node !== null && typeof node === 'object') {
        const { type, props: own } = node as { type?: unknown; props?: Record<string, unknown> };
        if (typeof own?.['data-part'] === 'string') parts.push(own['data-part']);
        if (type === 'li') items += 1;
        walk(own?.children);
      }
    };
    walk(CreditList({ part: 'credits-libraries', title: STR.shell.credits.libraries, ...props }));
    return { parts, texts, items };
  }

  it('清单部件：网页版十行，没有说明；桌面版十一行，最后一行是 Electron 和 MIT，清单下多一个说明段落', () => {
    const web = rendered({ entries: creditLibraries(false) });
    expect(web.items).toBe(10);
    expect(web.parts).toEqual(['credits-libraries']);
    expect(web.texts).not.toContain('Electron');
    expect(web.texts.join('')).not.toContain('LICENSES.chromium.html');
    const desktop = rendered({ entries: creditLibraries(true), note: STR.shell.credits.desktopRuntimeNote });
    expect(desktop.items).toBe(11);
    expect(desktop.parts).toEqual(['credits-libraries', 'credits-libraries-note']);
    expect(desktop.texts.slice(desktop.texts.indexOf('tiny-lru'))).toEqual(['tiny-lru', 'BSD-3-Clause', 'Electron', 'MIT', STR.shell.credits.desktopRuntimeNote]);
    expect(desktop.texts.join('')).toContain('LICENSES.chromium.html');
  });

  it('页面按 desktopShell 决定：清单和说明都只在桌面版出现，字体的清单照旧', () => {
    const panel = codeOf(read('credits-panel.tsx'));
    expect(panel).toContain('import { actions, desktopShell } from');
    expect(panel).toContain('const desktop = desktopShell.value;');
    expect(panel).toContain('entries={creditLibraries(desktop)} note={desktop ? TEXT.desktopRuntimeNote : undefined}');
    expect(panel).toContain('<CreditList part="credits-fonts" title={TEXT.fonts} entries={CREDIT_FONTS} />');
    expect(panel).not.toContain('CREDIT_LIBRARIES');
  });

  it('桌面版的清单更高，许可全文的框相应收短：面板带 credits-desktop 类，类里把框以外的部分占的高度调大', () => {
    const panel = codeOf(read('credits-panel.tsx'));
    expect(panel).toContain("class={desktop ? 'block paper menu credits-panel credits-desktop' : 'block paper menu credits-panel'}");
    const css = readFileSync(join(UI, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(/\.credits-license-text\s*\{[^}]*max-height:\s*max\(220px, calc\(max\(100vh, 720px\) \/ var\(--s\) - var\(--credits-above\)\)\)/.test(css)).toBe(true);
    // 上面有日程纸条时跟着它的下沿走，标题画面上没有纸条，用后备值。这里按后备值加出框以外的部分占的高度
    const aboveOf = (selector: string): number => {
      const m = new RegExp(`${selector}\\s*\\{[^}]*--credits-above:\\s*calc\\(var\\(--strip-bottom, (\\d+)px\\) \\+ (\\d+)px\\)`).exec(css);
      return Number(m?.[1]) + Number(m?.[2]);
    };
    expect(aboveOf('\\.credits-panel')).toBe(700);
    // 多出来的一行清单和一句说明高 62 像素（1920 × 1080 的窗口里量得的）
    expect(aboveOf('\\.credits-panel\\.credits-desktop')).toBe(762);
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
    expect(panel).toContain('title={TEXT.libraries} entries={creditLibraries(desktop)}');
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
    // 桌面版清单下的说明有自己的样式，字号比清单小
    expect(credits).toMatch(/\.credits-note\s*\{[^}]*font-size:\s*16px/);
  });
});
