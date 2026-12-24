// 试玩版的结束页。最后一次日结的小票收起之后，压暗的静止地图上写「试玩结束」、一张小票、两句话和几个只有文字的按钮。
// 按钮列下面一行说明选中的按钮做什么，鼠标移到别的按钮上，这一行跟着换。
// 版式沿用标题画面（title-screen.tsx），按钮列和它的键盘操作与标题画面共用（title-menu.tsx）。
// 从这里打开的存档面板开着时，整页的内容藏起来，按钮也不响应，面板关上之后恢复，选中的按钮重新拿到键盘焦点。
// 部件只读 state.ts 里的界面状态，点击交给 actions。文字全部取自词表。
import { useLayoutEffect } from 'preact/hooks';
import { STR } from '../content/strings.ts';
import { FIRST_SHIFT_ID } from './challenge-mode.ts';
import { starsText } from './note.ts';
import { Sheet, Stars } from './sheets.tsx';
import { actions, demoEnd, savePanel } from './state.ts';
import { TitleButton, useTitleMenu } from './title-menu.tsx';
import type { MenuItem } from './title-menu.tsx';

export function DemoEndScreen() {
  const view = demoEnd.value;
  // 存档面板开着时，整页的内容藏起来，按钮也不响应
  const covered = savePanel.value !== null;
  const { hints } = STR.demo.end;
  const items: readonly MenuItem[] = [
    { part: 'demo-end-lunch', text: STR.challenge.lunch.title, hint: hints.lunch, run: () => actions.openLunch() },
    { part: 'demo-end-first-shift', text: STR.challenge.stages['first-shift'].title, hint: hints.firstShift, run: () => actions.openChallenge(FIRST_SHIFT_ID) },
    { part: 'demo-end-export', text: STR.demo.end.exportCode, hint: hints.exportCode, run: () => actions.demoExport() },
    { part: 'demo-end-new-game', text: STR.shell.title.newGame, hint: hints.newGame, run: () => actions.demoNewGame() },
    { part: 'demo-end-title', text: STR.shell.menu.backToTitle, hint: hints.title, run: () => actions.backToTitle() },
  ];
  const menu = useTitleMenu(items, covered);
  const { index, root, buttons, onKeyDown } = menu;

  // 画面出现时，以及存档面板关上之后，选中的按钮拿到键盘焦点，回车直接点它
  useLayoutEffect(() => {
    if (!covered) buttons.current[index]?.focus({ preventScroll: true });
  }, [covered]);

  if (view === null) return null;
  return (
    <div class={covered ? 'title-layer covered' : 'title-layer'} data-part="demo-end" data-covered={String(covered)} tabIndex={-1} ref={root}
      onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      <div class="title-dim" aria-hidden="true" />
      <div class="title-stage">
        <h1 class="title-name demo-end-name" data-part="demo-end-name">{STR.demo.end.title}</h1>
        <Sheet kind="slip" seed={122} depth={4} class="block slip receipt title-receipt" part="demo-end-receipt">
          <span class="px-row">{view.days}</span>
          <span class="px-row">{view.orders}</span>
          <span class="px-row">{view.onTime}</span>
          {view.districts.map((district) => (
            <span key={district.name} class="px-row demo-end-district">
              <span>{district.name}</span>
              <span><Stars filled={district.star} label={starsText(district.star)} /></span>
            </span>
          ))}
        </Sheet>
        <div class="demo-end-notes" data-part="demo-end-notes">
          <p>{STR.demo.end.fullGame}</p>
          <p>{STR.demo.end.keep}</p>
        </div>
        <nav class="title-menu" aria-label={STR.demo.end.title}>
          {items.map((item, i) => <TitleButton key={item.part} menu={menu} index={i} disabled={covered} />)}
        </nav>
        <p class="demo-end-hint" data-part="demo-end-hint">{items[index]?.hint}</p>
      </div>
    </div>
  );
}
