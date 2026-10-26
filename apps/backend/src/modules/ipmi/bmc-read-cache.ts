import { Injectable, Optional } from '@nestjs/common';
import { EventsGateway } from '../events/events.gateway';

interface Entry {
  data?: unknown;
  at?: number;
  pending?: Promise<unknown>;
}

/** How long a reading counts as current; older ones are still shown at once while a new read runs. */
export const FRESH_MS: Record<string, number> = { status: 20_000, power: 20_000, sensors: 45_000, sel: 120_000 };
/** Readings older than this are not shown at all (the page waits for the BMC). */
const MAX_AGE_MS = 30 * 60_000;

/**
 * Last BMC readings per server (stale-while-revalidate). A page gets the last reading immediately instead of
 * waiting 5-40 s for the BMC; when it is old, a new read runs in the background and the browser is told
 * ("bmc:refreshed") to fetch it. One read per server and kind at a time, however many people look.
 */
@Injectable()
export class BmcReadCache {
  private readonly entries = new Map<string, Entry>();

  constructor(@Optional() private readonly events?: EventsGateway) {}

  async read<T>(orgId: string, assetId: string, kind: string, fetch: () => Promise<T>, opts: { fresh?: boolean } = {}): Promise<T> {
    const key = `${orgId}:${assetId}:${kind}`;
    const e = this.entries.get(key) ?? {};
    this.entries.set(key, e);
    const age = e.at ? Date.now() - e.at : Infinity;

    if (!opts.fresh && e.at && age < (FRESH_MS[kind] ?? 30_000)) return e.data as T;

    const run = () => {
      e.pending ??= fetch()
        .then((data) => {
          e.data = data;
          e.at = Date.now();
          return data;
        })
        .finally(() => {
          e.pending = undefined;
        });
      return e.pending as Promise<T>;
    };

    if (!opts.fresh && e.at && age < MAX_AGE_MS) {
      // Old but usable: answer now, refresh behind the scenes
      if (!e.pending) {
        run()
          .then(() => this.events?.emitToOrg(orgId, 'bmc:refreshed', { assetId, kind }))
          .catch(() => undefined);
      }
      return e.data as T;
    }
    return run();
  }

  /** After a power action the old power state and sensors are wrong. */
  forget(orgId: string, assetId: string) {
    for (const key of this.entries.keys()) if (key.startsWith(`${orgId}:${assetId}:`)) this.entries.delete(key);
  }
}
