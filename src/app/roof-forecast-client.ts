import { ForecastCancelled } from './forecast-client.ts';
import type { RoofForecastResult } from './roof-forecast.ts';
import type { RoofReply, RoofRequest } from './roof-worker.ts';

interface RoofWorker {
  postMessage(request: RoofRequest): void;
  terminate(): void;
  onmessage: ((event: { data: RoofReply }) => void) | null;
  onerror: (() => void) | null;
}

declare const Worker: new (url: URL, options: { type: 'module' }) => RoofWorker;

export interface RoofForecastHandle {
  readonly promise: Promise<RoofForecastResult[]>;
  cancel(): void;
}

export function requestRoofForecast(request: RoofRequest): RoofForecastHandle {
  const worker = new Worker(new URL('./roof-worker.ts', import.meta.url), { type: 'module' });
  let cancel = (): void => undefined;
  const promise = new Promise<RoofForecastResult[]>((resolve, reject) => {
    let active = true;
    const finish = (): boolean => {
      if (!active) return false;
      active = false;
      worker.terminate();
      return true;
    };
    cancel = () => {
      if (finish()) reject(new ForecastCancelled());
    };
    worker.onmessage = ({ data }) => {
      if (!finish()) return;
      if (data.ok) resolve(data.results);
      else reject(new Error('roof forecast failed'));
    };
    worker.onerror = () => {
      if (finish()) reject(new Error('roof forecast worker failed'));
    };
    try {
      worker.postMessage(request);
    } catch (error) {
      if (finish()) reject(error);
    }
  });
  return { promise, cancel };
}
