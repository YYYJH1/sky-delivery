// 桌面版和网页版在界面上的差别：存档页的提示怎么写，标题画面的「退出」怎么收尾。
// 桌面版是外壳在页面里放了 window.skyDesktop（game.ts 里的 SkyDesktop），网页里没有它。
// 这里不碰 DOM，外壳和存档的动作都由调用者传入，测试里可以用假的。
import { STORAGE_NAME } from '../content/edition.ts';
import { STR } from '../content/strings.ts';
import type { TabStorage } from './page-leave.ts';

/** 退出要用到的外壳方法：外壳先把在途的存档写完，再关闭程序。 */
export interface DesktopQuitter {
  quit(): Promise<void>;
}

/** 换窗口时带过来的：游戏是停着还是走着，几倍速。 */
export interface Resume {
  readonly paused: boolean;
  readonly speed: 1 | 2 | 3;
}

/** 这个窗口开成什么样，外壳写在 window.skyDesktop.view 里。 */
export interface DesktopView {
  /** 贴在屏幕底边的窄条。 */
  readonly docked: boolean;
  /** 不为空时，这个窗口是从另一种换过来的，直接接着玩。刚打开程序时为空。 */
  readonly resume: { readonly paused: boolean; readonly speed: number } | null;
}

/** 换过来的窗口第一次载入时记下的标记在标签页存储里的键。 */
export const RESUMED_KEY = `${STORAGE_NAME}.resumed`;

/**
 * 换窗口带过来的状态，每个窗口只用一次。外壳写的 view 在整个窗口里不变，换语言、读档会重新载入页面，
 * 那时不能再按它跳过标题画面、改暂停。用过没有记在标签页的存储里，新窗口的存储是空的。
 */
export function takeResume(view: DesktopView | undefined, tab: TabStorage | undefined): Resume | null {
  const resume = view?.resume ?? null;
  if (resume === null) return null;
  try {
    if (tab !== undefined) {
      if (tab.getItem(RESUMED_KEY) !== null) return null;
      tab.setItem(RESUMED_KEY, '1');
    }
  } catch {
    // 存储不可用，按没有用过处理
  }
  return { paused: resume.paused, speed: resume.speed === 2 || resume.speed === 3 ? resume.speed : 1 };
}

/** 存档页底部的提示。桌面版的存档是这台电脑上的文件，网页版的存档在这个浏览器里。 */
export function storageHint(desktop: boolean): string {
  return desktop ? STR.savePanel.storageHintDesktop : STR.savePanel.storageHint;
}

/** 退出的结果：quit 是已经请外壳关闭，unsaved 是存档没写成所以没退出，web 是网页里没有外壳。 */
export type QuitOutcome = 'quit' | 'unsaved' | 'web';

/**
 * 标题画面的「退出」：先收尾存档，存好了才请外壳关闭程序。
 * saveAll 写完还没写的存档，写成功返回 true。写失败时不退出，玩家还在标题画面上，可以再试或者先导出存档。
 * 网页里没有外壳（desktop 为 undefined），什么也不做。
 */
export async function quitDesktop(desktop: DesktopQuitter | undefined, saveAll: () => Promise<boolean>): Promise<QuitOutcome> {
  if (desktop === undefined) return 'web';
  if (!(await saveAll())) return 'unsaved';
  await desktop.quit();
  return 'quit';
}
