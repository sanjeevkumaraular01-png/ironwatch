import * as http from 'http';
import * as net from 'net';
import type { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { AgentTunnelService, AGENT_WS_PATH, hashAgentToken } from './agent-tunnel.service';
import { dataFrame, parseDataFrame } from './agent-channel';

const TOKEN = 'iwa_test-token';

/** Minimal agent: same protocol as agent/ironwatch-agent.mjs, relaying to real TCP sockets. */
function runFakeAgent(url: string, token = TOKEN) {
  const ws = new WebSocket(url);
  const socks = new Map<number, net.Socket>();
  const welcomed = new Promise<void>((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token, version: 'test', hostname: 'dc1', networks: ['127.0.0.0/8'] })));
    ws.on('close', (code) => reject(new Error(`closed ${code}`)));
    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        const f = parseDataFrame(data);
        if (f) socks.get(f.ch)?.write(f.payload);
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.t === 'welcome') resolve();
      if (msg.t === 'open') {
        const s = net.connect({ host: msg.host, port: msg.port });
        socks.set(msg.ch, s);
        s.on('connect', () => ws.send(JSON.stringify({ t: 'opened', ch: msg.ch })));
        s.on('data', (d) => ws.send(dataFrame(msg.ch, d)));
        s.on('error', (e) => ws.send(JSON.stringify({ t: 'error', ch: msg.ch, msg: e.message })));
        s.on('close', () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'close', ch: msg.ch })));
      }
      if (msg.t === 'close') socks.get(msg.ch)?.end();
      if (msg.t === 'probe') {
        const s = net.connect({ host: msg.host, port: msg.port });
        s.once('connect', () => (s.destroy(), ws.send(JSON.stringify({ t: 'probe-result', id: msg.id, ok: true }))));
        s.once('error', () => ws.send(JSON.stringify({ t: 'probe-result', id: msg.id, ok: false })));
      }
    });
  });
  return { ws, welcomed, stop: () => (socks.forEach((s) => s.destroy()), ws.close()) };
}

describe('AgentTunnelService', () => {
  let server: http.Server;
  let echo: net.Server;
  let echoPort: number;
  let wsUrl: string;
  let tunnel: AgentTunnelService;
  const prisma = {
    agent: {
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) =>
        where.tokenHash === hashAgentToken(TOKEN) ? { id: 'agent1', organizationId: 'org1', name: 'Yotta NM1' } : null,
      ),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({})),
    },
  };

  beforeAll(async () => {
    echo = net.createServer((s) => s.pipe(s));
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
    echoPort = (echo.address() as AddressInfo).port;

    server = http.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    wsUrl = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${AGENT_WS_PATH}`;
    tunnel = new AgentTunnelService({ httpAdapter: { getHttpServer: () => server } } as never, prisma as never);
    tunnel.onModuleInit();
  });

  afterAll(async () => {
    tunnel.onModuleDestroy();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await new Promise((r) => echo.close(r));
  });

  it('rejects an unknown token', async () => {
    const agent = runFakeAgent(wsUrl, 'iwa_wrong');
    await expect(agent.welcomed).rejects.toThrow('closed 4401');
    expect(tunnel.isOnline('agent1')).toBe(false);
  });

  it('relays TCP through a connected agent and probes from inside the DC', async () => {
    const agent = runFakeAgent(wsUrl);
    await agent.welcomed;
    expect(tunnel.isOnline('agent1')).toBe(true);

    const stream = await tunnel.connect('agent1', '127.0.0.1', echoPort);
    const reply = new Promise<string>((resolve) => stream.once('data', (d: Buffer) => resolve(d.toString())));
    stream.write('hello bmc');
    await expect(reply).resolves.toBe('hello bmc');
    stream.destroy();

    await expect(tunnel.probe('agent1', '127.0.0.1', echoPort)).resolves.toBe(true);
    await expect(tunnel.connect('agent1', '127.0.0.1', 1)).rejects.toThrow(/Yotta NM1/);

    agent.stop();
    await new Promise((r) => setTimeout(r, 100));
    expect(tunnel.isOnline('agent1')).toBe(false);
    await expect(tunnel.probe('agent1', '127.0.0.1', echoPort)).resolves.toBe(false);
    await expect(tunnel.connect('agent1', '127.0.0.1', echoPort)).rejects.toThrow(/offline/);
  });
});
