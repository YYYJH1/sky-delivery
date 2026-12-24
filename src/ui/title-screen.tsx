// 标题画面：压暗的静止地图上，游戏名、一张小票、几个只有文字的按钮。试玩版的游戏名下面多一行版本标记。
// 游戏名按地图片区名的写法（宋体粗体，字距拉开，纸白描边，不加底板，水平放置）。小票沿用左上角小票的画法和点阵字。
// 按钮是文字本身，选中的一项下面画一道手写的下划线。回车点选中的按钮，上下方向键移动选中，一开始选中第一个。
// 从标题画面打开的设置页、地图面板、新开一局面板和制作人员页开着时，游戏名、小票和按钮都藏起来（按钮也不响应），只留压暗的地图和面板。
// 面板关上之后它们恢复，选中的按钮重新拿到键盘焦点。
// 最后一个按钮「退出」只在桌面版有（desktopShell），网页版的按钮不变。
// 按钮列和它的键盘操作与试玩版结束页共用（title-menu.tsx）。
// 部件只读 state.ts 里的界面状态，点击交给 actions。文字全部取自词表。
import { useLayoutEffect } from 'preact/hooks';
import { DEMO } from '../content/edition.ts';
import { STR } from '../content/strings.ts';
import { Sheet } from './sheets.tsx';
import { actions, creditsOpen, desktopShell, mapPickerOpen, savePanel, settingsOpen, titleView } from './state.ts';
import { TitleButton, useTitleMenu } from './title-menu.tsx';
import { titleButtonText, titleButtons, titleCovered } from './title.ts';
import type { TitleButtonId } from './title.ts';

/** 测试用的 data-part。 */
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
  const menu = useTitleMenu(ids.map((id) => ({ part: PARTS[id], text: titleButtonText(id), run: () => run(id) })), covered);
  const { index, root, buttons, onKeyDown } = menu;

  // 画面出现时，以及面板关上之后，选中的按钮拿到键盘焦点，回车直接点它
  useLayoutEffect(() => {
    if (!covered) buttons.current[index]?.focus({ preventScroll: true });
  }, [covered]);

  return (
    <div class={covered ? 'title-layer covered' : 'title-layer'} data-part="title-screen" data-covered={String(covered)} tabIndex={-1} ref={root}
      onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      <div class="title-dim" aria-hidden="true" />
      <div class="title-stage">
        <h1 class="title-name" data-part="title-name">{STR.shell.title.name}</h1>
        {DEMO ? <div class="title-edition" data-part="title-edition">{STR.demo.mark}</div> : null}
        <Sheet kind="slip" seed={121} depth={4} class="block slip receipt title-receipt" part="title-receipt">
          {view.lines.map((line, i) => <span key={i} class="px-row">{line}</span>)}
        </Sheet>
        <nav class="title-menu" aria-label={STR.shell.title.name}>
          {ids.map((id, i) => <TitleButton key={id} menu={menu} index={i} disabled={covered} />)}
        </nav>
      </div>
    </div>
  );
}
