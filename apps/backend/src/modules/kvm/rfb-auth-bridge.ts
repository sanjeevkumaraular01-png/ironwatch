import { vncAuthResponse } from '../../common/utils/vnc-des';

/** Collects bytes from one side of a connection and hands them out in exact amounts. */
export class ByteReader {
  private chunks: Buffer[] = [];
  private size = 0;
  private waiter: { n: number; resolve: (b: Buffer) => void; reject: (e: Error) => void } | null = null;
  private failed: Error | null = null;

  push(chunk: Buffer) {
    this.chunks.push(chunk);
    this.size += chunk.length;
    this.flush();
  }

  fail(err: Error) {
    this.failed = err;
    if (this.waiter) {
      this.waiter.reject(err);
      this.waiter = null;
    }
  }

  read(n: number): Promise<Buffer> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.waiter = { n, resolve, reject };
      this.flush();
    });
  }

  /** Everything received but not read yet. */
  rest(): Buffer {
    const all = Buffer.concat(this.chunks);
    this.chunks = [];
    this.size = 0;
    return all;
  }

  private flush() {
    if (!this.waiter || this.size < this.waiter.n) return;
    const all = Buffer.concat(this.chunks);
    const { n, resolve } = this.waiter;
    this.waiter = null;
    this.chunks = [all.subarray(n)];
    this.size = all.length - n;
    resolve(all.subarray(0, n));
  }
}

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

async function reason(r: ByteReader): Promise<string> {
  const len = (await r.read(4)).readUInt32BE(0);
  return len > 0 && len < 4096 ? (await r.read(len)).toString('latin1') : '';
}

/**
 * Logs in to the BMC's VNC server with the stored password, then offers the browser a connection
 * without a password ("None" security), so a customer never sees or needs the VNC password. After it
 * returns, both sides continue with ClientInit/ServerInit and the bytes are passed through unchanged.
 */
export async function bridgeRfbAuth(io: {
  bmc: ByteReader;
  browser: ByteReader;
  toBmc: (b: Buffer) => void;
  toBrowser: (b: Buffer) => void;
  password: string;
}): Promise<void> {
  const { bmc, browser, toBmc, toBrowser, password } = io;

  // ── BMC side ──
  const version = (await bmc.read(12)).toString('latin1');
  const m = /^RFB (\d{3})\.(\d{3})\n$/.exec(version);
  if (!m) throw new Error(`The BMC did not answer as a VNC server (${JSON.stringify(version)})`);
  const minor = Number(m[1]) > 3 ? 8 : Number(m[2]) >= 8 ? 8 : Number(m[2]) === 7 ? 7 : 3;
  toBmc(Buffer.from(`RFB 003.00${minor}\n`, 'latin1'));

  let type: number;
  if (minor === 3) {
    type = (await bmc.read(4)).readUInt32BE(0);
    if (type === 0) throw new Error(`The BMC refused the console: ${await reason(bmc)}`);
  } else {
    const count = (await bmc.read(1))[0];
    if (count === 0) throw new Error(`The BMC refused the console: ${await reason(bmc)}`);
    const offered = [...(await bmc.read(count))];
    type = offered.includes(2) ? 2 : offered.includes(1) ? 1 : 0;
    if (!type) throw new Error(`The BMC asks for a VNC security type IronWatch does not speak (${offered.join(', ')})`);
    toBmc(Buffer.from([type]));
  }

  if (type === 2) {
    const challenge = await bmc.read(16);
    toBmc(vncAuthResponse(challenge, password));
    const result = (await bmc.read(4)).readUInt32BE(0);
    if (result !== 0) {
      const why = minor === 8 ? await reason(bmc) : '';
      throw new Error(`The BMC rejected the saved VNC password${why ? `: ${why}` : ''}. Update it under Credentials (VNC).`);
    }
  } else if (minor === 8) {
    const result = (await bmc.read(4)).readUInt32BE(0);
    if (result !== 0) throw new Error(`The BMC refused the console: ${await reason(bmc)}`);
  }

  // ── Browser side: RFB 3.8 with no password ──
  toBrowser(Buffer.from('RFB 003.008\n', 'latin1'));
  await browser.read(12);
  toBrowser(Buffer.from([1, 1]));
  await browser.read(1);
  toBrowser(u32(0));
}
