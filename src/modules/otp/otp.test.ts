import 'reflect-metadata';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import express from 'express';
import ErrorsMiddlewar from '../../middlewares/error';
import { authSchemas } from '../auth/auth.schema';
import { MAX_OTP_REQUESTS_PER_IP, createOtpIpLimiter } from './otp-ip-limiter';
import { hashOtp } from './otp.service';

const valid = {
  fullName: 'Asha Rao',
  email: 'asha@example.com',
  password: 'Password@1',
  organizationName: 'Asha Traders',
};

describe('OTP helpers', () => {
  it('hashes per code row and never contains the code', () => {
    const hash = hashOtp('row-1', '482913');
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(hash, hashOtp('row-1', '482913'));
    assert.notEqual(hash, hashOtp('row-2', '482913'));
    assert.notEqual(hash, hashOtp('row-1', '482914'));
  });

  it('requires a 6-digit code to register', () => {
    assert.equal(authSchemas.register.safeParse(valid).success, false);
    for (const otp of ['12345', '1234567', '12a456', '']) {
      assert.equal(authSchemas.register.safeParse({ ...valid, otp }).success, false, otp);
    }
    assert.equal(authSchemas.register.safeParse({ ...valid, otp: '012345' }).success, true);
  });

  it('limits code requests per client and returns details to the caller', async () => {
    const app = express();
    app.post('/', createOtpIpLimiter(), (_req, res) => void res.json({ ok: true }));
    ErrorsMiddlewar.setup(app);
    const server = http.createServer(app).listen(0);
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const post = (ip: string) =>
        fetch(url, { method: 'POST', headers: { 'x-forwarded-for': ip } });
      for (let i = 0; i < MAX_OTP_REQUESTS_PER_IP; i += 1) {
        assert.equal((await post('10.0.0.1')).status, 200);
      }
      const blocked = await post('10.0.0.1');
      assert.equal(blocked.status, 429);
      const body = (await blocked.json()) as any;
      assert.equal(body.errors.type, 'Otp.rateLimited');
      assert.ok(body.errors.details.retryAfterSeconds > 0);
      assert.equal((await post('10.0.0.2')).status, 200);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
