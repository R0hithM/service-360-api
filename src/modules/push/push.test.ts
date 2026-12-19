import test from 'node:test';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import { dbConfig } from '../../config/db';
import { env } from '../../config/env';
import { WebPushService, resetVapidConfigurationForTest } from './push.service';
import { isAllowedPushEndpointUrl } from './push.router';
import { runDailyDuePaymentReminderCheck } from './due-payment-reminder.job';

test('WebPushService & Daily 10 AM Due Payment Reminder Suite', async (t) => {
  await t.test('getVapidPublicKey never returns private key', () => {
    const pub = WebPushService.getVapidPublicKey();
    if (env.VAPID_PUBLIC_KEY) {
      assert.equal(pub, env.VAPID_PUBLIC_KEY);
      assert.notEqual(pub, env.VAPID_PRIVATE_KEY);
    } else {
      assert.equal(pub, null);
    }
  });

  await t.test('dispatchToUsers respects category preferences and organization isolation', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;
    const originalSend = WebPushService.transportSend;

    const sentEndpoints: string[] = [];
    const keys = webpush.generateVAPIDKeys();
    const savedPub = env.VAPID_PUBLIC_KEY;
    const savedPriv = env.VAPID_PRIVATE_KEY;
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = keys.publicKey;
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = keys.privateKey;

    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string) => {
      if (sql.includes('FROM push_subscriptions ps')) {
        return [
          {
            subscriptionId: 'sub-1',
            userId: 'user-1',
            organizationId: 'org-1',
            endpoint: 'https://push.example.com/device-1',
            p256dh: 'p256dh-1',
            auth: 'auth-1',
            pushEnabled: true,
            customerAlerts: true,
            purchaseAlerts: true,
            salesAlerts: true,
            paymentAlerts: false, // disabled by user
            inventoryAlerts: true,
            serviceAlerts: true,
            systemAlerts: true,
          },
          {
            subscriptionId: 'sub-2',
            userId: 'user-2',
            organizationId: 'org-1',
            endpoint: 'https://push.example.com/device-2',
            p256dh: 'p256dh-2',
            auth: 'auth-2',
            pushEnabled: true,
            customerAlerts: true,
            purchaseAlerts: true,
            salesAlerts: true,
            paymentAlerts: true,
            inventoryAlerts: true,
            serviceAlerts: true,
            systemAlerts: true,
          },
        ];
      }
      return [];
    };
    WebPushService.transportSend = (async (sub: { endpoint: string }) => {
      sentEndpoints.push(sub.endpoint);
      return { statusCode: 201, body: '', headers: {} };
    }) as unknown as typeof WebPushService.transportSend;

    try {
      await WebPushService.dispatchToUsers(['user-1', 'user-2'], 'org-1', {
        title: 'Payment Received',
        body: 'Invoice paid',
        category: 'payment_alerts',
        eventType: 'payment_received',
        url: '/payments',
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.deepEqual(sentEndpoints, ['https://push.example.com/device-2']);
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
      WebPushService.transportSend = originalSend;
      (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = savedPub;
      (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = savedPriv;
    }
  });

  await t.test('runDailyDuePaymentReminderCheck dispatches due_payment_reminder to payments:view', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;
    const insertedNotifs: string[] = [];

    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM due_payments dp')) {
        return [{ organizationId: 'org-due-1', dueCount: 3 }];
      }
      if (sql.includes('INSERT INTO admin_notifications')) {
        insertedNotifs.push(String(params?.[3] || ''));
        return [{ notificationId: 'notif-1' }];
      }
      return [];
    };

    try {
      const notified = await runDailyDuePaymentReminderCheck(true);
      assert.equal(notified, 1);
      assert.equal(insertedNotifs.length, 1);
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
    }
  });

  await t.test('HTTP 410 expired endpoint deactivates only that subscription and logs expired', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;
    const originalSend = WebPushService.transportSend;

    const keys = webpush.generateVAPIDKeys();
    const savedPub = env.VAPID_PUBLIC_KEY;
    const savedPriv = env.VAPID_PRIVATE_KEY;
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = keys.publicKey;
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = keys.privateKey;

    const deactivatedIds: string[] = [];
    const loggedStatuses: string[] = [];

    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM push_subscriptions ps')) {
        return [
          {
            subscriptionId: 'sub-expired',
            userId: 'user-1',
            organizationId: 'org-1',
            endpoint: 'https://push.example.com/expired',
            p256dh: 'p256dh-exp',
            auth: 'auth-exp',
            pushEnabled: true,
            customerAlerts: true,
            purchaseAlerts: true,
            salesAlerts: true,
            paymentAlerts: true,
            inventoryAlerts: true,
            serviceAlerts: true,
            systemAlerts: true,
          },
        ];
      }
      if (sql.includes('UPDATE push_subscriptions SET is_active = FALSE')) {
        deactivatedIds.push(String(params?.[2] || ''));
      }
      if (sql.includes('INSERT INTO push_delivery_logs')) {
        loggedStatuses.push(sql.includes("'expired'") ? 'expired' : 'other');
      }
      return [];
    };

    WebPushService.transportSend = (async () => {
      const err = new Error('Gone') as Error & { statusCode?: number };
      err.statusCode = 410;
      throw err;
    }) as unknown as typeof WebPushService.transportSend;

    try {
      await WebPushService.dispatchToUsers(['user-1'], 'org-1', {
        title: 'Test',
        body: 'Expired test',
        category: 'system_alerts',
        eventType: 'push_test',
        url: '/settings',
      });
      assert.deepEqual(deactivatedIds, ['sub-expired']);
      assert.deepEqual(loggedStatuses, ['expired']);
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
      WebPushService.transportSend = originalSend;
      (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = savedPub;
      (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = savedPriv;
      resetVapidConfigurationForTest();
    }
  });

  await t.test('isAllowedPushEndpointUrl blocks SSRF targets and allows trusted push hosts', () => {
    assert.equal(isAllowedPushEndpointUrl('https://fcm.googleapis.com/fcm/send/abc123'), true);
    assert.equal(isAllowedPushEndpointUrl('https://updates.push.services.mozilla.com/wpush/v2/xyz'), true);
    assert.equal(isAllowedPushEndpointUrl('https://web.push.apple.com/QABCD1234'), true);
    assert.equal(isAllowedPushEndpointUrl('https://wns2-bl2p.notify.windows.com/?token=abc'), true);

    assert.equal(isAllowedPushEndpointUrl('http://fcm.googleapis.com/fcm/send/abc'), false);
    assert.equal(isAllowedPushEndpointUrl('https://127.0.0.1/hook'), false);
    assert.equal(isAllowedPushEndpointUrl('https://169.254.169.254/latest/meta-data'), false);
    assert.equal(isAllowedPushEndpointUrl('https://10.0.0.5/internal'), false);
    assert.equal(isAllowedPushEndpointUrl('https://localhost:9000/api'), false);
    assert.equal(isAllowedPushEndpointUrl('https://internal.service.local/push'), false);
    assert.equal(isAllowedPushEndpointUrl('https://evil.example.com/ssrf'), false);
    assert.equal(isAllowedPushEndpointUrl('https://user:pass@fcm.googleapis.com/fcm/send/abc'), false);
    assert.equal(isAllowedPushEndpointUrl('https://fcm.googleapis.com:8443/fcm/send/abc'), false);
  });

  await t.test('dispatchToUsers handles malformed VAPID keys safely without throwing', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const savedPub = env.VAPID_PUBLIC_KEY;
    const savedPriv = env.VAPID_PRIVATE_KEY;

    resetVapidConfigurationForTest();
    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = 'malformed-key';
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = 'malformed-priv';

    try {
      await assert.doesNotReject(() =>
        WebPushService.dispatchToUsers(['user-1'], 'org-1', {
          title: 'Test',
          body: 'Safe',
          category: 'system_alerts',
          eventType: 'push_test',
          url: '/settings',
        }),
      );
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = savedPub;
      (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = savedPriv;
      resetVapidConfigurationForTest();
    }
  });

  await t.test('deliverWithRetry does not retry transportSend if DB bookkeeping fails', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;
    const originalSend = WebPushService.transportSend;

    const keys = webpush.generateVAPIDKeys();
    const savedPub = env.VAPID_PUBLIC_KEY;
    const savedPriv = env.VAPID_PRIVATE_KEY;
    resetVapidConfigurationForTest();
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = keys.publicKey;
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = keys.privateKey;

    let sendCalls = 0;
    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string) => {
      if (sql.includes('FROM push_subscriptions ps')) {
        return [
          {
            subscriptionId: 'sub-bookkeep',
            userId: 'user-1',
            organizationId: 'org-1',
            endpoint: 'https://fcm.googleapis.com/fcm/send/bookkeep',
            p256dh: 'p256dh-1',
            auth: 'auth-1',
            pushEnabled: true,
            customerAlerts: true,
            purchaseAlerts: true,
            salesAlerts: true,
            paymentAlerts: true,
            inventoryAlerts: true,
            serviceAlerts: true,
            systemAlerts: true,
          },
        ];
      }
      if (sql.includes('INSERT INTO push_delivery_logs')) {
        throw new Error('Transient DB write failure');
      }
      return [];
    };

    WebPushService.transportSend = (async () => {
      sendCalls += 1;
      return { statusCode: 201, body: '', headers: {} };
    }) as unknown as typeof WebPushService.transportSend;

    try {
      await WebPushService.dispatchToUsers(['user-1'], 'org-1', {
        title: 'Test',
        body: 'No duplicate send',
        category: 'system_alerts',
        eventType: 'push_test',
        url: '/settings',
      });
      assert.equal(sendCalls, 1);
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
      WebPushService.transportSend = originalSend;
      (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = savedPub;
      (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = savedPriv;
      resetVapidConfigurationForTest();
    }
  });

  await t.test('runDailyDuePaymentReminderCheck skips org when ON CONFLICT DO NOTHING returns empty', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;

    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string) => {
      if (sql.includes('FROM due_payments dp')) {
        return [{ organizationId: 'org-due-2', dueCount: 2 }];
      }
      if (sql.includes('INSERT INTO admin_notifications')) {
        return []; // lost race to another instance
      }
      return [];
    };

    try {
      const sent = await runDailyDuePaymentReminderCheck(true);
      assert.equal(sent, 0);
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
    }
  });

  await t.test('deliverWithRetry swallows DB bookkeeping errors on 410 expired without unhandled rejection', async () => {
    const originalIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const originalQuery = dbConfig.query;
    const originalSend = WebPushService.transportSend;

    const keys = webpush.generateVAPIDKeys();
    const savedPub = env.VAPID_PUBLIC_KEY;
    const savedPriv = env.VAPID_PRIVATE_KEY;
    resetVapidConfigurationForTest();
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = keys.publicKey;
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = keys.privateKey;

    Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });
    (dbConfig as { query: unknown }).query = async (sql: string) => {
      if (sql.includes('FROM push_subscriptions ps')) {
        return [
          {
            subscriptionId: 'sub-exp-err',
            userId: 'user-1',
            organizationId: 'org-1',
            endpoint: 'https://fcm.googleapis.com/fcm/send/exp-err',
            p256dh: 'p256dh-1',
            auth: 'auth-1',
            pushEnabled: true,
            customerAlerts: true,
            purchaseAlerts: true,
            salesAlerts: true,
            paymentAlerts: true,
            inventoryAlerts: true,
            serviceAlerts: true,
            systemAlerts: true,
          },
        ];
      }
      if (sql.includes('UPDATE push_subscriptions SET is_active = FALSE') || sql.includes('INSERT INTO push_delivery_logs')) {
        throw new Error('Bookkeeping DB unavailable');
      }
      return [];
    };

    WebPushService.transportSend = (async () => {
      const err = new Error('Gone') as Error & { statusCode?: number };
      err.statusCode = 410;
      throw err;
    }) as unknown as typeof WebPushService.transportSend;

    try {
      await assert.doesNotReject(() =>
        WebPushService.dispatchToUsers(['user-1'], 'org-1', {
          title: 'Test',
          body: 'Safe expired error boundary',
          category: 'system_alerts',
          eventType: 'push_test',
          url: '/settings',
        }),
      );
    } finally {
      if (originalIsInitialized) Object.defineProperty(dbConfig, 'isInitialized', originalIsInitialized);
      dbConfig.query = originalQuery;
      WebPushService.transportSend = originalSend;
      (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = savedPub;
      (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = savedPriv;
      resetVapidConfigurationForTest();
    }
  });
});
