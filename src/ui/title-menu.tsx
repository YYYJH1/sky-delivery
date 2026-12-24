// 标题画面和试玩版结束页共用的一列按钮。按钮是文字本身，选中的一项下面画一道手写的下划线，一开始选中第一个。
// 上下方向键和 Home、End 移动选中，鼠标经过和拿到焦点也选中，回车点选中的按钮。画面被面板盖着时按钮不响应。
// 装按钮的 nav 由各画面自己写。画面出现时和面板关上之后把焦点交给选中的按钮，也由各画面做。
import { useRef, useState } from 'preact/hooks';
import { MarkUnderline } from './sheets.tsx';
import { nextTitleIndex } from './title.ts';

export interface MenuItem {
  /** 测试用的 data-part。 */
  readonly part: string;
  readonly text: string;
  /** 说明这个按钮做什么的一句话，画面自己决定写在哪里。标题画面不写。 */
  readonly hint?: string;
  readonly run: () => void;
}

/** 按钮列现在的状态。root 和 onKeyDown 接在画面最外层的节点上，buttons 是各按钮的节点。 */
export function useTitleMenu(items: readonly MenuItem[], covered: boolean) {
  const [chosen, setChosen] = useState(0);
  const index = Math.min(chosen, items.length - 1);
  const root = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function choose(next: number): void {
    if (covered) return;
    setChosen(next);
    buttons.current[next]?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (covered || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = nextTitleIndex(index, event.key, items.length);
    if (next !== null) {
      event.preventDefault();
      choose(next);
    } else if (event.key === 'Enter' && event.target === root.current) {
      // 焦点在画面上而不在按钮上时（点过空白处），回车点选中的按钮。焦点在按钮上时，浏览器自己会点它
      event.preventDefault();
      items[index]?.run();
    }
  }

  return { items, index, root, buttons, choose, setChosen, onKeyDown };
}

/** 按钮列里的第 index 个按钮。 */
export function TitleButton({ menu, index, disabled }: {
  menu: ReturnType<typeof useTitleMenu>;
  index: number;
  disabled: boolean;
}) {
  const item = menu.items[index];
  if (item === undefined) return null;
  const on = index === menu.index;
  return (
    <button type="button" class={on ? 'title-button on' : 'title-button'} data-part={item.part}
      disabled={disabled} aria-current={on ? 'true' : undefined}
      ref={(element: HTMLButtonElement | null) => { menu.buttons.current[index] = element; }}
      onPointerEnter={() => menu.choose(index)} onFocus={() => { if (!disabled) menu.setChosen(index); }} onClick={() => item.run()}>
      <span class="title-label">
        {item.text}
        {on ? <MarkUnderline seed={130 + index} /> : null}
      </span>
    </button>
  );
}
