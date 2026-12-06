// 标题画面：压暗的静止地图上，游戏名、一张小票、几个只有文字的按钮。
// 游戏名按地图片区名的写法（宋体粗体，字距拉开，纸白描边，不加底板，水平放置）。小票沿用左上角小票的画法和点阵字。
// 按钮是文字本身，选中的一项下面画一道手写的下划线。回车点选中的按钮，上下方向键移动选中，一开始选中第一个。
// 从标题画面打开的设置页、地图面板、新开一局面板和制作人员页开着时，游戏名、小票和按钮都藏起来（按钮也不响应），只留压暗的地图和面板。
// 面板关上之后它们恢复，选中的按钮重新拿到键盘焦点。
// 最后一个按钮「退出」只在桌面版有（desktopShell），网页版的按钮不变。
// 部件只读 state.ts 里的界面状态，点击交给 actions。文字全部取自词表。
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { STR } from '../content/strings.zh.ts';
import { MarkUnderline, Sheet } from './sheets.tsx';
import { actions, creditsOpen, desktopShell, mapPickerOpen, savePanel, settingsOpen, titleView } from './state.ts';
import { nextTitleIndex, titleButtonText, titleButtons, titleCovered } from './title.ts';
import type { TitleButtonId } from './title.ts';

/** 截图脚本和测试用的 data-part。 */
const PARTS: Readonly<Record<TitleButtonId, string>> = {
  resume: 'title-resume',
  start: 'title-start',
  newGame: 'title-new-game',
  maps: 'title-maps',
  settings: 'title-settings',
  credits: 'title-credits',
  quit: 'title-quit',
};

function run(id: TitleButtonId): void {
  if (id === 'resume' || id === 'start') actions.titleEnter();
  else if (id === 'newGame') actions.titleNewGame();
  else if (id === 'maps') actions.titleMaps();
  else if (id === 'settings') actions.openSettings();
  else if (id === 'credits') actions.openCredits();
  else actions.titleQuit();
}

export function TitleScreen() {
  const view = titleView.value;
  const ids = titleButtons(view.hasCareer, desktopShell.value);
  // 设置页、地图面板、新开一局面板、制作人员页开着时，游戏名、小票和按钮藏起来，按钮也不响应
  const covered = titleCovered({ settings: settingsOpen.value, maps: mapPickerOpen.value, saves: savePanel.value !== null, credits: creditsOpen.value });
  const [chosen, setChosen] = useState(0);
  const index = Math.min(chosen, ids.length - 1);
  const root = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  // 画面出现时，以及面板关上之后，选中的按钮拿到键盘焦点，回车直接点它
  useLayoutEffect(() => {
    if (!covered) buttons.current[index]?.focus({ preventScroll: true });
  }, [covered]);

  function choose(next: number): void {
    if (covered) return;
    setChosen(next);
    buttons.current[next]?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (covered || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = nextTitleIndex(index, event.key, ids.length);
    if (next !== null) {
      event.preventDefault();
      choose(next);
    } else if (event.key === 'Enter' && event.target === root.current) {
      // 焦点在画面上而不在按钮上时（点过空白处），回车点选中的按钮。焦点在按钮上时，浏览器自己会点它
      event.preventDefault();
      const id = ids[index];
      if (id !== undefined) run(id);
    }
  }

  return (
    <div class={covered ? 'title-layer covered' : 'title-layer'} data-part="title-screen" data-covered={String(covered)} tabIndex={-1} ref={root}
      onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      <div class="title-dim" aria-hidden="true" />
      <div class="title-stage">
        <h1 class="title-name" data-part="title-name">{STR.shell.title.name}</h1>
        <Sheet kind="slip" seed={121} depth={4} class="block slip receipt title-receipt" part="title-receipt">
          {view.lines.map((line, i) => <span key={i} class="px-row">{line}</span>)}
        </Sheet>
        <nav class="title-menu" aria-label={STR.shell.title.name}>
          {ids.map((id, i) => (
            <button key={id} type="button" class={i === index ? 'title-button on' : 'title-button'} data-part={PARTS[id]}
              disabled={covered} aria-current={i === index ? 'true' : undefined}
              ref={(element: HTMLButtonElement | null) => { buttons.current[i] = element; }}
              onPointerEnter={() => choose(i)} onFocus={() => { if (!covered) setChosen(i); }} onClick={() => run(id)}>
              <span class="title-label">
                {titleButtonText(id)}
                {i === index ? <MarkUnderline seed={130 + i} /> : null}
              </span>
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
