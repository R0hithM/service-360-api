import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import webpush from 'web-push';
import { dbConfig } from '../../config/db';
import { AdminNotificationService } from '../notifications/notifications.service';
import { StaffNotificationService } from '../staff-portal/staff-notifications.service';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import { ServiceWorkQueueService } from '../customer-service-requests/service-work-queue.service';
import { CustomerServiceRequestService } from '../customer-service-requests/customer-service-request.service';
import { MAX_FAILURES, MAX_PAYLOAD_BYTES, PushService, buildPayload } from './push.service';
import { pushSchemas } from './push.schema';

// A real (throwaway) P-256 key pair so web-push accepts the VAPID details.
const keys = webpush.generateVAPIDKeys();
const VAPID = { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: 'mailto:test@example.com' };

type QueryCall = { sql: string; params: unknown[] };

const originals = {
  query: dbConfig.query.bind(dbConfig),
  transaction: (dbConfig as any).transaction,
  getRepository: (dbConfig as any).getRepository,
  send: webpush.sendNotification,
};

let calls: QueryCall[] = [];
let queryHandler: (sql: string, params: unknown[]) => unknown = () => [];

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  calls = [];
  queryHandler = () => [];
  (dbConfig as any).query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return queryHandler(sql, params);
  };
  PushService.configure(VAPID);
});

afterEach(() => {
  (dbConfig as any).query = originals.query;
  (dbConfig as any).transaction = originals.transaction;
  (dbConfig as any).getRepository = originals.getRepository;
  (webpush as any).sendNotification = originals.send;
});

