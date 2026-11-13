import { generateKeyPairSync } from 'node:crypto';
import { FcmService, UnregisteredTokenError } from './fcm.service';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = { project_id: 'iw-test', client_email: 'push@iw-test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };

const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response;

describe('FcmService', () => {
  const payload = { title: 'Critical: Fan failed', body: 'gpu-07: FAN3 0 RPM', url: '/assets/a1', tag: 'asset-a1-r1', severity: 'CRITICAL' as const };
  let calls: Array<{ url: string; init: RequestInit }>;
  let service: FcmService;

  beforeEach(() => {
    process.env.FCM_SERVICE_ACCOUNT_B64 = Buffer.from(JSON.stringify(account)).toString('base64');
    delete process.env.FCM_SERVICE_ACCOUNT;
    calls = [];
    service = new FcmService();
  });
  afterEach(() => {
    delete process.env.FCM_SERVICE_ACCOUNT_B64;
  });

  const answer = (...responses: Response[]) => {
    service.fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return responses.shift() ?? reply(500, {});
    }) as typeof fetch;
  };

  it('is off without a service account', () => {
    delete process.env.FCM_SERVICE_ACCOUNT_B64;
    const off = new FcmService();
    expect(off.enabled).toBe(false);
    expect(off.projectId).toBeNull();
  });

  it('exchanges a signed JWT for an access token once, then sends through the v1 API', async () => {
    expect(service.enabled).toBe(true);
    answer(reply(200, { access_token: 'ya29.x', expires_in: 3600 }), reply(200, { name: 'projects/iw-test/messages/1' }), reply(200, { name: 'projects/iw-test/messages/2' }));
    await service.send('tok-1', payload);
    await service.send('tok-2', { ...payload, severity: 'WARNING', tag: undefined });
    expect(calls.map((c) => c.url)).toEqual(['https://oauth2.googleapis.com/token', 'https://fcm.googleapis.com/v1/projects/iw-test/messages:send', 'https://fcm.googleapis.com/v1/projects/iw-test/messages:send']);
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = JSON.parse(Buffer.from(form.get('assertion')!.split('.')[1], 'base64url').toString());
    expect(claims).toMatchObject({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe('Bearer ya29.x');
    const first = JSON.parse(String(calls[1].init.body)).message;
    expect(first).toMatchObject({ token: 'tok-1', notification: { title: payload.title, body: payload.body }, data: { url: '/assets/a1', severity: 'CRITICAL', tag: 'asset-a1-r1' } });
    expect(first.android).toMatchObject({ priority: 'HIGH', collapse_key: 'asset-a1-r1', notification: { channel_id: 'alerts_critical', tag: 'asset-a1-r1' } });
    const second = JSON.parse(String(calls[2].init.body)).message;
    expect(second.android).toMatchObject({ priority: 'NORMAL', notification: { channel_id: 'alerts' } });
    expect(second.android.collapse_key).toBeUndefined();
  });

  it('tells a dead token apart from a failed send', async () => {
    answer(reply(200, { access_token: 't', expires_in: 3600 }), reply(404, { error: { status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } }), reply(503, { error: { status: 'UNAVAILABLE', message: 'try later' } }));
    await expect(service.send('dead', payload)).rejects.toBeInstanceOf(UnregisteredTokenError);
    await expect(service.send('alive', payload)).rejects.toThrow(/FCM answered 503 UNAVAILABLE/);
  });

  it('fails clearly when Google refuses the service account', async () => {
    answer(reply(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }));
    await expect(service.send('tok', payload)).rejects.toThrow(/token endpoint answered 400: Invalid JWT Signature/);
  });
});
