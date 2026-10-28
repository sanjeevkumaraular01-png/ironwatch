import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Tracked } from '../../common/ops/ops-registry';
import { Cron } from '@nestjs/schedule';
import { createReadStream, createWriteStream, promises as fs } from 'fs';
import { join, resolve } from 'path';
import { createGzip } from 'zlib';
import { PrismaService } from '../../prisma/prisma.service';
import type { KvmSession } from './kvm.service';

/** Where recordings are written; never under the publicly served uploads folder. */
export const RECORDINGS_DIR = resolve(process.env.RECORDINGS_DIR || join(process.cwd(), 'recordings'));
export const RECORDING_KEEP_DAYS = 30;
/** Stop writing after this much screen data per session (about 2 hours of a busy console). */
const MAX_BYTES = 200 * 1024 * 1024;

/** Writes one session's screen stream: frames of [uint32 ms since start][uint32 length][bytes], gzipped. */
export interface Recorder {
  write(chunk: Buffer): void;
  end(): Promise<void>;
}

export function encodeFrame(ms: number, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(Math.max(0, Math.round(ms)) >>> 0, 0);
  head.writeUInt32BE(data.length, 4);
  return Buffer.concat([head, data]);
}

@Injectable()
export class RecordingService {
  private readonly logger = new Logger(RecordingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Starts a recording for a KVM session; failures only log, the console keeps working. */
  async start(session: KvmSession, clientIp?: string): Promise<Recorder | null> {
    try {
      await fs.mkdir(RECORDINGS_DIR, { recursive: true });
      const row = await this.prisma.consoleRecording.create({
        data: {
          organizationId: session.orgId,
          assetId: session.assetId,
          sessionId: session.id,
          openedBy: session.userId,
          clientIp: clientIp?.slice(0, 64),
          fileName: `${session.id}.rfb.gz`,
        },
      });
      const gzip = createGzip();
      const file = createWriteStream(join(RECORDINGS_DIR, row.fileName), { mode: 0o600 });
      gzip.pipe(file);
      const started = Date.now();
      let bytes = 0;
      let open = true;
      return {
        write: (chunk) => {
          if (!open || bytes > MAX_BYTES) return;
          bytes += chunk.length;
          gzip.write(encodeFrame(Date.now() - started, chunk));
        },
        end: async () => {
          if (!open) return;
          open = false;
          await new Promise<void>((done) => {
            file.once('close', () => done());
            gzip.end();
          });
          // updateMany: the recording may have been deleted meanwhile
          await this.prisma.consoleRecording.updateMany({ where: { id: row.id }, data: { endedAt: new Date(), bytes } }).catch(() => undefined);
        },
      };
    } catch (err) {
      this.logger.warn(`Recording for KVM session ${session.id} not started: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  list(assetId: string, orgId: string) {
    return this.prisma.consoleRecording.findMany({
      where: { assetId, organizationId: orgId },
      orderBy: { startedAt: 'desc' },
      take: 50,
      select: { id: true, openedBy: true, clientIp: true, startedAt: true, endedAt: true, bytes: true },
    });
  }

  async file(id: string, orgId: string) {
    const row = await this.prisma.consoleRecording.findFirst({ where: { id, organizationId: orgId } });
    if (!row) throw new NotFoundException('Recording not found');
    const path = join(RECORDINGS_DIR, row.fileName);
    await fs.access(path).catch(() => {
      throw new NotFoundException('The recording file is gone');
    });
    return { stream: createReadStream(path), name: row.fileName };
  }

  async remove(id: string, orgId: string) {
    const row = await this.prisma.consoleRecording.findFirst({ where: { id, organizationId: orgId } });
    if (!row) throw new NotFoundException('Recording not found');
    if (!row.endedAt) throw new BadRequestException('This console is still being recorded. End the console first, then delete the recording.');
    await fs.unlink(join(RECORDINGS_DIR, row.fileName)).catch(() => undefined);
    await this.prisma.consoleRecording.delete({ where: { id } });
    return { removed: true };
  }

  /** Daily 03:30 IST: delete recordings older than RECORDING_KEEP_DAYS. */
  @Cron('0 0 22 * * *')
  @Tracked('KVM recordings: delete after 30 days', 'daily')
  async cleanup() {
    const old = await this.prisma.consoleRecording.findMany({ where: { startedAt: { lt: new Date(Date.now() - RECORDING_KEEP_DAYS * 86_400_000) } }, select: { id: true, fileName: true } });
    for (const r of old) {
      await fs.unlink(join(RECORDINGS_DIR, r.fileName)).catch(() => undefined);
      await this.prisma.consoleRecording.delete({ where: { id: r.id } }).catch(() => undefined);
    }
    if (old.length) this.logger.log(`Deleted ${old.length} console recording(s) older than ${RECORDING_KEEP_DAYS} days`);
  }
}
