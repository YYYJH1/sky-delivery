// 桌面版的存储：存档由桌面外壳写成用户数据目录里的文件，每个键一个文件。
// 和 local-storage.ts 一样，这个文件不碰全局对象：外壳放在 window 上的存档接口由调用方传进来，测试里传一个假的。
// 外壳那边先写临时文件再改名覆盖，所以 set 是原子的：返回之前，读到的要么是写之前的完整旧值，要么是写之后的完整新值。
import { StoreError } from './store.ts';
import type { KeyValueStore } from './store.ts';

/** 桌面外壳提供的存档读写，window.skyDesktop 里的这四个方法。键和值都是字符串。 */
export interface DesktopSaveBridge {
  /** 读一个键。没有这个键时返回 null。 */
  readSave(key: string): Promise<string | null>;
  /** 写一个键，原子的。 */
  writeSave(key: string, value: string): Promise<void>;
  /** 删一个键。没有这个键时什么也不做。 */
  removeSave(key: string): Promise<void>;
  /** 列出以 prefix 开头的全部键。 */
  listSaves(prefix?: string): Promise<string[]>;
}

/** 磁盘写满时，外壳传回来的错误信息里带着系统的错误码。 */
const OUT_OF_SPACE = /ENOSPC|EDQUOT|no space left|not enough space|disk full/i;

function wrap(error: unknown, what: string): StoreError {
  if (error instanceof StoreError) return error;
  const why = error instanceof Error ? error.message : String(error);
  return new StoreError(OUT_OF_SPACE.test(why) ? 'quota' : 'unavailable', `${what} failed: ${why}`, { cause: error });
}

export class DesktopStore implements KeyValueStore {
  private readonly bridge: DesktopSaveBridge;

  constructor(bridge: DesktopSaveBridge) {
    this.bridge = bridge;
  }

  async get(key: string): Promise<string | null> {
    try {
      const value = await this.bridge.readSave(key);
      return typeof value === 'string' ? value : null;
    } catch (error) {
      throw wrap(error, `reading ${key}`);
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      await this.bridge.writeSave(key, value);
    } catch (error) {
      throw wrap(error, `writing ${key}`);
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await this.bridge.removeSave(key);
    } catch (error) {
      throw wrap(error, `removing ${key}`);
    }
  }

  async keys(prefix = ''): Promise<string[]> {
    try {
      const all = await this.bridge.listSaves(prefix);
      return Array.isArray(all) ? all.filter((key): key is string => typeof key === 'string' && key.startsWith(prefix)).sort() : [];
    } catch (error) {
      throw wrap(error, 'listing keys');
    }
  }
}
