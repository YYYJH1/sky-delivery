import { useState } from 'preact/hooks';
import { STR } from '../content/strings.zh.ts';
import { businessShopCommand } from './business.ts';
import type { BusinessExpansionView, BusinessPanelView, BusinessView } from './business.ts';
import { chargesText } from './forecast.ts';
import type { ForecastInfo } from './forecast.ts';
import { ForecastButton } from './forecast-panel.tsx';
import { Sheet } from './sheets.tsx';
import { actions, businessOpen, businessTab, cityTravel } from './state.ts';
import type { UiData } from './view-model.ts';

const TEXT = STR.business;

function Shops({ view }: { view: BusinessView }) {
  const [picked, setPicked] = useState<number | null>(null);
  const selected = picked ?? view.selectedShop;
  const canConfirm = picked !== null && picked !== view.selectedShop && !view.slotsFull;
  return (
    <div class="business-shops">
      {view.shops.map(({ id, text }) => (
        <button
          type="button"
          key={id}
          class="business-shop"
          aria-pressed={selected === id}
          data-part={`business-shop-${id}`}
          onClick={() => setPicked(id)}
        >
          {text}
        </button>
      ))}
      <button
        type="button"
        class="business-action"
        disabled={!canConfirm}
        data-part={view.signed ? 'business-change-shop' : 'business-sign'}
        onClick={() => {
          if (picked !== null) actions.runBusiness(businessShopCommand(view, picked));
          setPicked(null);
        }}
      >
        {view.signed ? TEXT.changeShop : TEXT.sign}
      </button>
    </div>
  );
}

function Tiers({ view, info }: { view: BusinessView; info: ForecastInfo | null }) {
  return (
    <div class="business-tiers">
      {view.tiers.map(({ tier, label, count, command, forecast }) => (
        <div key={tier} class="business-tier">
          <button type="button" class="business-action" data-part={`business-tier-${tier}`} onClick={() => actions.runBusiness(command)}>
            {label}
          </button>
          <span>{count}</span>
          <ForecastButton info={info} option={forecast} host="business" part={`forecast-business-tier-${tier}`} />
        </div>
      ))}
    </div>
  );
}

const LOCKED = [TEXT.lockedMeal, TEXT.lockedTea, TEXT.lockedNight] as const;

function Specialist({ staff }: { staff: BusinessExpansionView['staff'] }) {
  return (
    <div class="business-specialist" data-part="business-specialist">
      {staff.hire || staff.reason !== null ? (
        <button type="button" class="business-action" data-part="business-hire" disabled={!staff.hire}
          onClick={() => actions.runBusiness({ type: 'hireBusinessSpecialist' })}>{staff.text}</button>
      ) : <div>{staff.text}</div>}
      <div>{staff.effect}</div>
      {staff.reason === null ? null : <div>{staff.reason}</div>}
      {staff.reserve === null ? null : (
        <button type="button" class="business-action" data-part="business-specialist-reserve" aria-pressed={staff.reserve}
          onClick={() => actions.runProcurement({ type: 'setProcurementSpecialistReserve', enabled: !staff.reserve })}>
          {staff.reserve ? STR.procurement.specialistReserveCancel : STR.procurement.specialistReserve}
        </button>
      )}
      {staff.reserveHelp === null ? null : <div data-part="business-specialist-reserve-help">{staff.reserveHelp}</div>}
    </div>
  );
}

function LargeOrder({ offer }: { offer: NonNullable<BusinessExpansionView['offer']> }) {
  return (
    <div data-part="business-large-order">
      <div>{offer.detail}</div>
      <div>{offer.payout}</div>
      <div data-part="business-large-status">{offer.status}</div>
      {offer.accept ? <button type="button" class="business-action" data-part="business-large-accept"
        onClick={() => actions.runBusiness({ type: 'acceptLargeOrder', offerDay: offer.day })}>{TEXT.largeAccept}</button> : null}
    </div>
  );
}

