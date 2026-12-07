// 制作人员页的内容：字体和程序库的清单，许可全文的排版。
// 清单里的名称和许可证与随游戏附带的两份说明一致（licenses/third-party_zh.md 和 public/fonts/SOURCES_zh.md），测试逐项核对。
// 许可全文就是那两份 Markdown。这里把它们拆成标题、段落、列表、表格和代码块几种块，页面（credits-panel.tsx）再按块排版。
// 代码块是许可证原文，一个字符也不改。第一份说明开头的段落是写给仓库读者的，页面用 replaceFirstParagraph 换成写给玩家的一段，别的块照旧。
// 纯函数，不碰 DOM。

/** 清单里的一项：名称和许可证的名称。 */
export interface CreditEntry {
  readonly name: string;
  readonly license: string;
}

const OFL = 'SIL Open Font License 1.1';

/** 游戏附带的四种字体。名称是字体的正式名称，许可证都是 OFL。 */
export const CREDIT_FONTS: readonly CreditEntry[] = [
  { name: 'Noto Serif SC', license: OFL },
  { name: 'Fusion Pixel', license: OFL },
  { name: 'Xiaolai', license: OFL },
  { name: 'Noto Sans SC', license: OFL },
];

/** 打进游戏页面的程序库，顺序和第三方许可说明里的表一致：preact、signals、pixi.js 和 pixi.js 带进来的六个包。 */
export const CREDIT_LIBRARIES: readonly CreditEntry[] = [
  { name: 'preact', license: 'MIT' },
  { name: '@preact/signals', license: 'MIT' },
  { name: '@preact/signals-core', license: 'MIT' },
  { name: 'pixi.js', license: 'MIT' },
  { name: '@pixi/colord', license: 'MIT' },
  { name: 'earcut', license: 'ISC' },
  { name: 'eventemitter3', license: 'MIT' },
  { name: 'ismobilejs', license: 'MIT' },
  { name: 'parse-svg-path', license: 'MIT' },
  { name: 'tiny-lru', license: 'BSD-3-Clause' },
];

/** 桌面版带的 Electron 运行时。它不在网页的构建产物里，所以不在 CREDIT_LIBRARIES 里，桌面版的清单在最后多列这一行。 */
export const CREDIT_DESKTOP_RUNTIME: CreditEntry = { name: 'Electron', license: 'MIT' };

/** 程序库的清单：网页版是打进游戏页面的那些库，桌面版在最后多一行 Electron。 */
export function creditLibraries(desktop: boolean): readonly CreditEntry[] {
  return desktop ? [...CREDIT_LIBRARIES, CREDIT_DESKTOP_RUNTIME] : CREDIT_LIBRARIES;
}

/** 许可全文里的一块。 */
export type DocBlock =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'table'; readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: 'code'; readonly text: string };

/** 文档第一行的语言切换：一行 HTML，游戏里不显示。 */
const HTML_LINE = /^<p\b[^>]*>.*<\/p>\s*$/;
const HEADING = /^(#{1,6}) +(.*?)\s*$/;
const LIST_ITEM = /^[-*] +(.*)$/;
const TABLE_SEPARATOR = /^\|[\s:|-]*-[\s:|-]*\|?$/;
const FENCE = '```';

/** 一行表格拆成单元格：去掉两头的竖线，按没有转义的竖线拆开，每格去掉首尾空白。 */
function cellsOf(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim());
}

/** 这一行是不是另一种块的开头，段落到这里结束。 */
function startsBlock(line: string): boolean {
  return line.startsWith(FENCE) || HEADING.test(line) || line.startsWith('|') || LIST_ITEM.test(line) || HTML_LINE.test(line);
}

/**
 * 把一份 Markdown 拆成块：# 标题，段落，- 列表，| 表格 |，``` 代码块。语言切换那一行的 HTML 去掉。
 * 代码块里的内容原样保留，不去缩进，不合并行。只认这几种写法，别的当作段落。
 */
export function parseDocument(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: DocBlock[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    if (line.trim() === '' || HTML_LINE.test(line)) {
      at += 1;
    } else if (line.startsWith(FENCE)) {
      const body: string[] = [];
      at += 1;
      while (at < lines.length && !(lines[at] ?? '').startsWith(FENCE)) {
        body.push(lines[at] ?? '');
        at += 1;
      }
      at += 1;
      blocks.push({ kind: 'code', text: body.join('\n') });
    } else if (HEADING.test(line)) {
      const found = HEADING.exec(line);
      const level = (found?.[1] ?? '#').length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: 'heading', level, text: found?.[2] ?? '' });
      at += 1;
    } else if (line.startsWith('|') && TABLE_SEPARATOR.test((lines[at + 1] ?? '').trim())) {
      const header = cellsOf(line);
      const rows: string[][] = [];
      at += 2;
      while (at < lines.length && (lines[at] ?? '').startsWith('|')) {
        rows.push(cellsOf(lines[at] ?? ''));
        at += 1;
      }
      blocks.push({ kind: 'table', header, rows });
    } else if (LIST_ITEM.test(line)) {
      const items: string[] = [];
      while (at < lines.length) {
        const item = LIST_ITEM.exec(lines[at] ?? '');
        if (item !== null) {
          items.push(item[1] ?? '');
        } else if (/^\s+\S/.test(lines[at] ?? '') && items.length > 0) {
          // 缩进的续行并入上一项
          items[items.length - 1] = `${items[items.length - 1] ?? ''} ${(lines[at] ?? '').trim()}`;
        } else {
          break;
        }
        at += 1;
      }
      blocks.push({ kind: 'list', items });
    } else {
      const body = [line.trim()];
      at += 1;
      while (at < lines.length && (lines[at] ?? '').trim() !== '' && !startsBlock(lines[at] ?? '')) {
        body.push((lines[at] ?? '').trim());
        at += 1;
      }
      blocks.push({ kind: 'paragraph', text: body.join('\n') });
    }
  }
  return blocks;
}

/** 把块里的第一个段落换成 text，别的块原样不动。没有段落时原样返回。返回新数组，不改传进来的块。 */
export function replaceFirstParagraph(blocks: readonly DocBlock[], text: string): DocBlock[] {
  const at = blocks.findIndex((block) => block.kind === 'paragraph');
  return blocks.map((block, i) => (i === at ? { kind: 'paragraph', text } : block));
}

/** 一段行内文字：code 为真的是反引号里的部分。 */
export interface InlinePart {
  readonly text: string;
  readonly code: boolean;
}

/** 行内的写法：反引号里的是代码，<https://…> 去掉尖括号只留网址。别的原样保留，包括邮箱外面的尖括号。 */
export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const plain = (piece: string): void => {
    const shown = piece.replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
    if (shown !== '') parts.push({ text: shown, code: false });
  };
  let last = 0;
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    const from = match.index;
    plain(text.slice(last, from));
    parts.push({ text: match[1] ?? '', code: true });
    last = from + match[0].length;
  }
  plain(text.slice(last));
  return parts;
}

/** 表格单元格里的换行：<br> 分成几行。 */
export function cellLines(cell: string): string[] {
  return cell.split(/<br\s*\/?>/i);
}