const SUB_ROW = { subscriptionId: 'sub-1', endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' };

describe('PushService configuration', () => {
  it('is disabled without VAPID keys and sends nothing', async () => {
    PushService.configure(null);
    assert.equal(PushService.isEnabled(), false);
    assert.equal(PushService.getPublicKey(), null);
    const delivered = await PushService.sendToUsers('org-1', ['user-1'], { title: 't', body: 'b' });
    assert.equal(delivered, 0);
    assert.equal(calls.length, 0);
  });

  it('exposes the public key when configured', () => {
    assert.equal(PushService.isEnabled(), true);
    assert.equal(PushService.getPublicKey(), VAPID.publicKey);
  });
});

describe('buildPayload', () => {
  it('caps payload size and rejects off-site click URLs', () => {
    const json = buildPayload({ title: 'x'.repeat(500), body: 'é'.repeat(5000), url: 'https://evil.example' });
    assert.ok(Buffer.byteLength(json, 'utf8') <= MAX_PAYLOAD_BYTES);
    const parsed = JSON.parse(json);
    assert.ok(parsed.title.length <= 120);
    assert.equal(parsed.url, '/');
    assert.equal(JSON.parse(buildPayload({ title: 't', body: 'b', url: '//evil.example' })).url, '/');
    assert.equal(JSON.parse(buildPayload({ title: 't', body: 'b', url: '/staff-list/1' })).url, '/staff-list/1');
  });
});

describe('push subscription schema', () => {
  it('accepts a browser subscription and rejects non-https or malformed keys', () => {
    const ok = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BAbc-_', auth: 'xyz' } };
    assert.equal(pushSchemas.subscribe.safeParse(ok).success, true);
    assert.equal(pushSchemas.subscribe.safeParse({ ...ok, endpoint: 'http://x.example/1' }).success, false);
    assert.equal(pushSchemas.subscribe.safeParse({ ...ok, keys: { p256dh: 'a b', auth: 'x' } }).success, false);
    assert.equal(pushSchemas.subscribe.safeParse({ endpoint: ok.endpoint }).success, false);
  });
});

describe('PushService delivery', () => {
  it('deletes a subscription the push service reports as gone (410)', async () => {
    queryHandler = (sql) => (sql.includes('FROM push_subscriptions ps') ? [SUB_ROW] : []);
    (webpush as any).sendNotification = async () => {
      throw Object.assign(new Error('Gone'), { statusCode: 410 });
    };
    const delivered = await PushService.sendToUsers('org-1', ['user-1'], { title: 't', body: 'b' });
    assert.equal(delivered, 0);
    assert.ok(calls.some((c) => c.sql.startsWith('DELETE FROM push_subscriptions') && c.params[0] === 'sub-1'));
  });

  it('counts transient failures and drops the subscription at the threshold', async () => {
    let failureCount = MAX_FAILURES - 2;
    queryHandler = (sql) => {
      if (sql.includes('FROM push_subscriptions ps')) return [SUB_ROW];
      if (sql.includes('failure_count + 1')) {
        failureCount += 1;
        return [[{ failureCount }], 1];
      }
      return [];
    };
    (webpush as any).sendNotification = async () => {
      throw Object.assign(new Error('Server error'), { statusCode: 503 });
    };
    await PushService.sendToUsers('org-1', ['user-1'], { title: 't', body: 'b' });
    assert.equal(calls.filter((c) => c.sql.startsWith('DELETE')).length, 0, 'below threshold: kept');
    await PushService.sendToUsers('org-1', ['user-1'], { title: 't', body: 'b' });
    assert.equal(calls.filter((c) => c.sql.startsWith('DELETE')).length, 1, 'at threshold: dropped');
  });

  it('never throws when the database fails', async () => {
    queryHandler = () => {
      throw new Error('db down');
    };
    assert.equal(await PushService.sendToUsers('org-1', ['u'], { title: 't', body: 'b' }), 0);
    assert.equal(await PushService.notifyAdmins('org-1', { title: 't', body: 'b' }), 0);
  });

  it('excludes the acting user from admin recipients', async () => {
    queryHandler = () => [{ userId: 'admin-1' }, { userId: 'admin-2' }];
    const ids = await PushService.resolveAdminRecipientUserIds('org-1', 'admin-1');
    assert.deepEqual(ids, ['admin-2']);
  });
});

describe('StaffNotificationService.notifyAssigned', () => {
  it('stores one inbox row per call and sends a single summarised push for bulk assigns', async () => {
    const pushes: any[] = [];
    queryHandler = (sql) => (sql.includes('staff_member_id = $2 AND u.is_active') ? [{ userId: 'tech-user' }] : []);
    const originalSend = PushService.sendToUsers;
    (PushService as any).sendToUsers = async (_org: string, users: string[], payload: any) => {
      pushes.push({ users, payload });
      return 1;
    };
    try {
      await StaffNotificationService.notifyAssigned({
        organizationId: 'org-1',
        technicianId: 'tech-1',
        actorUserId: 'admin-1',
        services: [
          { serviceRequestId: 'sr-1', requestNumber: 'SR-1' },
          { serviceRequestId: 'sr-2', requestNumber: 'SR-2' },
          { serviceRequestId: 'sr-3', requestNumber: 'SR-3' },
        ],
      });
    } finally {
      (PushService as any).sendToUsers = originalSend;
    }
    assert.equal(calls.filter((c) => c.sql.includes('INSERT INTO staff_notifications')).length, 3);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].payload.title, '3 new service calls assigned');
    assert.deepEqual(pushes[0].users, ['tech-user']);
  });

  it('does not push when the technician assigned the call to themselves', async () => {
    let pushed = false;
    queryHandler = (sql) => (sql.includes('staff_member_id = $2 AND u.is_active') ? [{ userId: 'tech-user' }] : []);
    const originalSend = PushService.sendToUsers;
    (PushService as any).sendToUsers = async () => {
      pushed = true;
      return 1;
    };
    try {
      await StaffNotificationService.notifyAssigned({
        organizationId: 'org-1',
        technicianId: 'tech-1',
        actorUserId: 'tech-user',
        services: [{ serviceRequestId: 'sr-1', requestNumber: 'SR-1' }],
      });
    } finally {
      (PushService as any).sendToUsers = originalSend;
    }
    assert.equal(pushed, false);
    assert.equal(calls.filter((c) => c.sql.includes('INSERT INTO staff_notifications')).length, 1);
  });
});

function makeManager(rows: any[]) {
  return {
    getRepository: () => ({
      find: async () => rows,
      findOne: async () => rows[0] ?? null,
      save: async (x: any) => x,
      create: (x: any) => x,
    }),
  };
}

