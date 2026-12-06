// 假的标签页存储和页面位置，给「跳过标题画面的一次性标记」的测试用。
import { TITLE_SKIP_KEY } from '../src/ui/page-leave.ts';
import type { PageLocation, TabStorage } from '../src/ui/page-leave.ts';

/** 内存里的标签页存储。把 failGet、failSet、failRemove 设成 true，对应的方法就抛错，模拟浏览器禁用了存储。 */
export class FakeTab implements TabStorage {
  readonly items = new Map<string, string>();
  failGet = false;
  failSet = false;
  failRemove = false;

  getItem(key: string): string | null {
    if (this.failGet) throw new Error('storage blocked');
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failSet) throw new Error('storage blocked');
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failRemove) throw new Error('storage blocked');
    this.items.delete(key);
  }

  /** 标记现在在不在，不经过会抛错的方法。 */
  get marked(): boolean {
    return this.items.has(TITLE_SKIP_KEY);
  }
}

/** 一次页面跳转：怎么跳、跳到哪里，以及调用时标记写了没有。 */
export interface Visit {
  readonly how: 'assign' | 'replace' | 'reload';
  readonly url: string | null;
  readonly marked: boolean;
}

/** 假的页面位置：每次被调用都记下一笔，throws 为真时跳转本身抛错。 */
export function fakeLocation(tab: FakeTab, visits: Visit[], throws = false): PageLocation {
  const visit = (how: Visit['how'], url: string | null): void => {
    visits.push({ how, url, marked: tab.marked });
    if (throws) throw new Error('navigation refused');
  };
  return {
    assign: (url) => visit('assign', url),
    replace: (url) => visit('replace', url),
    reload: () => visit('reload', null),
  };
}
