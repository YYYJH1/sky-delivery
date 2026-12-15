// 大学城的开通价签：「开通并配齐」是主按钮，「只开通」是次要按钮，最下面一行只说「配齐」指什么。钱够配齐、只够开通、都不够，
// 三种状态各是什么样，以及开通之后选中屋顶时同一步建起降点并买满 4 架无人机的扣款。价格都由核心的算价函数得出，不写死数字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LANDING_PADS_V1 } from '../src/content/landing_pads_v1.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { applyCommand, bayPrice, dronePrice, fleetOf, landingPadCount, landingPadFleetPrice, landingPadPrice, quoteCommand } from '../src/core/index.ts';
import type { Command, SimState } from '../src/core/index.ts';
import { candidateRoofs } from '../src/ui/roofs.ts';
import { buildPadWithFleet, campusGroupText, openDistrictTags, padBundleAffordable, padBundlePrice, padFleetCommands } from '../src/ui/tags.ts';
import type { RunCommand } from '../src/ui/tags.ts';
import { campaignOf, campaignState, must, unlockAll, withMoney } from './campaign-helpers.ts';

const officeRoofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 1 ? [index] : []);
const campusRoofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 2 ? [index] : []);

/** 写字楼区开通、四星，建了一座写字楼的站，大学城显示出来还没开通。老街的站加这一座，常规站有两座，起降点才开放。 */
function campusReady(): SimState {
  const state = withMoney(unlockAll(campaignState()));
  Object.assign(campaignOf(state).districts[1]!, { open: true, star: 4 });
  must(state, { type: 'buildStation', roof: officeRoofs[0]! });
  return state;
}

const campusTag = (state: SimState) => openDistrictTags(state).find((tag) => tag.district === 2)!;
const cheapestPad = (state: SimState): number => Math.min(...campusRoofs.map((roof) => landingPadPrice(landingPadCount(state), roof)));
const run = (state: SimState): RunCommand => (command) => {
  const result = applyCommand(state, command);
  return result.ok ? { ok: true, id: result.id } : { ok: false };
};

describe('大学城开通价签的三种状态', () => {
  it('钱够配齐：主按钮能点，不写还差多少，次要按钮也能点', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = total;
    const tag = campusTag(state);
    expect(tag).toMatchObject({ price: opening, ok: true, dim: false, startupBudget: total, bundle: { total, shortfall: 0 } });
  });

  it('只够开通：主按钮不能点，旁边写还差多少，次要按钮能点', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = opening;
    const tag = campusTag(state);
    expect(tag).toMatchObject({ ok: true, dim: false, bundle: { total, shortfall: total - opening } });
    expect(tag.bundle!.shortfall).toBeGreaterThan(0);
    // 差 1 块钱也算不够
    campaignOf(state).money = total - 1;
    expect(campusTag(state).bundle).toEqual({ total, shortfall: 1 });
  });

  it('都不够：主按钮不能点，还差的钱按合计算，次要按钮变淡', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = 0;
    const tag = campusTag(state);
    expect(tag).toMatchObject({ ok: false, dim: true, reason: 'notEnoughMoney', bundle: { total, shortfall: total } });
    campaignOf(state).money = opening - 1;
    expect(campusTag(state)).toMatchObject({ dim: true, bundle: { shortfall: total - opening + 1 } });
  });

  it('余额带小数时按显示的整数算，显示的数不够就不能配齐', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = total - 0.5;
    expect(campusTag(state).bundle?.shortfall).toBe(1);
    campaignOf(state).money = total + 0.5;
    expect(campusTag(state).bundle?.shortfall).toBe(0);
  });

  it('起降点还不能建时没有「开通并配齐」，价签只有「开通」一个按钮', () => {
    // 只有老街一座常规站，起降点还没开放
    const state = withMoney(unlockAll(campaignState()));
    Object.assign(campaignOf(state).districts[1]!, { open: true, star: 4 });
    const tag = campusTag(state);
    expect(tag.startupBudget).toBeUndefined();
    expect(tag.bundle).toBeUndefined();
    // 起降点的名额用完之后同样没有
    const ready = campusReady();
    must(ready, { type: 'buildLandingPad', roof: officeRoofs[1]! });
    must(ready, { type: 'buildLandingPad', roof: officeRoofs[2]! });
    expect(campusTag(ready).bundle).toBeUndefined();
  });

  it('只改大学城：写字楼区的价签没有「开通并配齐」', () => {
    const state = withMoney(unlockAll(campaignState()));
    Object.assign(campaignOf(state).districts[0]!, { star: 4 });
    const office = openDistrictTags(state).find((tag) => tag.district === 1);
    expect(office).toBeDefined();
    expect(office?.bundle).toBeUndefined();
  });
});

