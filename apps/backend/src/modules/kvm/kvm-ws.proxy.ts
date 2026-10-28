import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import * as net from 'net';
import { WebSocketServer, WebSocket } from 'ws';
import { KvmService } from './kvm.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { ByteReader, bridgeRfbAuth } from './rfb-auth-bridge';
import { RecordingService, type Recorder } from './recording.service';

export const KVM_WS_PATH = '/kvm/ws';

/**
 * websockify-style bridge: a browser WebSocket (noVNC) on `/kvm/ws?sessionId=…&token=…`
 * is piped byte-for-byte to the BMC's VNC/KVM TCP port recorded on the session.
 */
@Injectable()
export class KvmWsProxy implements OnModuleInit {
  private readonly logger = new Logger(KvmWsProxy.name);
  private readonly wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly kvmService: KvmService,
    private readonly tunnel: AgentTunnelService,
    private readonly recordings: RecordingService,
  ) {}

  onModuleInit() {
    const server = this.adapterHost.httpAdapter?.getHttpServer?.();
    if (!server?.on) {
      this.logger.warn('HTTP server not available; KVM WebSocket proxy disabled');
      return;
    }

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== KVM_WS_PATH) return; // socket.io and others handle their own paths

      const sessionId = url.searchParams.get('sessionId') ?? '';
      const token = url.searchParams.get('token') ?? '';
      if (!this.kvmService.validateToken(sessionId, token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      const forwarded = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim();
      const clientIp = forwarded || req.socket.remoteAddress || undefined;
      this.wss.handleUpgrade(req, socket, head, (ws) => this.bridge(ws, sessionId, clientIp));
    });

    this.logger.log(`KVM WebSocket proxy listening on ${KVM_WS_PATH}`);
  }

  private bridge(ws: WebSocket, sessionId: string, clientIp?: string) {
    let session;
    try {
      session = this.kvmService.getSession(sessionId);
    } catch (err) {
      ws.close(4401, err instanceof Error ? err.message : 'Invalid session');
      return;
    }

    let tcp: Duplex | null = null;
    let closed = false;
    const early: Buffer[] = []; // browser frames that arrive before the target connection is up
    // Traffic counters: a BMC that sends only a few hundred bytes after the handshake is sending no video
    const stats = { fromBmc: 0, fromBrowser: 0, started: Date.now() };
    const head: Buffer[] = []; // first bytes from the BMC: a refusal carries its reason as text
    const report = (when: string) => {
      const text = stats.fromBmc < 400 ? Buffer.concat(head).toString('latin1').replace(/[^ -~]+/g, ' ').trim() : '';
      this.logger.log(`KVM session ${sessionId} ${when}: BMC sent ${stats.fromBmc} bytes, browser sent ${stats.fromBrowser} bytes in ${Math.round((Date.now() - stats.started) / 1000)} s${text ? ` [BMC said: ${text}]` : ''}`);
    };
    const probe = setTimeout(() => report('after 20 s'), 20_000);
    probe.unref?.();
    // Shared console links: IronWatch answers the BMC's VNC password itself and the browser connects without one
    const authMode = !!session.vncPassword;
    const browserIn = new ByteReader();
    const bmcIn = new ByteReader();
    let piping = !authMode;
    let stopTimer: NodeJS.Timeout | null = null;
    // Screen recording: everything sent to the browser (keystrokes from the browser are never recorded)
    let recorder: Recorder | null = null;
    void this.recordings.start(session, clientIp).then((r) => {
      if (closed) void r?.end();
      else recorder = r;
    });
    const toBrowser = (b: Buffer) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(b, { binary: true });
      recorder?.write(b);
    };
    const onTerminate = (id: string, why: string) => {
      if (id === sessionId) shutdown(4001, why);
    };
    this.kvmService.events.on('terminate', onTerminate);
    const shutdown = (code: number, reason: string) => {
      if (closed) return;
      closed = true;
      clearTimeout(probe);
      if (stopTimer) clearTimeout(stopTimer);
      this.kvmService.events.off('terminate', onTerminate);
      this.kvmService.events.emit('closed', sessionId);
      browserIn.fail(new Error(reason));
      bmcIn.fail(new Error(reason));
      report(`closed (${reason})`);
      void recorder?.end();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(code, reason.slice(0, 120));
      tcp?.destroy();
    };

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
      stats.fromBrowser += buf.length;
      if (!piping) return browserIn.push(buf);
      if (!tcp) early.push(buf);
      else if (!tcp.destroyed) tcp.write(buf);
    });
    ws.on('close', () => shutdown(1000, 'client closed'));
    ws.on('error', (err) => shutdown(1011, err.message));
    if (session.stopAt) {
      stopTimer = setTimeout(() => shutdown(4000, 'The console time is up'), Math.max(0, session.stopAt.getTime() - Date.now()));
    }

    // Directly, or through the DC agent when the BMC sits on a remote data-center network;
    // a universal-console browser is IronWatch's own container on the internal network
    const target: Promise<Duplex> = session.local
      ? new Promise((resolve, reject) => {
          const s = net.connect({ host: session.host, port: session.port }, () => resolve(s));
          s.once('error', reject);
        })
      : this.tunnel.connect(session.agentId, session.host, session.port);
    target.then(
      (stream) => {
        if (closed) return void stream.destroy();
        tcp = stream;
        if (stream instanceof net.Socket) stream.setNoDelay(true);
        this.logger.log(`KVM session ${sessionId}: bridged to ${session.host}:${session.port}${session.agentId ? ' via DC agent' : ''}`);
        stream.on('data', (chunk: Buffer) => {
          if (stats.fromBmc < 400) head.push(chunk.subarray(0, 400 - stats.fromBmc));
          stats.fromBmc += chunk.length;
          if (!piping) return bmcIn.push(chunk);
          toBrowser(chunk);
        });
        stream.on('error', (err) => {
          this.logger.warn(`KVM session ${sessionId}: TCP error ${err.message}`);
          shutdown(1011, `KVM target error: ${err.message}`);
        });
        stream.on('close', () => shutdown(1000, 'KVM target closed the connection'));
        for (const buf of early.splice(0)) stream.write(buf);
        if (authMode) {
          const timeout = setTimeout(() => shutdown(4408, 'The BMC did not finish the VNC login in time'), 20_000);
          bridgeRfbAuth({
            bmc: bmcIn,
            browser: browserIn,
            toBmc: (b) => stream.write(b),
            toBrowser,
            password: session.vncPassword!,
          }).then(
            () => {
              clearTimeout(timeout);
              piping = true;
              const fromBrowser = browserIn.rest();
              if (fromBrowser.length) stream.write(fromBrowser);
              const fromBmc = bmcIn.rest();
              if (fromBmc.length) toBrowser(fromBmc);
            },
            (err: Error) => {
              clearTimeout(timeout);
              this.logger.warn(`KVM session ${sessionId}: VNC login failed: ${err.message}`);
              shutdown(4403, err.message);
            },
          );
        }
      },
      (err: Error) => {
        this.logger.warn(`KVM session ${sessionId}: cannot reach ${session.host}:${session.port}: ${err.message}`);
        shutdown(1011, `KVM target error: ${err.message}`);
      },
    );
  }
}
