// 动态元素的纹理：飞机、影子、地面配送车、订单小票、名次数字、停机位、目的地、送达和退单的记号，都在启动时用 Canvas 2D 画一次，
// 排进一张图集（原大的两倍分辨率），运行时精灵只是取其中一块。昼夜状态一换，整张图集重画一遍（色板不同）。
// 站点屋顶、店的门面、等降落的圈、起降口的环随场景里有什么按需画，缓存起来。
import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { isAnniversaryDecoration } from '../core/index.ts';
import { ROOF_ART } from '../content/roof-art.ts';
import { BASE_COLORS, MAP_STATION_COLOR_NAMES } from '../content/palette.ts';
import { STR } from '../content/strings.ts';
import { context2d, fillWith, makeCanvas, polyline, rect, strokeWith } from './draw/ctx.ts';
import type { Ctx } from './draw/ctx.ts';
import { drawClotheslineDecoration, drawDovecoteDecoration, drawWindsockDecoration } from './draw/decorations.ts';
import {
  TICKET_BOX,
  drawAwning,
  drawCancelMark,
  drawClerk,
  drawDestination,
  drawDrone,
  drawDroneShadow,
  drawGate,
  drawLateMark,
  drawOnTimeMark,
  drawRail,
  drawRipple,
  drawSlot,
  drawStaffDot,
  drawStationRoof,
  drawTicket,
} from './draw/objects.ts';
import type { StationArt } from './draw/objects.ts';
import { CARGO_TEXTURE } from './cargo-shape.ts';
import { drawCargoDrone, drawCargoDroneShadow } from './draw/cargo.ts';
import { drawGroundDrop, drawGroundSelection, drawGroundStation, drawVehicle } from './draw/ground.ts';
import { CHARGE_MARK_TEXTURE, drawChargeMark, drawTransferGhost, drawTransferPlatform, drawTransferSelection, platformTexture, selectionTexture } from './draw/transfer.ts';
import { MAX_CARGO_BOXES } from './ground.ts';
import { GATE_MAX_LEVEL, gateExtent } from './layout.ts';
import { mapStationColor, withAlpha } from './look.ts';
import type { Theme } from './look.ts';
import { staffPlates } from './staff-plates.ts';
import { textEm } from './text-width.ts';
import type { Decoration } from '../core/index.ts';

/**
 * 图集和动态纹理的分辨率：原大的两倍，设备像素比为 1 时由 Pixi 缩小，是 2×2 的均匀平均，边缘更平滑。
 * 镜头缩放比 1 小时画出来的东西比原大小得多，缩小的倍数不是整数，要开 mipmap 才不会闪。
 */
export const TEXTURE_RESOLUTION = 2;
export const SPIN_FRAMES = 6;
export const TICKET_BAR_MAX = 10;
/** 人物状态一行的字号和底的高度，逻辑像素。 */
const STATUS_FONT = 12;
const STATUS_HEIGHT = 18;
/** 最多留着多少条状态一行的纹理。 */
const STATUS_KEEP = 24;
/** 向外走的一圈细线画多大，画板单位，精灵放大 1 倍时就是这么大。 */
export const RIPPLE_RADIUS = 30;
/** 雨棚伸出多长，条纹多深：平时，和高峰的下单时段里。 */
const AWNING_REST = { depth: 7, stripe: 0.55 } as const;
const AWNING_BUSY = { depth: 10.5, stripe: 1 } as const;
/** 平时的雨棚是高峰里的几成长。 */
export const AWNING_REST_SHARE = AWNING_REST.depth / AWNING_BUSY.depth;
const ATLAS_SIZE = 2048;
const PAD = 2;

export interface FontNames {
  readonly serif: string;
  readonly hand: string;
}

/** 一格一格往图集里排的小工具（按行排）。 */
class Packer {
  readonly size: number;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: Ctx;
  private x = PAD;
  private y = PAD;
  private rowH = 0;
  private readonly cells: { rect: Rectangle; anchor: { x: number; y: number } }[] = [];

  constructor(size: number) {
    this.size = size;
    this.canvas = makeCanvas(size, size);
    // 图集画一次就上传，之后不再改，在内存里画，换状态重画时不卡在显卡上
    this.ctx = context2d(this.canvas, true);
  }

