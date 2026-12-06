// 人物换地方时走过去：从原来画的位置沿直线走到新位置，用 WALK_MS 毫秒。
// 时间由调用者传进来，用的是墙上时间，所以和游戏速度、暂停都没有关系。只改画法，不读也不改游戏状态。
// 纯函数和一个小的记录器，不碰 Pixi 和 DOM，不读系统时钟，测试可以直接调用。
import { clamp, lerp } from './geometry.ts';
import type { Vec } from './geometry.ts';

/** 走完一段路用多久，毫秒。 */
export const WALK_MS = 1500;

/** 两个位置相差不到这么多画板像素时算同一个位置，不算在走路。 */
const SAME_SPOT = 0.01;

/** 从 from 走向 to，走了 elapsedMs 毫秒时的位置。走完或者超过之后就是 to。沿直线，匀速。 */
export function walkAt(from: Vec, to: Vec, elapsedMs: number, durationMs = WALK_MS): Vec {
  const t = durationMs <= 0 ? 1 : clamp(elapsedMs / durationMs, 0, 1);
  return t >= 1 ? { x: to.x, y: to.y } : { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) };
}

interface Walk {
  /** 这个人物现在站的地方是哪里：站点编号、店编号之类，换了就算换地方。 */
  place: string;
  /** 这一段路的起点和开始的时间。 */
  from: Vec;
  startMs: number;
  /** 上一帧画在哪里，换地方时从这里出发。 */
  shown: Vec;
  /** 上一帧还在路上。 */
  walking: boolean;
}

/**
 * 记着每个人物上一帧画在哪里。人物的「地方」不变时，画在这一帧算出来的位置上，镜头缩放时位置跟着屋顶和店走。
 * 「地方」变了，就从上一帧画的位置走向新位置。第一次出现的人物直接站在位置上，不走过来。
 * 用法：每帧先 begin，再对每个要画的人物调用 place，最后 end。这一帧没画的人物被忘掉，下次出现时直接站在位置上。
 */
export class Walkers {
  private readonly walks = new Map<string, Walk>();
  private readonly seen = new Set<string>();

  /** 一帧开始。 */
  begin(): void {
    this.seen.clear();
  }

  /**
   * 人物 id 这一帧该画在哪里。place 是它现在站的地方，target 是那里的位置，nowMs 是墙上时间。
   * 换了地方，起点是它上一帧画的位置，走的时间从 nowMs 起算。走的途中又换了地方，就从当时画的位置重新起步。
   */
  place(id: string, place: string, target: Vec, nowMs: number): Vec {
    this.seen.add(id);
    const walk = this.walks.get(id);
    if (walk === undefined) {
      this.walks.set(id, { place, from: target, startMs: Number.NEGATIVE_INFINITY, shown: target, walking: false });
      return target;
    }
    if (walk.place !== place) {
      walk.place = place;
      walk.from = walk.shown;
      walk.startMs = nowMs;
    }
    const at = walkAt(walk.from, target, nowMs - walk.startMs);
    walk.shown = at;
    walk.walking = nowMs - walk.startMs < WALK_MS && Math.abs(target.x - walk.from.x) + Math.abs(target.y - walk.from.y) > SAME_SPOT;
    return at;
  }

  /** 一帧结束：这一帧没画的人物忘掉。 */
  end(): void {
    for (const id of [...this.walks.keys()]) if (!this.seen.has(id)) this.walks.delete(id);
  }

  /** 状态跳了（读档、快进之后）：全部忘掉，人物直接站在位置上。 */
  reset(): void {
    this.walks.clear();
    this.seen.clear();
  }

  /** 上一帧还在路上的人物：换了地方，起点和终点不是同一个位置，并且还没有走满 WALK_MS。 */
  walking(): string[] {
    const out: string[] = [];
    for (const [id, walk] of this.walks) if (walk.walking) out.push(id);
    return out;
  }
}
