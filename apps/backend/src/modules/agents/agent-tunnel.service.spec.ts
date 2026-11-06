import * as dgram from 'dgram';
import * as http from 'http';
import * as net from 'net';
import type { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { AgentTunnelService, AGENT_WS_PATH, hashAgentToken } from './agent-tunnel.service';
import { dataFrame, parseDataFrame } from './agent-channel';

const TOKEN = 'iwa_test-token';

/** Minimal agent: same protocol as agent/ironwatch-agent.mjs, relaying to real TCP sockets. */
function runFakeAgent(url: string, token = TOKEN, ports?: number[], arp?: Array<{ ip: string; mac: string; dev: string }>, storage = false) {
  const ws = new WebSocket(url);
  const socks = new Map<number, net.Socket>();
  const welcomed = new Promise<void>((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token, version: 'test', hostname: 'dc1', networks: ['127.0.0.0/8'], ...(ports && { ports }), storage })));
    ws.on('close', (code) => reject(new Error(`closed ${code}`)));
    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        const f = parseDataFrame(data);
        if (f) socks.get(f.ch)?.write(f.payload);
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.t === 'welcome') resolve();
      if (msg.t === 'open' && msg.udp) {
        // UDP like the real agent: one frame = one datagram each way
        const u = dgram.createSocket('udp4');
        let open = true;
        const shut = () => {
          if (open) u.close();
          open = false;
        };
        socks.set(msg.ch, { write: (b: Buffer) => u.send(b, msg.port, msg.host), end: shut, destroy: shut } as unknown as net.Socket);
        u.on('message', (m) => ws.send(dataFrame(msg.ch, m)));
        ws.send(JSON.stringify({ t: 'opened', ch: msg.ch }));
        return;
      }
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
      if (msg.t === 'arp' && arp) ws.send(JSON.stringify({ t: 'arp-result', id: msg.id, ok: true, entries: arp }));
      if (msg.t === 'storage' && storage) {
        if (msg.op === 'preflight') ws.send(JSON.stringify({ t: 'storage-result', id: msg.id, ok: true, data: { cpus: 4, mounts: [{ path: '/' }] } }));
        else if (msg.op === 'install') {
          ws.send(JSON.stringify({ t: 'storage-progress', id: msg.id, step: 'download', message: `SeaweedFS ${msg.args.version}` }));
          ws.send(JSON.stringify({ t: 'storage-progress', id: msg.id, step: 'service', message: 'started' }));
          ws.send(JSON.stringify({ t: 'storage-result', id: msg.id, ok: true, data: { version: msg.args.version, supervisor: 'agent' } }));
        } else ws.send(JSON.stringify({ t: 'storage-result', id: msg.id, ok: false, msg: `unknown storage operation "${msg.op}"` }));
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
  const audit = { log: jest.fn(async () => undefined) };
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
    tunnel = new AgentTunnelService({ httpAdapter: { getHttpServer: () => server } } as never, prisma as never, audit as never);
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

  it('reads the ARP cache of an agent 1.3+, and gives up quietly on an older one', async () => {
    const table = [{ ip: '127.0.0.5', mac: '00:1c:73:ab:cd:ef', dev: 'eth0' }];
    const agent = runFakeAgent(wsUrl, TOKEN, undefined, table);
    await agent.welcomed;
    expect(tunnel.online()).toEqual([{ agentId: 'agent1', orgId: 'org1', name: 'Yotta NM1' }]);
    await expect(tunnel.readArp('agent1')).resolves.toEqual(table);
    agent.stop();
    await new Promise((r) => setTimeout(r, 100));

    const old = runFakeAgent(wsUrl); // answers no 'arp' request
    await old.welcomed;
    await expect(tunnel.readArp('agent1', 300)).resolves.toBeNull();
    old.stop();
    await new Promise((r) => setTimeout(r, 100));
    await expect(tunnel.readArp('agent1')).resolves.toBeNull(); // offline
  });

  it('runs the fixed storage operations of a storage-node agent, with progress, and refuses other agents', async () => {
    const plain = runFakeAgent(wsUrl);
    await plain.welcomed;
    expect(tunnel.agentStorage('agent1')).toBe(false);
    await expect(tunnel.storageRequest('agent1', 'preflight', {}, 1000)).rejects.toThrow('not a storage node');
    plain.stop();
    await new Promise((r) => setTimeout(r, 100));

    const node = runFakeAgent(wsUrl, TOKEN, undefined, undefined, true);
    await node.welcomed;
    expect(tunnel.agentStorage('agent1')).toBe(true);
    await expect(tunnel.storageRequest('agent1', 'preflight', {}, 2000)).resolves.toEqual({ cpus: 4, mounts: [{ path: '/' }] });
    const progress: string[] = [];
    await expect(tunnel.storageRequest('agent1', 'install', { version: '4.50' }, 2000, (step, message) => progress.push(`${step}: ${message}`))).resolves.toEqual({ version: '4.50', supervisor: 'agent' });
    expect(progress).toEqual(['download: SeaweedFS 4.50', 'service: started']);
    await expect(tunnel.storageRequest('agent1', 'format-disk', {}, 2000)).rejects.toThrow('unknown storage operation');
    node.stop();
    await new Promise((r) => setTimeout(r, 100));
  });

  it('audits rejected, connected and disconnected agents', async () => {
    audit.log.mockClear();
    const bad = runFakeAgent(wsUrl, 'iwa_nope');
    await expect(bad.welcomed).rejects.toThrow();
    const agent = runFakeAgent(wsUrl);
    await agent.welcomed;
    agent.stop();
    await new Promise((r) => setTimeout(r, 150));
    const actions = audit.log.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action);
    expect(actions).toEqual(expect.arrayContaining(['AGENT_REJECTED', 'AGENT_CONNECTED', 'AGENT_DISCONNECTED']));
  });

  it('relays UDP (IPMI) through the agent: a local port answers like the BMC', async () => {
    // A "BMC" that answers every datagram with it reversed
    const bmc = dgram.createSocket('udp4');
    bmc.on('message', (m, r) => bmc.send(Buffer.from(m).reverse(), r.port, r.address));
    await new Promise<void>((r) => bmc.bind(0, '127.0.0.1', r));
    const bmcPort = (bmc.address() as AddressInfo).port;
    const agent = runFakeAgent(wsUrl);
    await agent.welcomed;
    try {
      const relay = await tunnel.openUdpRelay('agent1', '127.0.0.1', bmcPort);
      const client = dgram.createSocket('udp4');
      const answer = new Promise<string>((r) => client.once('message', (m) => r(m.toString())));
      client.send(Buffer.from('ipmi?'), relay.port, '127.0.0.1');
      expect(await answer).toBe('?impi');
      client.close();
      relay.close();
    } finally {
      agent.stop();
      bmc.close();
    }
  });

  it('refuses ports outside the agent ALLOW_PORTS', async () => {
    const agent = runFakeAgent(wsUrl, TOKEN, [443]);
    await agent.welcomed;
    await expect(tunnel.connect('agent1', '127.0.0.1', echoPort)).rejects.toThrow(/ALLOW_PORTS/);
    await expect(tunnel.probe('agent1', '127.0.0.1', echoPort)).resolves.toBe(false);
    agent.stop();
    await new Promise((r) => setTimeout(r, 100));
  });

  it('drops an agent that stops answering heartbeats', async () => {
    const agent = runFakeAgent(wsUrl);
    await agent.welcomed;
    // Simulate a half-open link: the agent no longer answers WebSocket pings
    (agent.ws as unknown as { pong: () => void }).pong = () => undefined;
    (agent.ws as unknown as { _receiver: { removeAllListeners: (e: string) => void } })._receiver.removeAllListeners('ping');
    const t = tunnel as unknown as { tick: () => Promise<void> };
    await t.tick(); // marks not-alive and pings
    await new Promise((r) => setTimeout(r, 100));
    await t.tick(); // no pong arrived: terminate
    await new Promise((r) => setTimeout(r, 100));
    expect(tunnel.isOnline('agent1')).toBe(false);
    agent.stop();
  });

  it('never connects directly to a private address when policy requires an agent', async () => {
    process.env.PRIVATE_BMC_REQUIRES_AGENT = 'true';
    try {
      await expect(tunnel.connect(null, '10.10.1.50', 443)).rejects.toThrow(/private address/);
      await expect(tunnel.probe(null, '192.168.1.5', 443)).rejects.toThrow(/DC agent/);
    } finally {
      delete process.env.PRIVATE_BMC_REQUIRES_AGENT;
    }
  });
});
