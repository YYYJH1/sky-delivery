import type { SimState } from '../core/index.ts';
import { workerEnv } from './browser.ts';
import { classifyRoofs, roofForecast } from './roof-forecast.ts';
import type { RoofForecastResult } from './roof-forecast.ts';

export interface RoofRequest {
  readonly state: SimState;
  readonly roofs: readonly number[];
}

export type RoofReply = { readonly ok: true; readonly results: RoofForecastResult[] } | { readonly ok: false };

const env = workerEnv();
if (env !== null) {
  env.addEventListener('message', ({ data }) => {
    const { state, roofs } = data as RoofRequest;
    let reply: RoofReply;
    try {
      reply = { ok: true, results: classifyRoofs(roofForecast(state, roofs), 'worseOnly') };
    } catch {
      reply = { ok: false };
    }
    env.postMessage(reply);
  });
}
