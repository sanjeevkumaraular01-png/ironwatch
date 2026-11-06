import { Duplex } from 'stream';

/**
 * Wire protocol between IronWatch and a DC agent, over one WebSocket:
 *   text frames   JSON control messages ({ t: 'open' | 'opened' | 'close' | 'error' | 'probe' | ... })
 *   binary frames [u32 big-endian channel id][payload] carrying TCP bytes for that channel
 * Each channel is one TCP connection the agent opened inside its data center.
 */
export type ControlMessage =
  | { t: 'hello'; token: string; version?: string; hostname?: string; networks?: string[]; ports?: number[]; storage?: boolean }
  | { t: 'welcome'; agentId: string; name: string; heartbeatSec?: number }
  // Application-level heartbeat from the agent (WebSocket ping/pong covers the other direction)
  | { t: 'ping'; ts?: number }
  | { t: 'pong'; ts?: number }
  | { t: 'open'; ch: number; host: string; port: number; udp?: boolean }
  | { t: 'opened'; ch: number }
  | { t: 'close'; ch: number }
  | { t: 'error'; ch: number; msg: string }
  | { t: 'probe'; id: number; host: string; port: number; timeoutMs: number }
  | { t: 'probe-result'; id: number; ok: boolean; ms?: number; msg?: string }
  // Agent 1.3+: the ARP cache of the machine the agent runs on, limited to its ALLOW_NETWORKS
  | { t: 'arp'; id: number }
  | { t: 'arp-result'; id: number; ok: boolean; entries?: Array<{ ip: string; mac: string; dev?: string }>; msg?: string }
  // Agent 1.4+ with STORAGE_NODE=1: fixed storage operations (preflight, install, status), progress while they run
  | { t: 'storage'; id: number; op: string; args?: Record<string, unknown> }
  | { t: 'storage-progress'; id: number; step: string; message: string }
  | { t: 'storage-result'; id: number; ok: boolean; data?: unknown; msg?: string };

export function dataFrame(ch: number, payload: Buffer): Buffer {
  const head = Buffer.allocUnsafe(4);
  head.writeUInt32BE(ch, 0);
  return Buffer.concat([head, payload]);
}

export function parseDataFrame(frame: Buffer): { ch: number; payload: Buffer } | null {
  if (frame.length < 4) return null;
  return { ch: frame.readUInt32BE(0), payload: frame.subarray(4) };
}

/**
 * One tunnelled TCP connection, as a Duplex stream. It also carries the few socket methods
 * Node's http/https clients call (setTimeout, setNoDelay, ...), so it can stand in for a socket.
 */
export class AgentChannel extends Duplex {
  private closedRemotely = false;

  constructor(
    readonly ch: number,
    private readonly sendFrame: (frame: Buffer) => void,
    private readonly sendControl: (msg: ControlMessage) => void,
    private readonly onGone: (ch: number) => void,
  ) {
    super({ allowHalfOpen: false });
  }

  /** Bytes arriving from the agent */
  deliver(payload: Buffer) {
    this.push(payload);
  }

  /** The agent closed or lost the TCP connection */
  remoteClosed(err?: Error) {
    this.closedRemotely = true;
    if (err) this.destroy(err);
    else {
      this.push(null);
      this.destroy();
    }
  }

  override _read() {
    // data is pushed as it arrives from the agent
  }

  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    try {
      this.sendFrame(dataFrame(this.ch, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      cb();
    } catch (err) {
      cb(err as Error);
    }
  }

  override _final(cb: (err?: Error | null) => void) {
    if (!this.closedRemotely) this.sendControl({ t: 'close', ch: this.ch });
    cb();
  }

  override _destroy(err: Error | null, cb: (err?: Error | null) => void) {
    if (!this.closedRemotely) {
      try {
        this.sendControl({ t: 'close', ch: this.ch });
      } catch {
        // agent already gone
      }
    }
    this.onGone(this.ch);
    cb(err);
  }

  // Socket-like no-ops used by http/https clients
  setTimeout(_ms: number, cb?: () => void) {
    if (cb) this.once('timeout', cb);
    return this;
  }
  setNoDelay() {
    return this;
  }
  setKeepAlive() {
    return this;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
}
