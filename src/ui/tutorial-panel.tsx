import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { STR } from '../content/strings.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, tutorialView } from './state.ts';
import type { TutorialTopicId } from './tutorial.ts';

const TEXT = STR.tutorial;

export function TutorialGuide() {
  const view = tutorialView.value;
  const [pinned, setPinned] = useState<TutorialTopicId | null>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => selectedButton.current?.focus(), []);
  if (view === null) return null;

  const first = view.topics[0];
  const active = view.topics.find(({ id }) => id === (pinned ?? view.coach?.id))
    ?? (first?.status === 'locked' ? first : view.topics.find(({ status }) => status === 'ready')) ?? first;
  const selected = active === undefined ? null : TEXT.topics[active.id];
  const when = active?.id === 'canAddBay' && view.buyOnceAffordable ? TEXT.onceAffordable : selected?.when;

  return (
    <div class="menu-corner tutorial-guide-corner">
      <Sheet kind="strip" seed={77} class="block paper menu tutorial-guide" part="tutorial-guide"
        attrs={{ role: 'region', 'aria-labelledby': 'tutorial-guide-title' }}>
        <div class="panel-heading menu-heading">
          <strong id="tutorial-guide-title">{TEXT.title}</strong>
          <PanelClose part="guide-close" onClose={actions.closeGuide} inline />
        </div>
        <div class="tutorial-guide-content">
          <div class="tutorial-guide-controls">
            <p>{TEXT.intro}</p>
            <button type="button" class="business-action" data-part="guide-toggle" aria-pressed={view.enabled} onClick={actions.toggleTutorial}>
              {view.enabled ? TEXT.hide : TEXT.show}
            </button>
          </div>
          <div class="tutorial-guide-topics">
            <nav class="tutorial-guide-list" aria-label={TEXT.title}>
              {view.topics.map(({ id, status }) => {
                const isSelected = active?.id === id;
                return <button key={id} type="button" class="tutorial-topic-button" data-part={`guide-topic-${id}`} data-status={status}
                  aria-pressed={isSelected} aria-controls="tutorial-detail" ref={isSelected ? selectedButton : undefined}
                  onClick={() => setPinned(id)}>
                  <span>{TEXT.topics[id].title}</span>
                  <small>{TEXT[status]}</small>
                </button>;
              })}
            </nav>
            {selected === null ? null : (
              <section class="tutorial-guide-detail" data-part="guide-topic-detail" id="tutorial-detail" aria-labelledby="tutorial-detail-title">
                <h3 id="tutorial-detail-title">{selected.title}</h3>
                <p>{selected.body}</p>
                {active?.status === 'locked' ? <p class="tutorial-unlock">{TEXT.sectionClosed} · {when}</p> : null}
              </section>
            )}
          </div>
        </div>
      </Sheet>
    </div>
  );
}
