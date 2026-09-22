import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import * as net from 'net';
import { WebSocketServer, WebSocket } from 'ws';
import { KvmService } from './kvm.service';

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

      this.wss.handleUpgrade(req, socket, head, (ws) => this.bridge(ws, sessionId));
    });

    this.logger.log(`KVM WebSocket proxy listening on ${KVM_WS_PATH}`);
  }

  private bridge(ws: WebSocket, sessionId: string) {
    let session;
    try {
      session = this.kvmService.getSession(sessionId);
    } catch (err) {
      ws.close(4401, err instanceof Error ? err.message : 'Invalid session');
      return;
    }

    const tcp = net.connect({ host: session.host, port: session.port });
    tcp.setNoDelay(true);
    let closed = false;
    const shutdown = (code: number, reason: string) => {
      if (closed) return;
      closed = true;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(code, reason.slice(0, 120));
      tcp.destroy();
    };

    tcp.on('connect', () => this.logger.log(`KVM session ${sessionId}: bridged to ${session.host}:${session.port}`));
    tcp.on('data', (chunk: Buffer) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(chunk, { binary: true });
    });
    tcp.on('error', (err) => {
      this.logger.warn(`KVM session ${sessionId}: TCP error ${err.message}`);
      shutdown(1011, `KVM target error: ${err.message}`);
    });
    tcp.on('close', () => shutdown(1000, 'KVM target closed the connection'));

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      if (tcp.destroyed) return;
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
      tcp.write(buf);
    });
    ws.on('close', () => shutdown(1000, 'client closed'));
    ws.on('error', (err) => shutdown(1011, err.message));
  }
}
