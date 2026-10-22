import { ConsoleLogger } from '@nestjs/common';

/**
 * In-process records of background work and errors, filled without dependency injection so the logger,
 * the exception filter and scheduled methods can all report into it. The System module stores and serves them.
 */

export interface JobRecord {
  name: string;
  schedule: string;
  runs: number;
  failures: number;
  running: boolean;
  lastStart?: Date;
  lastEnd?: Date;
  lastMs?: number;
  lastError?: string;
}

export interface CapturedError {
  level: 'error';
  context?: string;
  message: string;
  stack?: string;
  at: Date;
}

export const jobRegistry = new Map<string, JobRecord>();

/** Errors waiting to be written; the System module drains it every few seconds. */
export const errorQueue: CapturedError[] = [];
const MAX_QUEUE = 500;

export function captureError(e: Omit<CapturedError, 'at' | 'level'>) {
  if (errorQueue.length >= MAX_QUEUE) return;
  errorQueue.push({ level: 'error', at: new Date(), message: e.message.slice(0, 2000), context: e.context?.slice(0, 120), stack: e.stack?.slice(0, 4000) });
}

/**
 * Marks a scheduled method as a system job: its runs, duration and last error show in Tools → System jobs.
 * Errors are recorded and re-thrown.
 */
export function Tracked(name: string, schedule: string): MethodDecorator {
  return (_target, _key, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: unknown[]) => unknown;
    jobRegistry.set(name, jobRegistry.get(name) ?? { name, schedule, runs: 0, failures: 0, running: false });
    descriptor.value = async function (this: unknown, ...args: unknown[]) {
      const rec = jobRegistry.get(name)!;
      rec.running = true;
      rec.lastStart = new Date();
      try {
        const out = await original.apply(this, args);
        rec.lastError = undefined;
        return out;
      } catch (err) {
        rec.failures++;
        rec.lastError = err instanceof Error ? err.message : String(err);
        captureError({ context: `job:${name}`, message: rec.lastError, stack: err instanceof Error ? err.stack : undefined });
        throw err;
      } finally {
        rec.runs++;
        rec.running = false;
        rec.lastEnd = new Date();
        rec.lastMs = rec.lastEnd.getTime() - rec.lastStart!.getTime();
      }
    };
    return descriptor;
  };
}

/** Nest's console logger that also keeps every error line for Tools → Error logs. */
export class CapturingLogger extends ConsoleLogger {
  override error(message: unknown, ...rest: unknown[]) {
    super.error(message, ...(rest as []));
    const stack = rest.find((r) => typeof r === 'string' && r.includes('\n    at ')) as string | undefined;
    const context = [...rest].reverse().find((r) => typeof r === 'string' && r !== stack) as string | undefined;
    captureError({ context: context ?? this.context, message: message instanceof Error ? message.message : String(message), stack: message instanceof Error ? message.stack : stack });
  }
}
