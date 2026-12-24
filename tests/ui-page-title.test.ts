// 页面的标题：完整版就是游戏名，试玩版在游戏名后面接试玩版标记，中文和英文各取各的词表。浏览器的标签页和桌面版的窗口都显示它。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EN } from '../src/content/strings.en.ts';
import { STR, overlay } from '../src/content/strings.ts';
import { ZH } from '../src/content/strings.zh.ts';
import { pageTitle } from '../src/ui/title.ts';

const ENGLISH = overlay(ZH.STR, EN.STR);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('页面的标题', () => {
  it('完整版就是游戏名', () => {
    expect(pageTitle(false)).toBe(STR.shell.title.name);
    expect(pageTitle(false)).toBe('楼顶外卖站');
    expect(pageTitle(false, ENGLISH)).toBe('Rooftop Takeout');
  });

  it('试玩版在游戏名后面空一格接试玩版标记', () => {
    expect(pageTitle(true)).toBe('楼顶外卖站 试玩版');
    expect(pageTitle(true, ENGLISH)).toBe('Rooftop Takeout Demo');
  });

  it('按试玩版和英文浏览器载入时，当前语言的词表拼出英文标题', async () => {
    vi.resetModules();
    vi.stubGlobal('__SKY_DEMO__', true);
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    const title = await import('../src/ui/title.ts');
    const { DEMO } = await import('../src/content/edition.ts');
    expect(title.pageTitle(DEMO)).toBe('Rooftop Takeout Demo');
  });

  it('入口按这一版设页面标题', () => {
    const entry = readFileSync(new URL('../src/ui/main.tsx', import.meta.url), 'utf8');
    expect(entry).toContain('document.title = pageTitle(DEMO);');
  });
});
