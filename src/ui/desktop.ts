// 桌面版和网页版在界面上的差别：存档页的提示怎么写，标题画面的「退出」怎么收尾。
// 桌面版是外壳在页面里放了 window.skyDesktop（game.ts 里的 SkyDesktop），网页里没有它。
// 这里不碰 DOM，外壳和存档的动作都由调用者传入，测试里可以用假的。
import { STR } from '../content/strings.zh.ts';

/** 退出要用到的外壳方法：外壳先把在途的存档写完，再关闭程序。 */
export interface DesktopQuitter {
  quit(): Promise<void>;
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
