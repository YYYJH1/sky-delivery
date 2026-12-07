// 站长手册：菜单里的小册子。十二项目标，每项一行，左边是目标，右边是达成的游戏日，没达成的写最好的一次，达成的一项盖一个章。
// 上面是已达成的项数和三种屋顶装饰各自解锁了没有。沿用设置页的纸样式，右上角有「关闭」，Esc 也能关。
// 只用键盘也能用：从菜单里 Tab 到「站长手册」回车打开，焦点落在清单上，方向键、翻页键、Home 和 End 滚动，Esc 或 Tab 到「关闭」回车收起，
// 收起之后焦点回到菜单里的「站长手册」。
// 部件只读 state.ts 里的界面状态和算好的内容（handbook.ts），点击交给 actions。文字全部取自词表。
import { useLayoutEffect, useRef } from 'preact/hooks';
import { STR } from '../content/strings.zh.ts';
import type { HandbookView } from './handbook.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions } from './state.ts';

const TEXT = STR.handbook;

/** 达成的一项盖的章：两圈线，中间一个字样。章是图形，读屏看不到，所以另有一句看不见的文字。 */
function Stamp() {
  return (
    <>
      <svg class="handbook-stamp" viewBox="0 0 52 52" aria-hidden="true" data-part="handbook-stamp">
        <circle cx="26" cy="26" r="23" />
        <circle cx="26" cy="26" r="19.5" />
        <text x="26" y="32">{TEXT.stamp}</text>
      </svg>
      <span class="sr">{TEXT.stamp}</span>
    </>
  );
}

export function HandbookPanel({ view }: { view: HandbookView }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => body.current?.focus(), []);
  return (
    <div class="menu-corner handbook-corner">
      <Sheet kind="strip" seed={124} class="block paper menu handbook-panel" part="handbook-panel"
        attrs={{ role: 'region', 'aria-labelledby': 'handbook-title' }}>
        <div class="panel-heading menu-heading">
          <strong id="handbook-title">{view.title}</strong>
          <PanelClose part="handbook-close" label={TEXT.close} onClose={actions.closeHandbook} inline />
        </div>
        <div class="handbook-body" data-part="handbook-body" ref={body} tabIndex={0} role="region" aria-label={view.title}
          onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}>
          <p class="handbook-progress" data-part="handbook-progress">{view.progress}</p>
          <section class="handbook-rewards" data-part="handbook-rewards">
            <p class="handbook-reward-line">{view.rewardLine}</p>
            <ul class="handbook-reward-list">
              {view.rewards.map((reward) => (
                <li key={reward.id} class={reward.unlocked ? 'unlocked' : ''} data-part={`handbook-reward-${reward.id}`} data-unlocked={reward.unlocked ? 'true' : 'false'}>
                  {reward.text}
                </li>
              ))}
            </ul>
          </section>
          <ol class="handbook-list" data-part="handbook-list">
            {view.rows.map((row) => (
              <li key={row.id} class={row.done ? 'handbook-row done' : 'handbook-row'} data-part={`handbook-row-${row.id}`} data-done={row.done ? 'true' : 'false'}>
                <span class="handbook-goal" data-part={`handbook-goal-${row.id}`}>{row.text}</span>
                <span class="handbook-status" data-part={`handbook-status-${row.id}`}>{row.status}</span>
                {row.done ? <Stamp /> : null}
              </li>
            ))}
          </ol>
        </div>
      </Sheet>
    </div>
  );
}