  /** 排一格：逻辑尺寸 w 乘 h，原点（锚点）在格内的 (ox, oy)。draw 在以原点为 (0,0) 的局部坐标里画。返回这一格的序号。 */
  add(w: number, h: number, ox: number, oy: number, draw: (ctx: Ctx) => void): number {
    const pw = Math.ceil(w * TEXTURE_RESOLUTION);
    const ph = Math.ceil(h * TEXTURE_RESOLUTION);
    if (this.x + pw + PAD > this.size) {
      this.x = PAD;
      this.y += this.rowH + PAD;
      this.rowH = 0;
    }
    if (this.y + ph + PAD > this.size) throw new Error('texture atlas is full');
    const px = this.x;
    const py = this.y;
    this.x += pw + PAD;
    this.rowH = Math.max(this.rowH, ph);
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(px, py, pw, ph);
    this.ctx.clip();
    this.ctx.setTransform(TEXTURE_RESOLUTION, 0, 0, TEXTURE_RESOLUTION, px + ox * TEXTURE_RESOLUTION, py + oy * TEXTURE_RESOLUTION);
    draw(this.ctx);
    this.ctx.restore();
    this.cells.push({ rect: new Rectangle(px / TEXTURE_RESOLUTION, py / TEXTURE_RESOLUTION, w, h), anchor: { x: ox / w, y: oy / h } });
    return this.cells.length - 1;
  }

  textures(mipmaps: boolean): Texture[] {
    const source = new CanvasSource({ resource: this.canvas, resolution: TEXTURE_RESOLUTION, scaleMode: 'linear', autoGenerateMipmaps: mipmaps });
    return this.cells.map((c) => new Texture({ source, frame: c.rect, defaultAnchor: c.anchor }));
  }
}

/** 人物名牌的宽：取姓名和职务里较长的一个，汉字按一个字 14 像素。 */
export function staffPlateWidth(name: string, title: string | null): number {
  return Math.max(44, Math.ceil(Math.max(textEm(name, 'SkyHand'), textEm(title ?? '', 'SkySerif')) * 14) + 10);
}

/** 图集里的一张表：按下标取纹理。 */
export class Atlas {
  readonly theme: Theme;
  private readonly all: Texture[];
  private readonly index = new Map<string, number>();

