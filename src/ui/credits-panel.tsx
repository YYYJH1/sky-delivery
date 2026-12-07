// 制作人员页：制作、字体、程序库的清单，和可以展开、滚动查看的许可全文。
// 沿用设置页的纸样式，从标题画面和结局纸条都能打开，右上角有「关闭」，Esc 也能关。
// 只用键盘也能用：打开时焦点在「查看许可全文」上，回车展开，Tab 到许可全文的框里，用方向键、翻页键和 Home、End 滚动。
// 许可全文是两份随游戏附带的说明（credits-text.ts），按块排版（credits.ts）。许可证原文放在代码块里，原样显示。
// 第一份说明开头的段落写给仓库的读者，页面里换成写给玩家的一段。桌面版的程序库清单多一行 Electron，清单下有一句说明，网页版没有。
// 部件只读 state.ts 里的界面状态，点击交给 actions。文字全部取自词表。
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { STR } from '../content/strings.zh.ts';
import { CREDIT_FONTS, cellLines, creditLibraries, inlineParts, parseDocument, replaceFirstParagraph } from './credits.ts';
import type { CreditEntry, DocBlock } from './credits.ts';
import { FONT_SOURCES_TEXT, THIRD_PARTY_TEXT } from './credits-text.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, desktopShell } from './state.ts';

const TEXT = STR.shell.credits;

/** 两份说明按块拆好，载入页面时排一次就够。第一份说明开头的段落换成写给玩家的一段。 */
const DOCUMENTS: readonly (readonly DocBlock[])[] = [replaceFirstParagraph(parseDocument(THIRD_PARTY_TEXT), TEXT.licenseIntro), parseDocument(FONT_SOURCES_TEXT)];

/** 清单：每项一行，左边是名称，右边是许可证。note 给出时写在清单下面。 */
export function CreditList({ part, title, entries, note }: { part: string; title: string; entries: readonly CreditEntry[]; note?: string }) {
  return (
    <section class="credits-section" data-part={part}>
      <h3>{title}</h3>
      <ul class="credits-list">
        {entries.map(({ name, license }) => (
          <li key={name}>
            <span class="credits-name">{name}</span>
            <span class="credits-kind">{license}</span>
          </li>
        ))}
      </ul>
      {note === undefined ? null : <p class="credits-note" data-part={`${part}-note`}>{note}</p>}
    </section>
  );
}

/** 一段行内文字：反引号里的用等宽字。 */
function Inline({ text }: { text: string }) {
  return <>{inlineParts(text).map((part, i) => (part.code ? <code key={i}>{part.text}</code> : part.text))}</>;
}

/** 许可全文里的一块。表格每一行排成一小条：第一格是名称，其余各格写「列名　内容」，窄的框里也放得下。 */
function DocBlockView({ block }: { block: DocBlock }) {
  switch (block.kind) {
    case 'heading':
      return (
        <div class={`credits-doc-heading level-${block.level}`} role="heading" aria-level={Math.min(block.level + 3, 6)}>
          <Inline text={block.text} />
        </div>
      );
    case 'paragraph':
      return <p class="credits-doc-text"><Inline text={block.text} /></p>;
    case 'list':
      return <ul class="credits-doc-list">{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>;
    case 'table':
      return (
        <div class="credits-doc-records">
          {block.rows.map((row, i) => (
            <div class="credits-doc-record" key={i}>
              <div class="credits-doc-record-name"><Inline text={row[0] ?? ''} /></div>
              {row.slice(1).map((cell, j) => (
                <div class="credits-doc-record-line" key={j}>
                  <span class="credits-doc-record-key">{block.header[j + 1] ?? ''}</span>
                  <span class="credits-doc-record-value">
                    {cellLines(cell).map((line, k) => <div key={k}><Inline text={line} /></div>)}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      );
    case 'code':
      return <pre class="credits-doc-code">{block.text}</pre>;
  }
}

/**
 * 许可全文的框：自己滚动，能拿到键盘焦点，方向键、翻页键、Home、End 和空格都由它处理。
 * 这些键不再传给游戏的按键处理（空格是暂停，数字是速度），只有 Esc 照常传上去关闭制作人员页。
 */
function LicenseText() {
  return (
    <div class="credits-license-text" id="credits-license" data-part="credits-license" role="region" aria-label={TEXT.licenses} tabIndex={0}
      onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}>
      {DOCUMENTS.map((blocks, i) => (
        <div class="credits-doc" key={i}>
          {i > 0 ? <hr class="credits-doc-rule" /> : null}
          {blocks.map((block, j) => <DocBlockView block={block} key={j} />)}
        </div>
      ))}
    </div>
  );
}

export function CreditsPanel() {
  const desktop = desktopShell.value;
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => toggle.current?.focus(), []);
  return (
    <div class="menu-corner credits-corner">
      <Sheet kind="strip" seed={123} class={desktop ? 'block paper menu credits-panel credits-desktop' : 'block paper menu credits-panel'} part="credits-panel"
        attrs={{ role: 'region', 'aria-labelledby': 'credits-title' }}>
        <div class="panel-heading menu-heading">
          <strong id="credits-title">{TEXT.title}</strong>
          <PanelClose part="credits-close" onClose={actions.closeCredits} inline />
        </div>
        <div class="credits-body">
          <section class="credits-section" data-part="credits-make">
            <h3>{TEXT.make}</h3>
            <p class="credits-author" data-part="credits-author">{TEXT.author}</p>
          </section>
          <CreditList part="credits-fonts" title={TEXT.fonts} entries={CREDIT_FONTS} />
          <CreditList part="credits-libraries" title={TEXT.libraries} entries={creditLibraries(desktop)} note={desktop ? TEXT.desktopRuntimeNote : undefined} />
          <section class="credits-section" data-part="credits-licenses">
            <h3>{TEXT.licenses}</h3>
            <button type="button" class="business-action credits-toggle" data-part="credits-toggle" ref={toggle}
              aria-expanded={expanded} aria-controls="credits-license" onClick={() => setExpanded(!expanded)}>
              {expanded ? TEXT.hideLicenses : TEXT.showLicenses}
            </button>
            {expanded ? <LicenseText /> : null}
          </section>
        </div>
      </Sheet>
    </div>
  );
}
