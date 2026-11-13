import { Injectable, Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import type { PushPayload } from './push.service';

/** The parts of a Firebase service-account JSON file this needs */
interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Sending ended in a way that says the token is dead: the app was removed or its token rotated */
export class UnregisteredTokenError extends Error {}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URI = 'https://oauth2.googleapis.com/token';

/**
 * Firebase Cloud Messaging (HTTP v1) for the Android app. Configured with a Firebase service account:
 * FCM_SERVICE_ACCOUNT = path to its JSON file, or FCM_SERVICE_ACCOUNT_B64 = the file base64-encoded (for .env).
 * Without one, push to phones is simply off and the app says so. The access token is made here (a signed JWT
 * exchanged at Google's token endpoint) and cached until shortly before it expires; no Firebase SDK needed.
 */
@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private account: ServiceAccount | null | undefined;
  private access: { token: string; expiresAt: number } | null = null;
  private pending: Promise<string> | null = null;
  /** Swapped in tests */
  fetchImpl: typeof fetch = (...args) => fetch(...args);

  /** Is a Firebase project configured? */
  get enabled() {
    return !!this.load();
  }

  get projectId() {
    return this.load()?.project_id ?? null;
  }

  private load(): ServiceAccount | null {
    if (this.account !== undefined) return this.account;
    this.account = null;
    try {
      const path = process.env.FCM_SERVICE_ACCOUNT?.trim();
      const b64 = process.env.FCM_SERVICE_ACCOUNT_B64?.trim();
      const text = path ? readFileSync(path, 'utf8') : b64 ? Buffer.from(b64, 'base64').toString('utf8') : null;
      if (!text) return null;
      const j = JSON.parse(text) as Partial<ServiceAccount>;
      if (!j.project_id || !j.client_email || !j.private_key) throw new Error('project_id, client_email and private_key are required');
      this.account = { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key, token_uri: j.token_uri };
      this.logger.log(`Push to phones through Firebase project ${j.project_id}`);
    } catch (err) {
      this.logger.error(`FCM service account not usable: ${err instanceof Error ? err.message : err}; push to phones is off`);
    }
    return this.account;
  }

  /** A short-lived OAuth2 access token for the messaging scope, cached until a minute before it expires. */
  private async accessToken(): Promise<string> {
    const acc = this.load();
    if (!acc) throw new Error('FCM is not configured');
    if (this.access && this.access.expiresAt - 60_000 > Date.now()) return this.access.token;
    this.pending ??= (async () => {
      const now = Math.floor(Date.now() / 1000);
      const assertion = jwt.sign({ iss: acc.client_email, scope: SCOPE, aud: acc.token_uri ?? TOKEN_URI, iat: now, exp: now + 3600 }, acc.private_key, { algorithm: 'RS256' });
      const res = await this.fetchImpl(acc.token_uri ?? TOKEN_URI, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
      if (!res.ok || !body.access_token) throw new Error(`Google token endpoint answered ${res.status}: ${body.error_description ?? body.error ?? 'no access token'}`);
      this.access = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
      return this.access.token;
    })().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /**
   * One notification to one phone. Android shows it itself when the app is in the background (channel by
   * severity); the app shows it in the foreground from the data part. Throws UnregisteredTokenError when FCM
   * says the token is gone, any other Error when the send failed.
   */
  async send(token: string, payload: PushPayload): Promise<void> {
    const acc = this.load();
    if (!acc) throw new Error('FCM is not configured');
    const critical = payload.severity === 'CRITICAL';
    const message = {
      token,
      notification: { title: payload.title, body: payload.body },
      data: { url: payload.url, severity: payload.severity, ...(payload.tag && { tag: payload.tag }), title: payload.title, body: payload.body },
      android: {
        priority: critical ? 'HIGH' : 'NORMAL',
        ttl: '86400s',
        ...(payload.tag && { collapse_key: payload.tag.slice(0, 64) }),
        notification: {
          channel_id: critical ? 'alerts_critical' : 'alerts',
          ...(payload.tag && { tag: payload.tag }),
          default_sound: true,
          default_vibrate_timings: true,
          notification_priority: critical ? 'PRIORITY_MAX' : 'PRIORITY_DEFAULT',
          visibility: 'PRIVATE',
        },
      },
    };
    const res = await this.fetchImpl(`https://fcm.googleapis.com/v1/projects/${acc.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string; details?: Array<{ errorCode?: string }> } };
    const code = body.error?.details?.find((d) => d.errorCode)?.errorCode ?? body.error?.status;
    if (res.status === 404 || code === 'UNREGISTERED' || (res.status === 400 && /registration token/i.test(body.error?.message ?? ''))) throw new UnregisteredTokenError(code ?? `HTTP ${res.status}`);
    if (res.status === 401) this.access = null; // the cached token is no good; the next send fetches a new one
    throw new Error(`FCM answered ${res.status}${code ? ` ${code}` : ''}: ${body.error?.message ?? 'send failed'}`);
  }
}
