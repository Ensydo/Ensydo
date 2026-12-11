import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No Google sign-in and no push service here: the senders' answers are what's tested.
vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    getAccessToken = async () => 'access-token';
  },
}));
const { sendNotification } = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock('web-push', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendNotification,
}));

const { connect } = await import('../src/db');
const { fcmSender, unifiedPushSender, wakeSender } = await import('../src/wake');
const { testConfig } = await import('./env');
type WakeTarget = import('../src/wake').WakeTarget;

const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());

const fcmTarget: WakeTarget = {
  session_id: 's1',
  user_id: 'u1',
  transport: 'fcm',
  endpoint: 'fcm-token',
  p256dh: null,
  auth: null,
};
const upTarget: WakeTarget = {
  ...fcmTarget,
  transport: 'unifiedpush',
  endpoint: 'https://ntfy.example.test/up123',
  p256dh: 'BPpublic',
  auth: 'secret',
};

describe('fcmSender', () => {
  let answer: { status: number; body: string };
  const requests: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    requests.length = 0;
    answer = { status: 200, body: '{}' };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Response(answer.body, { status: answer.status });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const send = fcmSender({
    projectId: 'my project',
    credentials: { client_email: 'x@example.test', private_key: 'key' },
  });

  it('sends a wake without content to the token, high or normal, replacing one still waiting', async () => {
    expect(await send(fcmTarget, 'high')).toBe('ok');
    const [req] = requests;
    expect(req!.url).toBe('https://fcm.googleapis.com/v1/projects/my%20project/messages:send');
    expect((req!.init.headers as Record<string, string>).authorization).toBe('Bearer access-token');
    const { message } = JSON.parse(String(req!.init.body));
    expect(message).toEqual({
      token: 'fcm-token',
      data: { t: 'wake' },
      android: { priority: 'HIGH', collapse_key: 'sync', ttl: '3600s' },
    });
    await send(fcmTarget, 'normal');
    expect(JSON.parse(String(requests[1]!.init.body)).message.android.priority).toBe('NORMAL');
  });

  it('says gone for tokens that no longer exist or aren’t ours', async () => {
    for (const a of [
      { status: 404, body: '' },
      { status: 403, body: '{"error":{"details":[{"errorCode":"SENDER_ID_MISMATCH"}]}}' },
      { status: 400, body: '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}' },
      { status: 400, body: 'The registration token is not a valid FCM registration token' },
    ]) {
      answer = a;
      expect(await send(fcmTarget, 'normal')).toBe('gone');
    }
  });

  it('throws on other errors, keeping the subscription', async () => {
    answer = { status: 500, body: 'oops' };
    await expect(send(fcmTarget, 'normal')).rejects.toThrow('FCM answered 500');
    answer = { status: 400, body: 'bad payload' };
    await expect(send(fcmTarget, 'normal')).rejects.toThrow('FCM answered 400');
  });
});

describe('unifiedPushSender', () => {
  beforeEach(() => sendNotification.mockReset());
  const send = unifiedPushSender(sql, 'mailto:admin@example.test');

  it('sends an encrypted wake to the distributor with the VAPID keys', async () => {
    sendNotification.mockResolvedValue({});
    expect(await send(upTarget, 'high')).toBe('ok');
    const [sub, payload, options] = sendNotification.mock.calls[0]!;
    expect(sub).toEqual({
      endpoint: upTarget.endpoint,
      keys: { p256dh: 'BPpublic', auth: 'secret' },
    });
    expect(JSON.parse(payload)).toEqual({ t: 'wake' });
    expect(options).toMatchObject({ TTL: 3600, urgency: 'high', topic: 'sync' });
    expect(options.vapidDetails.subject).toBe('mailto:admin@example.test');
    expect(options.vapidDetails.publicKey).toBeTruthy();
  });

  it('never sends into our own network or over plain http: such a subscription is gone', async () => {
    for (const endpoint of ['http://ntfy.example.test/up', 'https://127.0.0.1/up', 'nonsense'])
      expect(await send({ ...upTarget, endpoint }, 'normal')).toBe('gone');
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('says gone when the distributor no longer knows the endpoint, throws otherwise', async () => {
    for (const statusCode of [404, 410]) {
      sendNotification.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode }));
      expect(await send(upTarget, 'normal')).toBe('gone');
    }
    sendNotification.mockRejectedValueOnce(Object.assign(new Error('full'), { statusCode: 507 }));
    await expect(send(upTarget, 'normal')).rejects.toThrow('full');
  });
});

describe('wakeSender', () => {
  it('picks the transport’s sender; FCM only with the server’s key', async () => {
    const via: string[] = [];
    const up = async () => (via.push('unifiedpush'), 'ok' as const);
    const fcm = async () => (via.push('fcm'), 'ok' as const);
    expect(await wakeSender(up, fcm)(fcmTarget, 'normal')).toBe('ok');
    expect(await wakeSender(up, fcm)(upTarget, 'normal')).toBe('ok');
    expect(via).toEqual(['fcm', 'unifiedpush']);
    // Without the key, an FCM subscription can't be woken: dropped.
    expect(await wakeSender(up, undefined)(fcmTarget, 'normal')).toBe('gone');
  });
});