describe('assignment hooks', () => {
  it('bulk assign notifies only calls whose technician changed, once, after commit', async () => {
    const rows = [
      { serviceRequestId: 'sr-1', status: 'Scheduled', technicianId: null, technicianName: null },
      { serviceRequestId: 'sr-2', status: 'Assigned', technicianId: 'tech-1', technicianName: 'Ravi' },
      { serviceRequestId: 'sr-3', status: 'Completed', technicianId: null, technicianName: null },
    ];
    const manager = makeManager(rows);
    (dbConfig as any).getRepository = () => ({
      findOne: async () => ({ staffMemberId: 'tech-1', name: 'Ravi' }),
    });
    (dbConfig as any).transaction = async (cb: any) => cb(manager);

    const notified: any[] = [];
    const originalNotify = StaffNotificationService.notifyAssigned;
    const originalLoad = StaffNotificationService.loadSummaries;
    (StaffNotificationService as any).loadSummaries = async (_o: string, ids: string[]) =>
      ids.map((id) => ({ serviceRequestId: id, requestNumber: id.toUpperCase() }));
    (StaffNotificationService as any).notifyAssigned = async (input: any) => {
      notified.push(input);
    };
    try {
      const res = await ServiceWorkQueueService.bulkAssign(
        'org-1',
        { serviceRequestIds: ['sr-1', 'sr-2', 'sr-3'], technicianId: 'tech-1' } as any,
        'admin-1',
      );
      await flush();
      assert.equal(res.updatedCount, 2);
      assert.equal(notified.length, 1);
      assert.deepEqual(
        notified[0].services.map((s: any) => s.serviceRequestId),
        ['sr-1'],
      );
    } finally {
      (StaffNotificationService as any).notifyAssigned = originalNotify;
      (StaffNotificationService as any).loadSummaries = originalLoad;
    }
  });

  it('assignTechnician does not notify when the same technician is re-assigned', async () => {
    (dbConfig as any).getRepository = () => ({});
    const service = new CustomerServiceRequestService() as any;
    service.getById = async () => ({ serviceRequestId: 'sr-1', requestNumber: 'SR-1' });

    let notifyCount = 0;
    const originalNotify = StaffNotificationService.notifyAssigned;
    (StaffNotificationService as any).notifyAssigned = async () => {
      notifyCount += 1;
    };
    try {
      const sameTech = [{ serviceRequestId: 'sr-1', status: 'Assigned', technicianId: 'tech-1' }];
      (dbConfig as any).transaction = async (cb: any) =>
        cb({
          getRepository: () => ({
            findOne: async (opts: any) =>
              opts?.where?.staffMemberId ? { staffMemberId: 'tech-1', name: 'Ravi' } : sameTech[0],
            save: async (x: any) => x,
            create: (x: any) => x,
          }),
        });
      await service.assignTechnician('org-1', 'sr-1', { technicianId: 'tech-1' }, 'admin-1');
      assert.equal(notifyCount, 0);

      const newTech = [{ serviceRequestId: 'sr-1', status: 'Scheduled', technicianId: null }];
      (dbConfig as any).transaction = async (cb: any) =>
        cb({
          getRepository: () => ({
            findOne: async (opts: any) =>
              opts?.where?.staffMemberId ? { staffMemberId: 'tech-1', name: 'Ravi' } : newTech[0],
            save: async (x: any) => x,
            create: (x: any) => x,
          }),
        });
      await service.assignTechnician('org-1', 'sr-1', { technicianId: 'tech-1' }, 'admin-1');
      assert.equal(notifyCount, 1);
    } finally {
      (StaffNotificationService as any).notifyAssigned = originalNotify;
    }
  });
});

describe('punch in/out hook', () => {
  it('sends nothing when the punch transaction rolls back', async () => {
    const originalAssert = (StaffAttendanceService as any).assertStaffExists;
    const originalCreateAndPush = AdminNotificationService.createAndPush;
    let pushed = 0;
    (StaffAttendanceService as any).assertStaffExists = async () => ({ name: 'Ravi' });
    (AdminNotificationService as any).createAndPush = async () => {
      pushed += 1;
    };
    (dbConfig as any).transaction = async (cb: any) => {
      await cb({
        getRepository: () => ({
          findOne: async () => null,
          create: (x: any) => x,
          save: async (x: any) => x,
        }),
      });
      throw new Error('commit failed');
    };
    try {
      await assert.rejects(
        StaffAttendanceService.recordShiftAction('org-1', 'staff-1', { action: 'login' } as any, 'user-1'),
      );
      assert.equal(pushed, 0);

      (dbConfig as any).transaction = async (cb: any) =>
        cb({
          getRepository: () => ({
            findOne: async () => null,
            create: (x: any) => x,
            save: async (x: any) => x,
          }),
        });
      await StaffAttendanceService.recordShiftAction('org-1', 'staff-1', { action: 'login' } as any, 'user-1');
      assert.equal(pushed, 1);
    } finally {
      (StaffAttendanceService as any).assertStaffExists = originalAssert;
      (AdminNotificationService as any).createAndPush = originalCreateAndPush;
    }
  });
});
