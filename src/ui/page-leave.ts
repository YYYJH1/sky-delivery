// 游戏自己让页面跳转或重新载入：读档、换经营档、换城、进出挑战、下一关、重试、换语言，都经过这里。
// 跳转之前先在标签页的存储里写一个一次性标记，新页面载入时读到标记就不显示标题画面，并立即删掉它（title.ts）。
// 玩家自己按 F5、从收藏打开网址、在新标签页里打开时没有标记，照常先显示标题画面。
// 存储和页面位置由调用者传入，这里不碰浏览器对象，测试里可以用假的。
// 存储读写出错（例如浏览器禁用了存储）时按没有标记处理，不抛错，也不拦住跳转。
import { STORAGE_NAME } from '../content/edition.ts';

/** 一次性标记在标签页存储里的键。 */
export const TITLE_SKIP_KEY = `${STORAGE_NAME}.skip-title`;

/** 标签页存储用到的三个方法。 */
export interface TabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 页面位置用到的三个方法。 */
export interface PageLocation {
  assign(url: string): void;
  replace(url: string): void;
  reload(): void;
}

/** 跳转用到的两样东西：标签页存储（取不到时为 undefined）和页面位置。 */
export interface LeaveEnv {
  readonly tab: TabStorage | undefined;
  readonly location: PageLocation;
}

/** 写一次性标记。写不进去时什么也不做，新页面照常显示标题画面。 */
export function markTitleSkip(tab: TabStorage | undefined): void {
  try {
    tab?.setItem(TITLE_SKIP_KEY, '1');
  } catch {
    // 存储不可用，按没有标记处理
  }
}

/** 删掉一次性标记，跳转没有发生时用。 */
function clearTitleSkip(tab: TabStorage | undefined): void {
  try {
    tab?.removeItem(TITLE_SKIP_KEY);
  } catch {
    // 存储不可用，没有标记可删
  }
}

/**
 * 新页面载入时读一次性标记：读到返回 true，并立即删掉它，所以只管这一次载入。没有标记返回 false。
 * 读或删出错时返回 false，按没有标记处理。
 */
export function takeTitleSkip(tab: TabStorage | undefined): boolean {
  try {
    if (tab === undefined || tab.getItem(TITLE_SKIP_KEY) === null) return false;
    tab.removeItem(TITLE_SKIP_KEY);
    return true;
  } catch {
    return false;
  }
}

/** 先写标记再跳转。跳转本身抛错时把标记删掉，不留给下一次载入。 */
function leave(env: LeaveEnv, go: () => void): void {
  markTitleSkip(env.tab);
  try {
    go();
  } catch (error) {
    clearTitleSkip(env.tab);
    throw error;
  }
}

/** 跳到另一个网址，浏览器的历史里留下这一页。 */
export function assignPage(env: LeaveEnv, url: URL): void {
  leave(env, () => env.location.assign(url.href));
}

/** 跳到另一个网址，替换历史里的这一页。 */
export function replacePage(env: LeaveEnv, url: URL): void {
  leave(env, () => env.location.replace(url.href));
}

/** 重新载入当前网址。toTitle 为真时不写标记，新页面照常先显示标题画面。 */
export function reloadPage(env: LeaveEnv, toTitle = false): void {
  if (toTitle) env.location.reload();
  else leave(env, () => env.location.reload());
}
