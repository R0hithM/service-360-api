import 'reflect-metadata';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import express, { Router } from 'express';
import { Container } from 'typedi';
import { dbConfig, initializeDatabase } from '../../config/db';
import ErrorsMiddlewar from '../../middlewares/error';
import { EmailService } from '../email/email.service';
import { OTP_RULES, OtpService } from './otp.service';

/** Captures codes instead of emailing them. Registered before the auth router resolves services. */
const sentCodes: string[] = [];
let sendWorks = true;
Container.set(EmailService, {
  sendOtp: async ({ otp }: { otp: string }) => {
    if (!sendWorks) throw new Error('smtp down');
    sentCodes.push(otp);
    return { sent: true };
  },
  sendNewOrganizationAlert: async () => ({ sent: false }),
  sendNewUserAlert: async () => ({ sent: false }),
} as unknown as EmailService);

const PURPOSE = 'organization_registration' as const;
const run = `${Date.now()}`;
const ORG_PREFIX = `Otp Test ${run}`;
let counter = 0;

const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');
const lastCode = () => sentCodes[sentCodes.length - 1];
const isType = (type: string) => (err: any) => err.type === type;

describe('Email OTP registration - Live PostgreSQL Integration Tests', () => {
  let connected = false;
  let server: http.Server;
  let baseUrl = '';
  let otpService: OtpService;
  let email = '';

  const post = async (path: string, body: unknown) => {
    counter += 1;
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `10.1.${Math.floor(counter / 250)}.${counter % 250}`,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const requestOtp = (extra = {}) =>
    post('/register/request-otp', { email, fullName: 'Asha Rao', ...extra });
  const register = (otp: string | undefined, extra = {}) =>
    post('/register', {
      email,
      fullName: 'Asha Rao',
      password: 'Password@1',
      organizationName: `${ORG_PREFIX} ${counter}`,
      otp,
      ...extra,
    });
  /** Moves this email's codes into the past, so tests need not wait for real time. */
  const age = (seconds: number) =>
    dbConfig.query(
      `UPDATE email_otps SET created_date = created_date - $2, expires_date = expires_date - $2 WHERE email = $1`,
      [email, seconds],
    );
  const userCount = async () =>
    Number(
      (await dbConfig.query('SELECT COUNT(*) AS n FROM users WHERE email = $1', [email]))[0].n,
    );

  before(async () => {
    // These tests create whole organizations, which cannot be cleanly deleted. Only run
    // against a database that was explicitly provided for tests, never the one in .env.
    if (process.env.REQUIRE_DB !== 'true') return;
    await initializeDatabase();
    connected = true;
    otpService = Container.get(OtpService);
    // Loaded here, not imported at the top: the router resolves its services on load.
    const authRouter = require('../auth/auth.router').default as Router;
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
    await dbConfig.query('DELETE FROM email_otps WHERE email LIKE $1', [`otp-${run}-%`]);
    await dbConfig.destroy();
  });

  beforeEach((t) => {
    if (!connected) return (t as any).skip('Set REQUIRE_DB=true with a disposable database');
    counter += 1;
    sendWorks = true;
    email = `otp-${run}-${counter}@example.com`;
  });

  it('creates the organization only with a valid code, and marks the email verified', async () => {
    const sent = await requestOtp();
    assert.equal(sent.status, 200);
    assert.deepEqual(sent.body.data, {
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
      sendsLeft: 2,
    });
    const code = lastCode();

    assert.equal((await register(undefined)).status, 400);
    const wrong = await register(wrongCode(code));
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.errors.type, 'Otp.invalid');
    assert.equal(wrong.body.errors.details.attemptsLeft, 4);
    assert.equal(await userCount(), 0);

    const ok = await register(code, { email: email.toUpperCase() });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.ok(ok.body.token);
    const [user] = await dbConfig.query('SELECT email_verified_date FROM users WHERE email = $1', [
      email,
    ]);
    assert.ok(Number(user.email_verified_date) > 0);

    await assert.rejects(
      otpService.verify({ email, purpose: PURPOSE, otp: code }),
      isType('Otp.expired'),
    );
    assert.equal((await requestOtp()).status, 409);
  });

  it('never stores the code itself', async () => {
    await requestOtp();
    const [row] = await dbConfig.query('SELECT * FROM email_otps WHERE email = $1', [email]);
    assert.ok(!Object.values(row).includes(lastCode()));
  });

  it('waits 60 seconds between emails and allows 3 per hour', async () => {
    assert.equal((await requestOtp()).status, 200);
    const tooSoon = await requestOtp();
    assert.equal(tooSoon.status, 429);
    assert.ok(tooSoon.body.errors.details.retryAfterSeconds <= 60);
    await age(61);
    assert.equal((await requestOtp()).status, 200);
    await age(61);
    assert.equal((await requestOtp()).body.data.sendsLeft, 0);
    await age(61);
    const fourth = await requestOtp();
    assert.equal(fourth.status, 429);
    assert.ok(fourth.body.errors.details.retryAfterSeconds > 3000);
    await age(3600);
    assert.equal((await requestOtp()).status, 200);
  });

  it('sends one email when requests arrive together', async () => {
    const before = sentCodes.length;
    const results = await Promise.all(Array.from({ length: 5 }, () => requestOtp()));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(sentCodes.length, before + 1);
  });

  it('locks a code after 5 wrong attempts, and a new code works', async () => {
    await requestOtp();
    const code = lastCode();
    for (let left = 4; left >= 1; left -= 1) {
      assert.equal((await register(wrongCode(code))).body.errors.details.attemptsLeft, left);
    }
    assert.equal((await register(wrongCode(code))).body.errors.type, 'Otp.tooManyAttempts');
    assert.equal((await register(code)).body.errors.type, 'Otp.tooManyAttempts');
    assert.equal(await userCount(), 0);
    await age(61);
    await requestOtp();
    assert.equal((await register(lastCode())).status, 201);
  });

  it('does not allow extra guesses in parallel', async () => {
    await requestOtp();
    const wrong = wrongCode(lastCode());
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => otpService.verify({ email, purpose: PURPOSE, otp: wrong })),
    );
    const types = results.map((r) => (r as PromiseRejectedResult).reason.type);
    assert.equal(types.filter((t) => t === 'Otp.invalid').length, OTP_RULES.MAX_ATTEMPTS - 1);
    const [row] = await dbConfig.query('SELECT attempt_count FROM email_otps WHERE email = $1', [
      email,
    ]);
    assert.equal(row.attempt_count, OTP_RULES.MAX_ATTEMPTS);
  });

  it('rejects expired codes and replaced codes', async () => {
    await requestOtp();
    const first = lastCode();
    await age(61);
    await requestOtp();
    const second = lastCode();
    if (first !== second) {
      assert.equal((await register(first)).body.errors.type, 'Otp.invalid');
    }
    await age(600);
    assert.equal((await register(second)).body.errors.type, 'Otp.expired');
    assert.equal(await userCount(), 0);
  });

  it('creates one organization when the same code is submitted twice at once', async () => {
    await requestOtp();
    const code = lastCode();
    const results = await Promise.all([register(code), register(code)]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await userCount(), 1);
  });

  it('keeps the code usable when creation fails', async () => {
    await requestOtp();
    const code = lastCode();
    const otpId = await otpService.verify({ email, purpose: PURPOSE, otp: code });
    await assert.rejects(
      dbConfig.transaction(async (manager) => {
        await otpService.consume(otpId, manager);
        throw new Error('creation failed');
      }),
    );
    assert.equal((await register(code)).status, 201);
  });

  it('refuses a taken mobile number before sending a code', async () => {
    const mobileNumber = `9${run.slice(-9)}`;
    await requestOtp({ mobileNumber });
    assert.equal((await register(lastCode(), { mobileNumber })).status, 201);
    email = `otp-${run}-${counter}-b@example.com`;
    const before = sentCodes.length;
    assert.equal((await requestOtp({ mobileNumber })).status, 409);
    assert.equal(sentCodes.length, before);
  });

  it('reports a failed email and does not count it', async () => {
    sendWorks = false;
    for (let i = 0; i < 4; i += 1) {
      const failed = await requestOtp();
      assert.equal(failed.status, 503);
      assert.equal(failed.body.errors.type, 'Otp.sendFailed');
    }
    sendWorks = true;
    assert.equal((await requestOtp()).body.data.sendsLeft, 2);
  });
});