function BusinessLines({ panel, forecast }: { panel: BusinessPanelView; forecast: ForecastInfo | null }) {
  const selected = businessTab.value ?? panel.initialTab;
  const view = panel.lines[selected] ?? null;
  const offer = panel.expansion?.offer ?? null;
  const offerTab = panel.lines.length;
  const tabs = TEXT.lines.slice(0, offerTab + (offer === null ? 0 : 1));
  return (
    <Sheet kind="strip" seed={24} class="block paper upgrades business" part="business">
      <div class="business-head">
        <div class="business-title">{TEXT.title}</div>
        <div data-part="business-slots">{panel.slots}</div>
        {forecast === null || view === null || view.tiers.every((tier) => tier.forecast === null)
          ? null : <div class="forecast-head">{chargesText(forecast)}</div>}
      </div>
      <div class="business-tabs">
        {tabs.map((name, line) => (
          <button type="button" class="business-action" key={line} aria-pressed={line === selected}
            data-part={`business-tab-${line}`} onClick={() => { businessTab.value = line; }}>
            {name}{panel.actionTabs.includes(line)
              ? <span class="business-tab-pending" data-part={`business-tab-pending-${line}`}>{TEXT.tabPending}</span> : null}
          </button>
        ))}
      </div>
      {selected === offerTab && offer !== null ? <LargeOrder offer={offer} />
        : view === null ? <div data-part="business-locked">{selected === 1 && cityTravel.value.current === 'waterTown' ? STR.city.marketTea : LOCKED[selected]}</div>
          : <BusinessBody key={selected} view={view} forecast={forecast} />}
      {panel.expansion === undefined ? null : <Specialist staff={panel.expansion.staff} />}
    </Sheet>
  );
}

function BusinessBody({ view, forecast }: { view: BusinessView; forecast: ForecastInfo | null }) {
  const { retry, autoSign, sign, end, toggle } = view;
  return (
    <>
      {view.description === null ? null : <div class="business-dispatch">{view.description}</div>}
      {view.trial.map((line) => <div key={line} data-part="business-trial">{line}</div>)}
      {retry === null ? null : (
        <div class="business-actions">
          <button type="button" class="business-action" data-part="business-retry" onClick={() => actions.runBusiness(retry.command)}>
            {retry.label}
          </button>
          {autoSign === null ? null : (
            <button type="button" class="business-action" data-part="business-trial-auto-sign" title={TEXT.trialSignWaiting}
              onClick={() => actions.runBusiness(autoSign.command)}>{autoSign.label}</button>
          )}
        </div>
      )}
      {view.active.map((line) => <div key={line} data-part="business-active">{line}</div>)}
      {view.effective.map((line) => <div key={line} class="business-effective" data-part="business-effective">{line}</div>)}
      {view.slotsNotice === null ? null : <div data-part="business-slots-full">{view.slotsNotice}</div>}
      {view.shops.length === 0 ? null : <Shops key={view.signed ? 'signed' : 'trial'} view={view} />}
      {sign === null ? null : <button type="button" class="business-action" data-part="business-sign" disabled={view.slotsFull}
        onClick={() => actions.runBusiness(sign)}>{TEXT.sign}</button>}
      {view.tiers.length === 0 ? null : <Tiers view={view} info={forecast} />}
      <div class="business-actions">
        {toggle === null ? null : (
          <button type="button" class="business-action" data-part="business-toggle" onClick={() => actions.runBusiness(toggle.command)}>
            {toggle.label}
          </button>
        )}
        {end === null ? null : (
          <button type="button" class="business-action" data-part="business-end" onClick={() => actions.runBusiness(end)}>
            {TEXT.end}
          </button>
        )}
      </div>
    </>
  );
}

export function BusinessPanel({ d }: { d: UiData }) {
  return d.businessPanel === null || !businessOpen.value ? null : <BusinessLines panel={d.businessPanel} forecast={d.forecast} />;
}
