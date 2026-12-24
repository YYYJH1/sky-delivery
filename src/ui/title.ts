// 标题画面的内容和规则：什么时候显示，有哪几个按钮，小票上写什么，上下方向键怎么移动选中。页面的标题也在这里拼。
// 纯函数，只由参数决定，不碰 DOM，不读系统时钟。画面在 title-screen.tsx，开关和接线在 game.ts。
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt } from '../content/strings.ts';
import type { CareerSlot } from '../save/index.ts';
import { KNOWN_PARAMS } from './debug-params.ts';
import { wholeMoney } from './money.ts';
import { clockText, dayNumber } from './schedule.ts';

/**
 * 页面的标题，浏览器的标签页和桌面版的窗口都显示它。完整版是游戏名，试玩版在游戏名后面空一格接试玩版标记。
 * text 是取字的词表，不给时用当前语言的。
 */
export function pageTitle(demo: boolean, text: typeof STR = STR): string {
  const { name } = text.shell.title;
  return demo ? `${name} ${text.demo.mark}` : name;
}

/**
 * 这次打开页面要不要显示标题画面。每次打开游戏先显示，只有两种情况不显示：
 * 网址带调试参数（KNOWN_PARAMS，含挑战页面的 challenge），测试靠这个造局面。
 * 或者 skipOnce 为真：游戏自己为读档、换经营档、换城、进出挑战、下一关、重试而跳转或重新载入页面之前，
 * 写了一个一次性标记（page-leave.ts），新页面读到它就跳过标题画面。
 * 别的网址都显示，包括只带 career、city、fromCheckpoint 的网址（玩家按 F5 或从收藏打开，标题画面写网址里的那个经营档），
 * 以及 itch.io 嵌入页常带的 ?v=123 这样的参数。
 */
export function showsTitle(search: string, skipOnce = false): boolean {
  if (skipOnce) return false;
  const query = new URLSearchParams(search);
  return !KNOWN_PARAMS.some((key) => query.has(key));
}

/** 标题画面上开着的、从它打开的面板：设置页、地图与挑战、存档面板（从标题画面打开的是新开一局）、制作人员页。 */
export interface TitlePanels {
  readonly settings: boolean;
  readonly maps: boolean;
  readonly saves: boolean;
  readonly credits: boolean;
}

/**
 * 标题画面是不是被面板盖着。盖着时游戏名、小票和按钮都藏起来，按钮也不响应，只留压暗的地图和面板，面板关上之后恢复。
 * 面板从屏幕右侧伸出来，窗口窄的时候会压住居中的游戏名，所以整组都藏。
 */
export function titleCovered(panels: TitlePanels): boolean {
  return panels.settings || panels.maps || panels.saves || panels.credits;
}

export type TitleButtonId = 'resume' | 'start' | 'newGame' | 'maps' | 'settings' | 'credits' | 'quit';

/**
 * 标题画面上的按钮，从上到下。有经营档时是继续经营、新开一局、地图与挑战、设置、制作人员，
 * 还没有经营档时第一个是开始经营，没有新开一局。桌面版在最后多一个退出，网页版没有。
 */
export function titleButtons(hasCareer: boolean, desktop: boolean): readonly TitleButtonId[] {
  const common: readonly TitleButtonId[] = hasCareer
    ? ['resume', 'newGame', 'maps', 'settings', 'credits']
    : ['start', 'maps', 'settings', 'credits'];
  return desktop ? [...common, 'quit'] : common;
}

export function titleButtonText(id: TitleButtonId): string {
  const text = STR.shell.title;
  switch (id) {
    case 'resume': return text.resume;
    case 'start': return text.start;
    case 'newGame': return text.newGame;
    case 'maps': return text.maps;
    case 'settings': return text.settings;
    case 'credits': return text.credits;
    case 'quit': return text.quit;
  }
}

/** 经营档在界面上的名字：改过名的用改的名字，没改过的写「经营档 {slot}」。 */
export function careerLabel(name: string, slot: CareerSlot): string {
  return name === '' ? fmt(STR.savePanel.career.slot, { slot }) : name;
}

/** 小票上要写的经营档：所在的城市、档名、存档所在的步、资金（游戏里的小数，写的时候取整）。 */
export interface TitleCareer {
  readonly city: CityId;
  readonly name: string;
  readonly step: number;
  readonly money: number;
}

/** 档名是玩家起的，可能带花括号，fmt 会把它当成没填完的占位符而抛错。所以先填一个标记，再把档名原样换进去。 */
const NAME_MARK = '\u0001';

function careerLine(city: CityId, name: string): string {
  const [head = '', tail = ''] = fmt(STR.shell.title.career, { city: STR.city[city], career: NAME_MARK }).split(NAME_MARK);
  return `${head}${name}${tail}`;
}

/** 标题画面小票上的几行字。有经营档时三行：城市和档名，游戏日和时刻，资金。没有经营档时只有一行。 */
export function titleReceipt(career: TitleCareer | null): string[] {
  const text = STR.shell.title;
  if (career === null) return [text.noCareer];
  return [
    careerLine(career.city, career.name),
    fmt(text.progress, { day: dayNumber(career.step), clock: clockText(career.step) }),
    fmt(text.money, { money: wholeMoney(career.money) }),
  ];
}

/**
 * 按下一个键之后选中哪个按钮：下方向键往下，上方向键往上，到头了接着从另一头数，Home 和 End 到第一个和最后一个。
 * 不是这几个键时返回 null。count 为 0 时也返回 null。
 */
export function nextTitleIndex(index: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return (index + 1) % count;
    case 'ArrowUp': return (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}