describe('起降点连无人机一起买', () => {
  it('配机的命令依次是：自带两个停机位上的两架，之后每多一架先加一个停机位', () => {
    expect(padFleetCommands(5).map((command) => command.type)).toEqual(['buyDrone', 'buyDrone', 'buyBay', 'buyDrone', 'buyBay', 'buyDrone']);
    expect(padFleetCommands(5).every((command) => 'station' in command && command.station === 5)).toBe(true);
    expect(LANDING_PADS_V1.bayLimit).toBe(4);
  });

  it.each([0,1,2,3,4])('选 %i 架按实际机位计价，余额刚好用完', count => {
    const state = campusReady();
    campaignOf(state).money = 100000;
    must(state, { type: 'openDistrict', district: 2 });
    const roof = candidateRoofs(state, 'buildLandingPad', 2)[0]!;
    const price = padBundlePrice(roof.price, count);
    expect(padBundleAffordable(roof.price, price - 1, count)).toBe(false);
    campaignOf(state).money = price;
    const result = buildPadWithFleet(run(state), roof.roof, count);
    expect(result.done).toBe(true);
    expect(campaignOf(state).money).toBe(0);
    expect(state.stations[result.station!]!.bays).toBe(Math.max(2, count));
    expect(fleetOf(state, result.station!)).toBe(count);
  });

  it('合计价是起降点的价加配满的价，配满的价与核心一致', () => {
    const state = campusReady();
    const fleet = [1, 2, 3, 4].reduce((sum, n) => sum + dronePrice(n), 0) + bayPrice(3) + bayPrice(4);
    expect(landingPadFleetPrice()).toBe(fleet);
    expect(padBundlePrice(1200)).toBe(1200 + fleet);
    const candidates = candidateRoofs(state, 'buildLandingPad', 2);
    expect(candidates.map(({ roof }) => padBundlePrice(quoteCommand(state, { type: 'buildLandingPad', roof }).price)))
      .toEqual(candidates.map(({ price }) => price + fleet));
  });

  it('先开通，再选屋顶：同一步建起降点并买满 4 架无人机，扣款等于价签上的合计', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = campusTag(state).bundle!.total;
    campaignOf(state).money = total;
    must(state, { type: 'openDistrict', district: 2 });
    expect(campaignOf(state).money).toBe(total - opening);

    const roof = candidateRoofs(state, 'buildLandingPad', 2).reduce((best, item) => item.price < best.price ? item : best);
    expect(roof.ok).toBe(true);
    expect(padBundleAffordable(roof.price, campaignOf(state).money)).toBe(true);
    const result = buildPadWithFleet(run(state), roof.roof);
    expect(result.done).toBe(true);
    const station = result.station!;
    expect(campaignOf(state).money).toBe(0);
    expect(state.stations[station]).toMatchObject({ bays: LANDING_PADS_V1.bayLimit, removed: false });
    expect(fleetOf(state, station)).toBe(LANDING_PADS_V1.bayLimit);
    expect(landingPadCount(state)).toBe(1);
    expect(campaignOf(state).stations[station]!.kind).toBe('landingPad');
  });

  it('选中的屋顶更贵时，扣的是那块屋顶的价加配满的价', () => {
    const state = campusReady();
    campaignOf(state).money = 1_000_000;
    must(state, { type: 'openDistrict', district: 2 });
    const roofs = candidateRoofs(state, 'buildLandingPad', 2);
    const dear = roofs.reduce((best, item) => item.price > best.price ? item : best);
    const before = campaignOf(state).money;
    expect(buildPadWithFleet(run(state), dear.roof).done).toBe(true);
    expect(before - campaignOf(state).money).toBe(dear.price + landingPadFleetPrice());
  });

  it('余额够不够配齐按显示的整数算，刚好够算够', () => {
    expect(padBundleAffordable(1000, 1000 + landingPadFleetPrice())).toBe(true);
    expect(padBundleAffordable(1000, 1000 + landingPadFleetPrice() - 1)).toBe(false);
    expect(padBundleAffordable(1000, 1000 + landingPadFleetPrice() + 0.9)).toBe(true);
    expect(padBundleAffordable(1000, 1000 + landingPadFleetPrice() - 0.1)).toBe(false);
  });

  it('只开通之后又取消选址：大学城保持已开通，钱只扣了开通费，没有起降点', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    campaignOf(state).money = 10_000;
    must(state, { type: 'openDistrict', district: 2 });
    expect(campaignOf(state).districts[2]!.open).toBe(true);
    expect(campaignOf(state).money).toBe(10_000 - opening);
    expect(landingPadCount(state)).toBe(0);
    expect(openDistrictTags(state).some((tag) => tag.district === 2)).toBe(false);
  });

  it('中途有一条命令不成功就停下，已经买下的留着，并说明起降点是否建成', () => {
    const state = campusReady();
    campaignOf(state).money = 1_000_000;
    must(state, { type: 'openDistrict', district: 2 });
    const roof = candidateRoofs(state, 'buildLandingPad', 2)[0]!.roof;
    const log: Command[] = [];
    let count = 0;
    const flaky: RunCommand = (command) => {
      log.push(command);
      count += 1;
      return count === 4 ? { ok: false } : run(state)(command);
    };
    const result = buildPadWithFleet(flaky, roof);
    expect(result.done).toBe(false);
    expect(log.map((command) => command.type)).toEqual(['buildLandingPad', 'buyDrone', 'buyDrone', 'buyBay']);
    expect(fleetOf(state, result.station!)).toBe(2);

    const failed = buildPadWithFleet(() => ({ ok: false }), roof);
    expect(failed).toEqual({ done: false, station: null });
  });
});

