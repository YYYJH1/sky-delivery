// 同一个浏览器里只让一个页面运行和写存档，靠 Web Locks。
// 第一个页面拿到锁并一直持有到页面关闭，别的页面没有拿到就显示提示并停止运行。
// 锁管理器由调用方传入（真实的是 navigator.locks），测试里传一个假的。
import { STORAGE_NAME } from '../content/edition.ts';

/** navigator.locks 里用到的那一个方法。 */
export interface LockManagerLike {
  request(name: string, options: { ifAvailable: true }, callback: (lock: object | null) => Promise<unknown> | undefined): Promise<unknown>;
}

export const RUN_LOCK_NAME = `${STORAGE_NAME}.run`;

/**
 * 桌面版最多等多久，毫秒。桌面版只开一个窗口，换成窄条或者换回来时旧窗口先关，新页面才载入，
 * 可旧页面的锁要等它的进程收拾完才放出来，在有的机器上比新页面载入还慢。等一会儿就能拿到。
 */
export const RUN_LOCK_WAIT_MS = 10_000;
/** 等的时候隔多久再问一次。 */
export const RUN_LOCK_RETRY_MS = 50;

/**
 * 申请运行权的结果。
 *   granted      拿到了，一直持有到页面关闭
 *   taken        已经有别的页面拿着，这个页面不能运行
 *   unsupported  浏览器没有 Web Locks，或者申请出了错，没有办法限制，按拿到处理
 */
export type RunLock = 'granted' | 'taken' | 'unsupported';

function tryRunLock(locks: LockManagerLike | undefined): Promise<RunLock> {
  if (locks === undefined) return Promise.resolve('unsupported');
  return new Promise<RunLock>((resolve) => {
    try {
      locks
        .request(RUN_LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (lock === null) {
            resolve('taken');
            return undefined;
          }
          resolve('granted');
          // 回调返回的承诺一直不结束，锁就一直持有，直到页面关闭
          return new Promise<never>(() => undefined);
        })
        .catch(() => resolve('unsupported'));
    } catch {
      resolve('unsupported');
    }
  });
}

/**
 * 申请运行权。给了 pause（停这么多毫秒）时，被别的页面拿着就停一会儿再问，等满 RUN_LOCK_WAIT_MS 还拿不到才算 taken。
 * 不给 pause 时只问一次，马上回答。
 */
export async function acquireRunLock(locks: LockManagerLike | undefined, pause?: (ms: number) => Promise<void>): Promise<RunLock> {
  for (let waited = 0; ; waited += RUN_LOCK_RETRY_MS) {
    const lock = await tryRunLock(locks);
    if (lock !== 'taken' || pause === undefined || waited >= RUN_LOCK_WAIT_MS) return lock;
    await pause(RUN_LOCK_RETRY_MS);
  }
}
