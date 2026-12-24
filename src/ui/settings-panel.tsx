// 设置页：四根音量滑杆（总音量、音效、环境声、音乐），声音开关，窗口不在前面时是否静音，全屏，语言，最后一行是版本号。
// 语言一行只在可选的语言不止一种时出现，挑战进行中不出现：换语言要重新载入页面，这一关会从头开始。
// 版本号取自 package.json 的 version，只取这一个名字，打包时别的字段不带进去。试玩版在版本号后面写明是试玩版。
// 沿用现有面板的纸样式，从游戏菜单和从标题画面都能打开。改动立刻生效并保存，右上角有「关闭」，Esc 也能关。
// 部件只读 state.ts 里的界面状态，点击交给 actions。文字全部取自词表。
import { useLayoutEffect, useRef } from 'preact/hooks';
import { DEMO } from '../content/edition.ts';
import { LANGUAGE, LANGUAGES } from '../content/language.ts';
import { LANGUAGE_NAMES, STR, fmt } from '../content/strings.ts';
import { version } from '../../package.json';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, challengePanel, fullscreenAvailable, fullscreenOn, soundSettings } from './state.ts';
import { VOLUME_SLIDERS, toPercent, volumePatch } from './sound-settings.ts';
import type { VolumeKey } from './sound-settings.ts';

const TEXT = STR.shell.settings;
/** 版本号一行写的字。 */
const VERSION_LINE = DEMO ? fmt(STR.demo.version, { version }) : version;

const LABELS: Readonly<Record<VolumeKey, string>> = {
  volume: TEXT.master,
  effectsVolume: TEXT.effects,
  ambientVolume: TEXT.ambient,
  musicVolume: TEXT.music,
};

const PARTS: Readonly<Record<VolumeKey, string>> = {
  volume: 'settings-volume',
  effectsVolume: 'settings-effects',
  ambientVolume: 'settings-ambient',
  musicVolume: 'settings-music',
};

export function SettingsPanel() {
  const sound = soundSettings.value;
  const first = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => first.current?.focus(), []);
  return (
    <div class="menu-corner settings-corner">
      <Sheet kind="strip" seed={122} class="block paper menu settings-panel" part="settings-panel"
        attrs={{ role: 'region', 'aria-labelledby': 'settings-title' }}>
        <div class="panel-heading menu-heading">
          <strong id="settings-title">{TEXT.title}</strong>
          <PanelClose part="settings-close" label={TEXT.close} onClose={actions.closeSettings} inline />
        </div>
        <div class="settings-body">
          {VOLUME_SLIDERS.map(({ key, preview }, i) => {
            const percent = toPercent(sound[key]);
            return (
              <label key={key} class="settings-row">
                <span class="settings-name">{LABELS[key]}</span>
                <input type="range" class="settings-slider" data-part={PARTS[key]} min="0" max="100" step="1" value={percent}
                  aria-label={LABELS[key]} ref={i === 0 ? first : undefined}
                  onInput={(event) => actions.setSound(volumePatch(key, Number(event.currentTarget.value)))}
                  onChange={preview ? () => actions.previewSound() : undefined} />
                <output class="settings-value">{percent}</output>
              </label>
            );
          })}
          <div class="settings-row">
            <span class="settings-name">{TEXT.sound}</span>
            <label class="settings-control settings-check">
              <input type="checkbox" class="settings-box" data-part="settings-sound" checked={sound.enabled}
                onChange={(event) => actions.setSound({ enabled: event.currentTarget.checked })} />
              <span>{TEXT.soundOn}</span>
            </label>
          </div>
          <div class="settings-row">
            <span class="settings-name" />
            <label class="settings-control settings-check">
              <input type="checkbox" class="settings-box" data-part="settings-mute-on-blur" checked={sound.muteOnBlur}
                onChange={(event) => actions.setSound({ muteOnBlur: event.currentTarget.checked })} />
              <span>{TEXT.muteOnBlur}</span>
            </label>
          </div>
          {fullscreenAvailable.value ? (
            <div class="settings-row">
              <span class="settings-name">{TEXT.fullscreen}</span>
              <span class="settings-control">
                <button type="button" class="business-action settings-button" data-part="settings-fullscreen" onClick={actions.toggleFullscreen}>
                  {fullscreenOn.value ? TEXT.exitFullscreen : TEXT.enterFullscreen}
                </button>
              </span>
            </div>
          ) : null}
          {LANGUAGES.length > 1 && challengePanel.value === null ? (
            <div class="settings-row" data-part="settings-language">
              <span class="settings-name">{TEXT.language}</span>
              <span class="settings-control">
                {LANGUAGES.map((language) => (
                  <button key={language} type="button" class="business-action settings-button" data-part={'settings-language-' + language}
                    aria-pressed={language === LANGUAGE} onClick={() => actions.setLanguage(language)}>
                    {LANGUAGE_NAMES[language]}
                  </button>
                ))}
              </span>
            </div>
          ) : null}
          <div class="settings-row">
            <span class="settings-name">{TEXT.version}</span>
            <span class="settings-control" data-part="settings-version">{VERSION_LINE}</span>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