describe('大学城价签的文字', () => {
  it('四条文字照作者给的写法，还差多少的写法与写字楼区相同', () => {
    expect(STR.hud.campus.open).toBe('开通并配齐 ¥{total}');
    expect(STR.hud.campus.openOnly).toBe('只开通 ¥{price}');
    expect(STR.hud.campus.buildTotal).toBe('建起降点并配 4 架 ¥{price}');
    expect(STR.hud.campus.bundleNote).toBe('配齐指一座起降点和 4 架无人机');
    expect(STR.hud.campus.shortfall).toBe(STR.hud.office.shortfall);
    expect(fmt(STR.hud.campus.open, { total: 4100 })).toBe('开通并配齐 ¥4100');
  });

  it('写字楼区、南岸、东站和水乡的价签文字不变', () => {
    expect(STR.hud.price.openDistrict).toBe('开通{district} ¥{price}');
    expect(STR.hud.office.previewTotal).toBe('开通并配两架 ¥{price}');
    expect(STR.hud.office.buildTotal).toBe('建站并配两架 ¥{price}');
  });
});

describe('大学城价签组最下面一行：只说「配齐」指什么，不再重复主按钮上的价格', () => {
  const NOTE = '配齐指一座起降点和 4 架无人机';

  it('钱够配齐：四行字是主按钮、只开通、没有还差多少、配齐指什么', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = total;
    const tag = campusTag(state);
    expect(campusGroupText(tag.bundle!, tag.price)).toEqual({
      open: `开通并配齐 ¥${total}`, openOnly: `只开通 ¥${opening}`, shortfall: null, note: NOTE,
    });
  });

  it('钱不够配齐：旁边写还差多少，最下面一行不变', () => {
    const state = campusReady();
    const opening = quoteCommand(state, { type: 'openDistrict', district: 2 }).price;
    const total = opening + cheapestPad(state) + landingPadFleetPrice();
    campaignOf(state).money = opening;
    const tag = campusTag(state);
    expect(campusGroupText(tag.bundle!, tag.price)).toEqual({
      open: `开通并配齐 ¥${total}`, openOnly: `只开通 ¥${opening}`, shortfall: `要配齐还差 ¥${total - opening}`, note: NOTE,
    });
  });

  it('最下面一行不含价格：不管余额多少、合计是多少，写的都是同一句', () => {
    const state = campusReady();
    for (const money of [0, 500, 3000, 100_000]) {
      campaignOf(state).money = money;
      const tag = campusTag(state);
      const { note } = campusGroupText(tag.bundle!, tag.price);
      expect(note, `余额 ${money}`).toBe(NOTE);
      expect(note).not.toContain('¥');
      expect(note).not.toContain('合计');
      expect(note).not.toContain(String(tag.bundle!.total));
    }
  });

  it('主按钮上有价格，最下面一行没有：价格只写一次', () => {
    const words = campusGroupText({ total: 4100, shortfall: 0 }, 2600);
    expect(words.open).toContain('¥4100');
    expect(words.note).not.toMatch(/\d{2,}/);
    expect(words.note).toBe(STR.hud.campus.bundleNote);
  });

  it('价签组用这几条文字排版，最下面一行的 data-part 还是 campus-startup-budget，旧的带价格的那一句不再用于界面', () => {
    const ui = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
    const panels = readFileSync(join(ui, 'note-panels.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const group = panels.slice(panels.indexOf('function CampusOpenTag('), panels.indexOf('function OfficePreparation('));
    expect(group).toContain('const words = campusGroupText(bundle, price);');
    expect(group).toMatch(/part="campus-startup-budget">\s*\{words\.note\}/);
    expect(group).toContain('{words.open}');
    expect(group).toContain('{words.openOnly}');
    expect(group).toContain('{words.shortfall}');
    // 界面代码里不再引用那一句（词表里的旧条目留到截图脚本改完再删）
    for (const name of ['note-panels.tsx', 'components.tsx', 'tags.ts', 'state.ts']) {
      expect(readFileSync(join(ui, name), 'utf8'), name).not.toContain('price.campusStartupBudget');
    }
  });
});