  constructor(theme: Theme, fonts: FontNames, mipmaps = false) {
    this.theme = theme;
    const packer = new Packer(ATLAS_SIZE);
    const key = (name: string, n: number): void => {
      this.index.set(name, n);
    };
    const colors = MAP_STATION_COLOR_NAMES.map((_, i) => mapStationColor(theme.pal, i));
    // 飞机：站点颜色 × 货箱 × 旋翼相位 × 有无衬边 × 电量低
    for (let c = 0; c < colors.length; c++) {
      for (let cargo = 0; cargo <= 3; cargo++) {
        for (let f = 0; f < SPIN_FRAMES; f++) {
          for (const low of [false, true]) {
            key(`drone:${c}:${cargo}:${f}:1:${low ? 1 : 0}`, packer.add(40, 44, 20, 22, (ctx) => drawDrone(ctx, theme, { color: colors[c] as string, cargo, spin: (f * 180) / SPIN_FRAMES, casing: true, lowBattery: low })));
          }
        }
      }
      // 停在停机位上：没有衬边，没有货箱。已接单、等起降口放行的飞机也用这一张，靠短线和站点旁的字和停着的飞机分开
      for (const low of [false, true]) {
        key(`drone:${c}:0:0:0:${low ? 1 : 0}`, packer.add(40, 44, 20, 22, (ctx) => drawDrone(ctx, theme, { color: colors[c] as string, cargo: 0, spin: 0, casing: false, lowBattery: low })));
      }
    }
    for (let cargo = 0; cargo <= 3; cargo++) key(`shadow:${cargo}`, packer.add(40, 44, 20, 22, (ctx) => drawDroneShadow(ctx, theme, cargo)));
    // 订单小票：边框颜色（四个站）乘计时条格数，快超时和已超时是急红
    for (let c = 0; c < colors.length; c++) {
      for (let bar = 0; bar <= TICKET_BAR_MAX; bar++) {
        key(`ticket:ok:${c}:${bar}`, packer.add(TICKET_BOX.w, TICKET_BOX.h, -TICKET_BOX.x, -TICKET_BOX.y, (ctx) => drawTicket(ctx, theme, { edge: colors[c] as string, state: 'ok', bar })));
      }
    }
    for (let bar = 0; bar <= TICKET_BAR_MAX; bar++) {
      key(`ticket:urgent:${bar}`, packer.add(TICKET_BOX.w, TICKET_BOX.h, -TICKET_BOX.x, -TICKET_BOX.y, (ctx) => drawTicket(ctx, theme, { edge: theme.pal.red, state: 'urgent', bar })));
    }
    key('ticket:late', packer.add(TICKET_BOX.w, TICKET_BOX.h, -TICKET_BOX.x, -TICKET_BOX.y, (ctx) => drawTicket(ctx, theme, { edge: theme.pal.red, state: 'late', bar: TICKET_BAR_MAX })));
    for (const [line, mark] of STR.business.badges.entries()) {
      key(`ticket:business:${line}`, packer.add(TICKET_BOX.w, TICKET_BOX.h, -TICKET_BOX.x, -TICKET_BOX.y, (ctx) => {
        ctx.fillStyle = theme.slipInk;
        ctx.fillRect(-1.5, 1.5, 9, 9);
        ctx.fillStyle = BASE_COLORS.slip;
        ctx.font = `8px ${fonts.hand}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(mark, 3, 6);
      }));
    }
    // 派单名次的数字：手写体，纸白描边
    for (let n = 1; n <= 9; n++) {
      key(`digit:${n}`, packer.add(20, 24, 10, 15, (ctx) => drawDigit(ctx, theme, fonts.hand, String(n))));
    }
    key('slot', packer.add(24, 24, 12, 12, (ctx) => drawSlot(ctx, theme, 17)));
    // 地图人物和名牌
    for (const [role, name, title] of staffPlates(STR)) {
      key(role, packer.add(24, 24, 12, 12, (ctx) => drawClerk(ctx, theme, role)));
      const w = staffPlateWidth(name, title);
      const h = title === null ? 22 : 38;
      key(`${role}:name`, packer.add(w, h, w / 2, h / 2, (ctx) => {
        ctx.fillStyle = theme.plate;
        ctx.fillRect(2 - w / 2, 2 - h / 2, w - 4, h - 4);
        ctx.fillStyle = theme.plateInk;
        ctx.font = `14px ${fonts.hand}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, 0, title === null ? 1 : 7);
        if (title !== null) {
          ctx.font = `12px ${fonts.serif}`;
          ctx.fillText(title, 0, -8);
        }
      }));
    }
    // 全城总览里人物头上的小圆点：表示这个人物有事
    key('staffDot', packer.add(14, 14, 7, 7, (ctx) => drawStaffDot(ctx, theme)));
    key('handover', packer.add(36, 36, 18, 18, (ctx) => {
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 1.5);
      ctx.strokeStyle = theme.pal.paper;
      ctx.lineWidth = 3.8;
      ctx.stroke();
      ctx.strokeStyle = theme.pal.ink;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(13, 0, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = theme.pal.ink;
      ctx.fill();
    }));
    // 日结二选一借来的无人机挂在机身旁边的小牌，一块纸牌，写「借用」
    key('loanTag', packer.add(36, 18, 18, 9, (ctx) => {
      ctx.fillStyle = theme.plate;
      ctx.fillRect(2 - 18, 2 - 9, 32, 14);
      ctx.fillStyle = theme.plateInk;
      ctx.font = `12px ${fonts.hand}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(STR.dayEnd.loanTag, 0, -1);
    }));
    key('dest:0', packer.add(28, 28, 14, 14, (ctx) => drawDestination(ctx, theme, false)));
    key('dest:1', packer.add(28, 28, 14, 14, (ctx) => drawDestination(ctx, theme, true)));
    // 地面配送车：站点颜色 × 车顶的货箱数。车库和广场内收货点的小标记
    for (let c = 0; c < colors.length; c++) {
      for (let cargo = 0; cargo <= MAX_CARGO_BOXES; cargo++) {
        key(`vehicle:${c}:${cargo}`, packer.add(30, 34, 15, 17, (ctx) => drawVehicle(ctx, theme, { color: colors[c] as string, cargo })));
      }
    }
    key('groundStation', packer.add(22, 22, 11, 11, (ctx) => drawGroundStation(ctx, theme)));
    key('groundDrop', packer.add(26, 26, 13, 13, (ctx) => drawGroundDrop(ctx, theme)));
    key('groundSelect', packer.add(34, 34, 17, 17, (ctx) => drawGroundSelection(ctx, theme)));
    // 充电站上正在充电的飞机旁边的闪电
    key('chargeMark', packer.add(CHARGE_MARK_TEXTURE.w, CHARGE_MARK_TEXTURE.h, CHARGE_MARK_TEXTURE.ox, CHARGE_MARK_TEXTURE.oy, (ctx) => drawChargeMark(ctx, theme)));
    key('cancel', packer.add(18, 18, 9, 9, (ctx) => drawCancelMark(ctx, theme)));
    key('ontime', packer.add(22, 22, 11, 11, (ctx) => drawOnTimeMark(ctx, theme)));
    key('late', packer.add(22, 22, 11, 11, (ctx) => drawLateMark(ctx, theme)));
    key('ripple', packer.add(68, 68, 34, 34, (ctx) => drawRipple(ctx, theme, RIPPLE_RADIUS)));
    key('white', packer.add(4, 4, 2, 2, (ctx) => {
      ctx.fillStyle = BASE_COLORS.slip;
      ctx.fillRect(-2, -2, 4, 4);
    }));
    this.all = packer.textures(mipmaps);
  }

  get(name: string): Texture {
    const i = this.index.get(name);
    if (i === undefined) throw new Error(`no atlas texture ${name}`);
    return this.all[i] as Texture;
  }

  drone(color: number, cargo: number, frame: number, casing: boolean, low: boolean): Texture {
    const f = casing ? frame % SPIN_FRAMES : 0;
    return this.get(`drone:${color % MAP_STATION_COLOR_NAMES.length}:${casing ? cargo : 0}:${f}:${casing ? 1 : 0}:${low ? 1 : 0}`);
  }

  shadow(cargo: number): Texture {
    return this.get(`shadow:${cargo}`);
  }

  /** 地面配送车：color 是站点颜色的序号，cargo 是车顶的货箱数。 */
  vehicle(color: number, cargo: number): Texture {
    return this.get(`vehicle:${color % MAP_STATION_COLOR_NAMES.length}:${Math.max(0, Math.min(MAX_CARGO_BOXES, cargo))}`);
  }

  ticket(state: 'ok' | 'urgent' | 'late', color: number, bar: number): Texture {
    if (state === 'late') return this.get('ticket:late');
    const b = Math.max(0, Math.min(TICKET_BAR_MAX, bar));
    return state === 'urgent' ? this.get(`ticket:urgent:${b}`) : this.get(`ticket:ok:${color % MAP_STATION_COLOR_NAMES.length}:${b}`);
  }

  digit(n: number): Texture | null {
    return n >= 1 && n <= 9 ? this.get(`digit:${n}`) : null;
  }

  destroy(): void {
    const source = this.all[0]?.source;
    for (const t of this.all) t.destroy(false);
    source?.destroy();
  }
}

/**
 * 名次数字：手写体的小数字，外面一圈手画的圆，画在小票旁边。
 * 圆让相邻两张票的数字各自成一个记号，不会连起来读成两位数。圆里垫一层纸白，压在地图的线上也看得清。
 */
function drawDigit(ctx: Ctx, theme: Theme, font: string, text: string): void {
  const cy = -3.6;
  const radius = 6.9;
  ctx.fillStyle = withAlpha(theme.pal.paper, 0.94);
  ctx.beginPath();
  ctx.arc(0, cy, radius + 0.4, 0, Math.PI * 2);
  ctx.fill();
  // 手画的圆：半径略有起伏，收笔比起笔多走一小段，首尾不严丝合缝
  const phase = text.charCodeAt(0) * 1.7;
  ctx.strokeStyle = theme.pal.ink;
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const steps = 30;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = -2.3 + t * Math.PI * 2 * 1.07;
    const r = radius + 0.45 * Math.sin(a * 2 + phase) + 0.25 * t;
    const x = Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.97;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.font = `12px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.pal.ink;
  ctx.fillText(text, 0, 0.4);
}

// ---- 按需画的纹理 ----
/** 一块独立的画布纹理，原点在 (ox, oy)。 */
function standalone(w: number, h: number, ox: number, oy: number, draw: (ctx: Ctx) => void, mipmaps = false): Texture {
  const canvas = makeCanvas(w * TEXTURE_RESOLUTION, h * TEXTURE_RESOLUTION);
  const ctx = context2d(canvas, true);
  ctx.setTransform(TEXTURE_RESOLUTION, 0, 0, TEXTURE_RESOLUTION, ox * TEXTURE_RESOLUTION, oy * TEXTURE_RESOLUTION);
  draw(ctx);
  const source = new CanvasSource({ resource: canvas, resolution: TEXTURE_RESOLUTION, scaleMode: 'linear', autoGenerateMipmaps: mipmaps });
  return new Texture({ source, defaultAnchor: { x: ox / w, y: oy / h } });
}

/**
 * 信号旗：屋顶右上角一根旗杆，杆顶一面燕尾旗，白底中间一道琥珀色的条。
 * 原点是装饰的左上角，和别的装饰在同一个位置，高度不超过停机位上方的空地。
 */
function drawFlagDecoration(ctx: Ctx, theme: Theme, x: number, y: number): void {
  const { pal, slipInk } = theme;
  rect(ctx, x + 1, y - 2, 2, 10);
  fillWith(ctx, pal.ink);
  rect(ctx, x, y + 6, 5, 2);
  fillWith(ctx, pal.ink);
  polyline(ctx, [[x + 3, y - 2], [x + 20, y - 2], [x + 16, y + 1.5], [x + 20, y + 5], [x + 3, y + 5]], true);
  fillWith(ctx, pal.slip);
  strokeWith(ctx, slipInk, 0.8);
  rect(ctx, x + 3.4, y + 0.2, 11, 2.6);
  fillWith(ctx, pal.amber);
}

export interface StationTextureKey {
  readonly bays?: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly number: string;
  readonly annex?: boolean;
  readonly decoration?: Decoration;
}

/** 站点屋顶、店的门面、等降落的圈、起降口的环。同一个键只画一次。 */
export class DynamicTextures {
  readonly theme: Theme;
  readonly fonts: FontNames;
  private readonly mipmaps: boolean;
  private readonly cache = new Map<string, Texture>();
  /** 人物状态一行的纹理，最近用过的排在后面，超过 STATUS_KEEP 条就丢最早的。 */
  private readonly statuses = new Map<string, Texture>();

  constructor(theme: Theme, fonts: FontNames, mipmaps = false) {
    this.theme = theme;
    this.fonts = fonts;
    this.mipmaps = mipmaps;
  }

  private cached(key: string, make: () => Texture): Texture {
    let t = this.cache.get(key);
    if (t === undefined) {
      t = make();
      this.cache.set(key, t);
    }
    return t;
  }

  /** 站点屋顶，原点在屋顶左上角。 */
  station(k: StationTextureKey): Texture {
    const shadow = Math.round(k.h * 0.09);
    return this.cached(`st:${k.bays ?? 0}:${k.w}:${k.h}:${k.color}:${k.number}:${k.annex === true ? 1 : 0}${k.decoration ?? ''}`, () => {
      const art: StationArt = { bays: k.bays ?? 0, w: k.w, h: k.h, number: k.number, color: mapStationColor(this.theme.pal, k.color), font: this.fonts.serif, shadow, annex: k.annex === true };
      return standalone(k.w + shadow + 4, k.h + shadow + 4, 2, 2, (ctx) => {
        drawStationRoof(ctx, this.theme, art);
        if (k.decoration === undefined || k.decoration === 'none') return;
        const { pal } = this.theme;
        const x = k.w - 30;
        const y = 5;
        if (isAnniversaryDecoration(k.decoration)) {
          for (const [left, top, w, h, color] of ROOF_ART[k.decoration]) {
            ctx.fillStyle = BASE_COLORS[color];
            ctx.fillRect(x + left, y - 2 + top, w, h);
          }
          return;
        }
        if (k.decoration === 'flag') {
          drawFlagDecoration(ctx, this.theme, x, y);
          return;
        }
        if (k.decoration === 'windsock') {
          drawWindsockDecoration(ctx, this.theme, x, y);
          return;
        }
        if (k.decoration === 'dovecote') {
          drawDovecoteDecoration(ctx, this.theme, x, y);
          return;
        }
        if (k.decoration === 'clothesline') {
          drawClotheslineDecoration(ctx, this.theme, x, y);
          return;
        }
        ctx.fillStyle = pal.ink;
        ctx.fillRect(x, y, 24, 8);
        if (k.decoration === 'plants') {
          ctx.fillStyle = pal.green;
          for (const offset of [3, 10, 17]) ctx.fillRect(x + offset, y - 2, 4, 7);
        } else if (k.decoration === 'lantern') {
          ctx.fillStyle = pal.amber;
          for (const offset of [3, 10, 17]) ctx.fillRect(x + offset, y + 2, 4, 5);
        } else {
          ctx.fillStyle = pal.purple;
          ctx.fillRect(x + 1, y + 1, 22, 6);
          ctx.fillStyle = pal.slip;
          for (const offset of [4, 10, 16]) ctx.fillRect(x + offset, y + 1, 3, 6);
        }
      }, this.mipmaps);
    });
  }

  /**
   * 货运无人机：比普通无人机大一号，机身下有长货箱。普通无人机的纹理都在启动时画好排进图集，货运无人机只在山城里有，
   * 所以放在这里，用到哪一张才画哪一张。color 是站点颜色的序号，load 是装着货的格数（0 到 3），frame 是旋翼的相位，
   * casing 为假是停在停机位上的样子（没有衬边），low 是电量低。原点在机身中心。
   */
  cargoDrone(color: number, load: number, frame: number, casing: boolean, low: boolean): Texture {
    const c = ((color % MAP_STATION_COLOR_NAMES.length) + MAP_STATION_COLOR_NAMES.length) % MAP_STATION_COLOR_NAMES.length;
    const cells = Math.max(0, Math.min(3, Math.round(load)));
    const f = casing ? ((frame % SPIN_FRAMES) + SPIN_FRAMES) % SPIN_FRAMES : 0;
    return this.cached(`cargo:${c}:${cells}:${f}:${casing ? 1 : 0}:${low ? 1 : 0}`, () => standalone(
      CARGO_TEXTURE.w, CARGO_TEXTURE.h, CARGO_TEXTURE.ox, CARGO_TEXTURE.oy,
      (ctx) => drawCargoDrone(ctx, this.theme, { color: mapStationColor(this.theme.pal, c), load: cells, spin: (f * 180) / SPIN_FRAMES, casing, lowBattery: low }),
      this.mipmaps,
    ));
  }

  /** 货运无人机的影子：与货运无人机同轮廓的色块，原点在机身中心。 */
  cargoShadow(): Texture {
    return this.cached('cargo:shadow', () => standalone(
      CARGO_TEXTURE.w, CARGO_TEXTURE.h, CARGO_TEXTURE.ox, CARGO_TEXTURE.oy, (ctx) => drawCargoDroneShadow(ctx, this.theme), this.mipmaps,
    ));
  }

  /**
   * 充电站的小平台，原点在平台中心。slots 是充电位数，同样的充电位数只画一张。
   */
  transferPlatform(slots: number): Texture {
    const n = Math.max(1, Math.round(slots));
    return this.cached(`tp:${n}`, () => {
      const box = platformTexture(n);
      return standalone(box.w, box.h, box.ox, box.oy, (ctx) => drawTransferPlatform(ctx, this.theme, n), this.mipmaps);
    });
  }

  /** 选址时候选位置上的虚影，鼠标在上面时换一张更实的。原点在平台中心。 */
  transferGhost(slots: number, hovered: boolean): Texture {
    const n = Math.max(1, Math.round(slots));
    return this.cached(`tg:${n}:${hovered ? 1 : 0}`, () => {
      const box = platformTexture(n);
      return standalone(box.w, box.h, box.ox, box.oy, (ctx) => drawTransferGhost(ctx, this.theme, n, hovered), this.mipmaps);
    });
  }

  /** 选中的充电站外面的圈。原点在平台中心。 */
  transferSelection(slots: number): Texture {
    const n = Math.max(1, Math.round(slots));
    return this.cached(`ts:${n}`, () => {
      const box = selectionTexture(n);
      return standalone(box.w, box.h, box.ox, box.oy, (ctx) => drawTransferSelection(ctx, this.theme, n), this.mipmaps);
    });
  }

  milestonePlaque(): Texture {
    return this.cached('milestone', () => standalone(12, 8, 0, 0, (ctx) => {
      const { pal } = this.theme;
      ctx.fillStyle = pal.ink;
      ctx.fillRect(0, 0, 11, 7);
      ctx.fillStyle = pal.amber;
      ctx.fillRect(1, 1, 9, 5);
      ctx.fillStyle = pal.paper;
      ctx.fillRect(3, 3, 5, 1);
    }, this.mipmaps));
  }

  /**
   * 店的门面：雨棚和票杆，局部坐标 u 沿街边、v 朝街里，原点在街边的 u=0 处。
   * awningStart 和 awningWidth 是雨棚的位置，rail 是票杆的两端。busy 是高峰里的样子，雨棚伸得更长，条纹更深。
   */
  shopFront(awningStart: number, awningWidth: number, railX0: number, railX1: number, busy = false): Texture {
    return this.cached(`sf:${awningStart}:${awningWidth}:${railX0}:${railX1}:${busy ? 1 : 0}`, () => {
      const minU = Math.min(awningStart, railX0) - 6;
      const maxU = Math.max(awningStart + awningWidth, railX1) + 6;
      const awning = busy ? AWNING_BUSY : AWNING_REST;
      return standalone(
        maxU - minU,
        22,
        -minU,
        4,
        (ctx) => {
          drawAwning(ctx, this.theme, awningStart, 0, awningWidth, awning.depth, awning.stripe);
          drawRail(ctx, this.theme, railX0, 13, railX1);
        },
        this.mipmaps,
      );
    });
  }

  /** 只有雨棚，高峰里的样子，原点在它的左上角。开高峰时雨棚从平时的长度拉出来，那一小段时间用它盖在门面上。 */
  busyAwning(awningWidth: number): Texture {
    return this.cached(`ba:${awningWidth}`, () =>
      standalone(awningWidth + 6, AWNING_BUSY.depth + 4, 3, 1, (ctx) => drawAwning(ctx, this.theme, 0, 0, awningWidth, AWNING_BUSY.depth, AWNING_BUSY.stripe), this.mipmaps),
    );
  }

  /** 地图上的手写短字，纸白描边，原点在字的正中。收入的数字用它：一天里只有十几种数，每种画一次。 */
  note(text: string, size: number): Texture {
    return this.cached(`nt:${size}:${text}`, () => {
      const font = `${size}px ${this.fonts.hand}`;
      const probe = context2d(makeCanvas(8, 8));
      probe.font = font;
      const w = Math.ceil(probe.measureText(text).width) + 10;
      const h = size + 10;
      return standalone(w, h, w / 2, h / 2, (ctx) => {
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = this.theme.pal.paper;
        ctx.strokeText(text, 0, 1);
        ctx.fillStyle = this.theme.pal.ink;
        ctx.fillText(text, 0, 1);
      }, this.mipmaps);
    });
  }

  /** 站点上空等降落的圈：虚线圆，站点颜色。原点在圆心。unit 是线宽和虚线长度的放大倍数。 */
  holdRing(color: number, radius: number, unit = 1): Texture {
    const r = Math.round(radius);
    const u = Math.round(unit * 20) / 20;
    return this.cached(`hr:${color}:${r}:${u}`, () => {
      const pad = 4 + Math.ceil(2 * (u - 1));
      return standalone(
        2 * r + 2 * pad,
        2 * r + 2 * pad,
        r + pad,
        r + pad,
        (ctx) => {
          ctx.setLineDash([5 * u, 6 * u]);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.strokeStyle = mapStationColor(this.theme.pal, color);
          ctx.lineWidth = 2 * u;
          ctx.stroke();
        },
        this.mipmaps,
      );
    });
  }

  /**
   * 起降口的环：圆心在屋顶上起降圈的圆心，起降圈外面多 level − 1 道环，最外一道上有一个转动的记号。原点在圆心。
   * pad 是起降圈的半径，unit 是环的间隔和线宽的放大倍数（镜头缩小时要放大），和等降落的圈一样取到 0.05 的整数倍，同样的只画一次。
   */
  gate(level: number, pad: number, unit = 1): Texture {
    const n = Math.max(1, Math.min(GATE_MAX_LEVEL, Math.round(level)));
    const r = Math.round(pad * 2) / 2;
    const u = Math.round(unit * 20) / 20;
    return this.cached(`gate:${n}:${r}:${u}`, () => {
      const art = { level: n, pad: r, unit: u };
      const extent = gateExtent(art);
      return standalone(2 * extent, 2 * extent, extent, extent, (ctx) => drawGate(ctx, this.theme, art), this.mipmaps);
    });
  }

  /**
   * 选中的站：屋顶外面一圈蓝黑的粗框，框外衬一圈纸白，压在街区和别的屋顶上也看得出来，四角再加短的折角。
   * 原点在屋顶左上角，w 乘 h 是屋顶的大小。
   */
  selection(w: number, h: number): Texture {
    const rw = Math.round(w);
    const rh = Math.round(h);
    return this.cached(`sel:${rw}:${rh}`, () => {
      const gap = 8;
      const extent = gap + 12;
      return standalone(
        rw + 2 * extent,
        rh + 2 * extent,
        extent,
        extent,
        (ctx) => {
          const { pal } = this.theme;
          const x = -gap;
          const y = -gap;
          const bw = rw + 2 * gap;
          const bh = rh + 2 * gap;
          ctx.lineJoin = 'miter';
          ctx.strokeStyle = pal.paper;
          ctx.lineWidth = 11;
          ctx.strokeRect(x, y, bw, bh);
          ctx.strokeStyle = pal.ink;
          ctx.lineWidth = 4.6;
          ctx.strokeRect(x, y, bw, bh);
          // 四角的折角：比边线再粗一点，向里伸一小段
          const arm = Math.min(22, bw / 3, bh / 3);
          ctx.lineWidth = 7.4;
          ctx.lineCap = 'square';
          ctx.beginPath();
          for (const [cx, cy, dx, dy] of [
            [x, y, 1, 1],
            [x + bw, y, -1, 1],
            [x, y + bh, 1, -1],
            [x + bw, y + bh, -1, -1],
          ] as const) {
            ctx.moveTo(cx + dx * arm, cy);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx, cy + dy * arm);
          }
          ctx.stroke();
        },
        this.mipmaps,
      );
    });
  }

  /**
   * 选屋顶时的候选屋顶：纸白的半透明底，蓝黑的虚线框。鼠标在上面的那块底更实，换成实线粗框。
   * 原点在屋顶左上角，w 乘 h 是屋顶的大小。买不起的屋顶由精灵降低不透明度。
   */
  roofFrame(w: number, h: number, hovered: boolean): Texture {
    const rw = Math.round(w);
    const rh = Math.round(h);
    return this.cached(`rf:${rw}:${rh}:${hovered ? 1 : 0}`, () => {
      const extent = 6;
      return standalone(
        rw + 2 * extent,
        rh + 2 * extent,
        extent,
        extent,
        (ctx) => {
          const { pal } = this.theme;
          ctx.globalAlpha = hovered ? 0.96 : 0.74;
          ctx.fillStyle = pal.paper;
          ctx.fillRect(0, 0, rw, rh);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = pal.ink;
          ctx.lineWidth = hovered ? 5.2 : 3.4;
          ctx.lineJoin = 'miter';
          ctx.setLineDash(hovered ? [] : [11, 7]);
          ctx.strokeRect(0, 0, rw, rh);
          ctx.setLineDash([]);
        },
        this.mipmaps,
      );
    });
  }

  /** 地图上的字（店名）：思源黑体 13 像素，纸白描边。原点在字的左端基线。 */
  label(text: string, font: string, size: number): Texture {
    return this.cached(`lb:${font}:${size}:${text}`, () => {
      const probe = context2d(makeCanvas(8, 8));
      probe.font = `${size}px ${font}`;
      const w = Math.ceil(probe.measureText(text).width) + 8;
      return standalone(
        w,
        size + 10,
        4,
        size + 3,
        (ctx) => {
          ctx.font = `${size}px ${font}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 4;
          ctx.strokeStyle = this.theme.pal.paper;
          ctx.strokeText(text, 0, 0);
          ctx.fillStyle = withAlpha(this.theme.pal.ink, 0.9);
          ctx.fillText(text, 0, 0);
        },
        this.mipmaps,
      );
    });
  }

  /**
   * 人物名牌下面的状态一行：和名牌同样的底色和字色（夜间用高对比的底），字居中，底的宽度按字量出来。原点在中心。
   * 同样的字只画一次，最近用过的留 STATUS_KEEP 条，同一帧里最多画三个人物，不会丢掉正在用的。
   */
  staffStatus(text: string, font: string): Texture {
    const key = `${font}:${text}`;
    const known = this.statuses.get(key);
    if (known !== undefined) {
      this.statuses.delete(key);
      this.statuses.set(key, known);
      return known;
    }
    const probe = context2d(makeCanvas(8, 8));
    probe.font = `${STATUS_FONT}px ${font}`;
    const w = Math.max(44, Math.ceil(probe.measureText(text).width) + 16);
    const h = STATUS_HEIGHT;
    const made = standalone(
      w,
      h,
      w / 2,
      h / 2,
      (ctx) => {
        ctx.fillStyle = this.theme.plate;
        ctx.fillRect(2 - w / 2, 2 - h / 2, w - 4, h - 4);
        ctx.fillStyle = this.theme.plateInk;
        ctx.font = `${STATUS_FONT}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 0, 1);
      },
      this.mipmaps,
    );
    this.statuses.set(key, made);
    while (this.statuses.size > STATUS_KEEP) {
      const oldest = this.statuses.keys().next().value as string;
      this.statuses.get(oldest)?.destroy(true);
      this.statuses.delete(oldest);
    }
    return made;
  }

  destroy(): void {
    for (const t of this.cache.values()) t.destroy(true);
    this.cache.clear();
    for (const t of this.statuses.values()) t.destroy(true);
    this.statuses.clear();
  }
}
