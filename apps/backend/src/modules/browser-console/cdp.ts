import * as http from 'http';
import WebSocket from 'ws';

/** Minimal Chrome DevTools Protocol client: enough to steer and wipe an IronWatch console browser. */

function getJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 5000 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body) as T);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('browser did not answer')));
    req.on('error', reject);
  });
}

export interface CdpTarget {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

/** Browser control address: Chromium only answers when addressed by IP, and reports 127.0.0.1 internally. */
export class CdpBrowser {
  constructor(private readonly ip: string, private readonly port = 9223) {}

  private fix(wsUrl: string) {
    return wsUrl.replace(/^ws:\/\/[^/]+/, `ws://${this.ip}:${this.port}`);
  }

  async alive() {
    try {
      await getJson(`http://${this.ip}:${this.port}/json/version`);
      return true;
    } catch {
      return false;
    }
  }

  targets() {
    return getJson<CdpTarget[]>(`http://${this.ip}:${this.port}/json/list`);
  }

  /** Runs one command on the browser itself (not a page). */
  async browserCommand(method: string, params: Record<string, unknown> = {}) {
    const v = await getJson<{ webSocketDebuggerUrl: string }>(`http://${this.ip}:${this.port}/json/version`);
    return send(this.fix(v.webSocketDebuggerUrl), method, params);
  }

  async pageCommand(target: CdpTarget, method: string, params: Record<string, unknown> = {}) {
    if (!target.webSocketDebuggerUrl) throw new Error('page has no control address');
    return send(this.fix(target.webSocketDebuggerUrl), method, params);
  }

  /** Puts a page's window full screen and in front (the console viewer fills the streamed screen). */
  async fullscreen(target: CdpTarget) {
    const { windowId } = (await this.browserCommand('Browser.getWindowForTarget', { targetId: target.id })) as { windowId: number };
    await this.browserCommand('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    await this.pageCommand(target, 'Page.bringToFront').catch(() => undefined);
  }
}

function send(url: string, method: string, params: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { handshakeTimeout: 5000 });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`${method}: no answer from the browser`));
    }, 10_000);
    ws.on('open', () => ws.send(JSON.stringify({ id: 1, method, params })));
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (msg.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    });
    ws.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
