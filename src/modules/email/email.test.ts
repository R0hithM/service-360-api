import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import nodemailer from 'nodemailer';
import { env } from '../../config/env';
import { renderEmail } from './email-renderer';
import { EmailService, maskEmail } from './email.service';
import { OTP_PURPOSES, OtpPurpose, buildOtpEmail } from './otp-email';

const OTP = '739154';
const purposes = Object.keys(OTP_PURPOSES) as OtpPurpose[];
const otpInput = { otp: OTP, purpose: 'password_reset' as const, expiresInMinutes: 10 };

/** Lets sending through the test guard; nodemailer itself is stubbed below. */
class LiveEmailService extends EmailService {
  protected isTestRun(): boolean {
    return false;
  }
}

const originalEnv = { ...env };
const originalCreate = nodemailer.createTransport;
const consoleMethods = ['log', 'warn', 'error', 'debug'] as const;
const originalConsole = consoleMethods.map((m) => console[m]);

let transports: any[] = [];
let mails: any[] = [];
let logs: string[] = [];
let sendError: Error | null = null;

beforeEach(() => {
  transports = [];
  mails = [];
  logs = [];
  sendError = null;
  Object.assign(env, {
    EMAIL_ENABLED: true,
    SMTP_HOST: 'smtp.test',
    SMTP_PORT: 465,
    SMTP_USER: 'mailbox@example.com',
    SMTP_PASS: 'app-password',
    SMTP_FROM_EMAIL: undefined,
    SMTP_FROM_NAME: 'VYAVAST',
  });
  (nodemailer as any).createTransport = (options: unknown) => {
    transports.push(options);
    return {
      sendMail: async (mail: unknown) => {
        if (sendError) throw sendError;
        mails.push(mail);
        return { messageId: '<id-1>' };
      },
    };
  };
  for (const m of consoleMethods)
    console[m] = (...args: unknown[]) => void logs.push(args.join(' '));
});

afterEach(() => {
  Object.assign(env, originalEnv);
  (nodemailer as any).createTransport = originalCreate;
  consoleMethods.forEach((m, i) => (console[m] = originalConsole[i]));
});

describe('OTP email template', () => {
  for (const purpose of purposes) {
    it(`renders ${purpose} in HTML and text`, () => {
      const { subject, html, text } = buildOtpEmail({
        otp: OTP,
        purpose,
        recipientName: 'Asha',
        expiresInMinutes: 10,
      });
      assert.equal(subject, OTP_PURPOSES[purpose].subject);
      for (const part of [html, text]) {
        assert.ok(part.includes(OTP));
        assert.ok(part.includes('10 minutes'));
        assert.ok(part.includes('Asha'));
        assert.ok(part.includes('VYAVAST'));
        assert.ok(part.includes(OTP_PURPOSES[purpose].heading));
      }
      assert.ok(html.includes(`${env.EMAIL_ASSETS_BASE_URL}/vyavast-icon.png`));
      const preheader = /<div class="preheader"[^>]*>([^<]*)</.exec(html)?.[1];
      assert.ok(preheader);
      assert.ok(!subject.includes(OTP) && !preheader.includes(OTP));
    });
  }

  it('escapes recipient names and copes without one', () => {
    const { html } = buildOtpEmail({ ...otpInput, recipientName: '<img src=x>' });
    assert.ok(!html.includes('<img src=x>'));
    assert.ok(html.includes('&lt;img src'));
    assert.match(buildOtpEmail(otpInput).text, /Hello,/);
  });

  it('uses the singular for one minute and rejects unusable input', () => {
    const { text } = buildOtpEmail({ ...otpInput, expiresInMinutes: 1 });
    assert.ok(text.includes('1 minute') && !text.includes('1 minutes'));
    assert.throws(() => buildOtpEmail({ ...otpInput, otp: ' ' }));
    assert.throws(() => buildOtpEmail({ ...otpInput, expiresInMinutes: 0 }));
  });

  it('fails on an unknown template', () => {
    assert.throws(() => renderEmail('missing', { subject: 'x' }));
  });
});

describe('EmailService', () => {
  it('sends through the configured mailbox over TLS', async () => {
    const result = await new LiveEmailService().sendOtp({ to: 'asha@example.com', ...otpInput });
    assert.deepEqual(result, { sent: true, messageId: '<id-1>' });
    assert.equal(transports[0].secure, true);
    assert.deepEqual(transports[0].auth, { user: 'mailbox@example.com', pass: 'app-password' });
    assert.deepEqual(mails[0].from, { name: 'VYAVAST', address: 'mailbox@example.com' });
    assert.equal(mails[0].to.address, 'asha@example.com');
    assert.ok(mails[0].html.includes(OTP) && mails[0].text.includes(OTP));
  });

  it('requires STARTTLS on port 587 and honours SMTP_FROM_EMAIL', async () => {
    Object.assign(env, { SMTP_PORT: 587, SMTP_FROM_EMAIL: 'no-reply@example.com' });
    await new LiveEmailService().sendOtp({ to: 'asha@example.com', ...otpInput });
    assert.equal(transports[0].secure, false);
    assert.equal(transports[0].requireTLS, true);
    assert.equal(mails[0].from.address, 'no-reply@example.com');
  });

  it('sends nothing when disabled or inside a test run', async () => {
    assert.deepEqual(await new EmailService().sendOtp({ to: 'a@example.com', ...otpInput }), {
      sent: false,
    });
    env.EMAIL_ENABLED = false;
    assert.deepEqual(await new LiveEmailService().sendOtp({ to: 'a@example.com', ...otpInput }), {
      sent: false,
    });
    assert.equal(transports.length, 0);
  });

  it('rethrows SMTP failures and never logs the code or full address', async () => {
    const service = new LiveEmailService();
    await service.sendOtp({ to: 'asha@example.com', ...otpInput });
    sendError = Object.assign(new Error('rejected asha@example.com'), { code: 'EENVELOPE' });
    await assert.rejects(service.sendOtp({ to: 'asha@example.com', ...otpInput }), /rejected/);
    const output = logs.join('\n');
    assert.ok(output.includes('a***@example.com') && output.includes('EENVELOPE'));
    assert.ok(!output.includes(OTP) && !output.includes('asha@example.com'));
  });

  it('masks addresses', () => {
    assert.equal(maskEmail('rahul@example.com'), 'r***@example.com');
    assert.equal(maskEmail('nonsense'), '***');
  });
});
