import 'reflect-metadata';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import express, { Router } from 'express';
import jwt from 'jsonwebtoken';
import { Container } from 'typedi';
import { dbConfig, initializeDatabase } from '../../config/db';
import { env } from '../../config/env';
import ErrorsMiddlewar from '../../middlewares/error';
import { startOfIstDay, unixSeconds } from '../../utils/unix-time';
import { StaffPortalService } from '../staff-portal/staff-portal.service';
import { UserService } from '../users/user.service';
import { AuthRepository } from './auth.repository';
import { hashPassword } from '../../utils/password';

const DAY = 24 * 60 * 60;
const PASSWORD = 'Password@1';
const run = `${Date.now()}`;
let counter = 0;

describe('Refresh tokens and daily activity - Live PostgreSQL Integration Tests', () => {
  let connected = false;
  let server: http.Server;
  let baseUrl = '';
  let passwordHash = '';
  let email = '';
  let userId = '';
  let organizationId = '';

  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const login = async () => {
    const res = await call('POST', '/login', { email, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { token: string; refreshToken: string };
  };
  const refresh = (refreshToken: string) => call('POST', '/refresh', { refreshToken });
  const me = (token: string) => call('GET', '/me', undefined, token);
  const events = async (eventType: string) =>
    (await dbConfig.query(
      'SELECT * FROM login_activity_logs WHERE user_id = $1 AND event_type = $2',
      [userId, eventType],
    )) as any[];
  const sessions = () =>
    dbConfig.query('SELECT * FROM user_sessions WHERE user_id = $1 ORDER BY login_at', [userId]);
  /** Makes the last recorded activity look like it happened on an earlier day. */
  const lastSeenYesterday = () =>
    dbConfig.query('UPDATE users SET last_login_date = $2 WHERE user_id = $1', [
      userId,
      startOfIstDay(unixSeconds()) - 1,
    ]);
  const ageRotation = (seconds: number) =>
    dbConfig.query(
      'UPDATE user_sessions SET refresh_rotated_at = refresh_rotated_at - $2 WHERE user_id = $1',
      [userId, seconds],
    );

  before(async () => {
    // Creates whole organizations: only run against a disposable database, never the one in .env.
    if (process.env.REQUIRE_DB !== 'true') return;
    await initializeDatabase();
    connected = true;
    passwordHash = await hashPassword(PASSWORD);
    const authRouter = require('./auth.router').default as Router;
    const app = express();
    app.use(express.json());
    app.use('/', authRouter);
    ErrorsMiddlewar.setup(app);
    server = http.createServer(app).listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (!connected) return;
    server.closeAllConnections();
    server.close();
    await dbConfig.destroy();
  });

  beforeEach(async (t) => {
    if (!connected) return (t as any).skip('Set REQUIRE_DB=true with a disposable database');
    counter += 1;
    email = `refresh-${run}-${counter}@example.com`;
    const user = await Container.get(AuthRepository).registerOrganizationAdmin({
      fullName: 'Asha Rao',
      email,
      passwordHash,
      organizationName: `Refresh Test ${run} ${counter}`,
      mobileNumber: null,
      consumeOtp: async () => undefined,
    });
    userId = user.userId;
    organizationId = user.organizationId;
  });

  it('issues a 1-hour access token and a 7-day session, and stores only a hash', async () => {
    const auth = await login();
    const claims = jwt.decode(auth.token) as jwt.JwtPayload;
    assert.equal(claims.exp! - claims.iat!, 60 * 60);
    const [session] = await sessions();
    assert.ok(Math.abs(Number(session.expires_at) - (unixSeconds() + 7 * DAY)) < 5);
    assert.ok(!Object.values(session).includes(auth.refreshToken));
  });

  it('rotates the token and moves the session 7 days ahead', async () => {
    const auth = await login();
    await dbConfig.query('UPDATE user_sessions SET expires_at = $2 WHERE user_id = $1', [
      userId,
      unixSeconds() + 60,
    ]);
    const next = await refresh(auth.refreshToken);
    assert.equal(next.status, 200, JSON.stringify(next.body));
    assert.notEqual(next.body.refreshToken, auth.refreshToken);
    assert.equal(next.body.user.email, email);
    assert.equal((await me(next.body.token)).status, 200);
    const [session] = await sessions();
    assert.ok(Number(session.expires_at) > unixSeconds() + 7 * DAY - 5);
    assert.equal((await refresh(next.body.refreshToken)).status, 200);
  });

  it('gives tabs that refresh together the same new token', async () => {
    const auth = await login();
    const results = await Promise.all(Array.from({ length: 6 }, () => refresh(auth.refreshToken)));
    assert.deepEqual([...new Set(results.map((r) => r.status))], [200]);
    assert.equal(new Set(results.map((r) => r.body.refreshToken)).size, 1);
    await ageRotation(120);
    assert.equal((await refresh(results[0].body.refreshToken)).status, 200);
  });

  it('revokes the session when a replaced token is used after the grace period', async () => {
    const auth = await login();
    const next = await refresh(auth.refreshToken);
    await ageRotation(120);
    assert.equal((await refresh(auth.refreshToken)).status, 401);
    assert.equal((await refresh(next.body.refreshToken)).status, 401);
    assert.equal((await me(next.body.token)).status, 401);
    const [row] = await events('session_revoked');
    assert.equal(row.failure_reason_code, 'REFRESH_TOKEN_REUSED');
  });

  it('requires a login after 7 days without use, and rejects unknown tokens', async () => {
    const auth = await login();
    await dbConfig.query('UPDATE user_sessions SET expires_at = $2 WHERE user_id = $1', [
      userId,
      unixSeconds() - 1,
    ]);
    assert.equal((await refresh(auth.refreshToken)).status, 401);
    assert.equal((await refresh('unknown')).status, 401);
    assert.equal((await call('POST', '/refresh', {})).status, 400);
  });

  it('rejects inactive users and suspended organizations', async () => {
    const auth = await login();
    await dbConfig.query('UPDATE users SET is_active = FALSE WHERE user_id = $1', [userId]);
    assert.equal((await refresh(auth.refreshToken)).status, 401);
    await dbConfig.query('UPDATE users SET is_active = TRUE WHERE user_id = $1', [userId]);
    await dbConfig.query(
      `UPDATE organizations SET status = 'suspended' WHERE organization_id = $1`,
      [organizationId],
    );
    assert.equal((await refresh(auth.refreshToken)).status, 401);
  });

  it('records one activity row per user per day, across devices and parallel requests', async () => {
    const phone = await login();
    const laptop = await login();
    const first = await refresh(phone.refreshToken);
    assert.equal((await events('session_active')).length, 0, 'the login already covers today');

    await lastSeenYesterday();
    const [a, b] = await Promise.all([
      refresh(first.body.refreshToken),
      refresh(laptop.refreshToken),
      refresh(laptop.refreshToken),
    ]);
    const rows = await events('session_active');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].username_or_email, email);

    await lastSeenYesterday();
    await refresh(a.body.refreshToken);
    await refresh(b.body.refreshToken);
    assert.equal((await events('session_active')).length, 2);
  });

  it('logs out with an expired access token, and still supports Bearer logout', async () => {
    const one = await login();
    const claims = jwt.decode(one.token) as jwt.JwtPayload;
    const expired = jwt.sign({ ...claims, exp: unixSeconds() - 10 }, env.JWT_SECRET);
    const out = await call('POST', '/logout', { refreshToken: one.refreshToken }, expired);
    assert.equal(out.status, 200);
    assert.equal((await refresh(one.refreshToken)).status, 401);

    const two = await login();
    assert.equal((await call('POST', '/logout', undefined, two.token)).status, 200);
    assert.equal((await refresh(two.refreshToken)).status, 401);
    assert.equal((await events('logout')).length, 2);
    assert.equal((await call('POST', '/logout')).status, 401);
  });

  it('ends other sessions when the password changes', async () => {
    const current = await login();
    const other = await login();
    const { sessionId } = jwt.decode(current.token) as { sessionId: string };
    await Container.get(StaffPortalService).changeOwnPassword(
      organizationId,
      userId,
      PASSWORD,
      PASSWORD,
      sessionId,
    );
    assert.equal((await refresh(other.refreshToken)).status, 401);
    const kept = await refresh(current.refreshToken);
    assert.equal(kept.status, 200);

    await Container.get(UserService).resetPassword(organizationId, userId, userId, PASSWORD);
    assert.equal((await refresh(kept.body.refreshToken)).status, 401);
  });
});
