import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Service } from 'typedi';
import type { EntityManager } from 'typeorm';
import { dbConfig } from '../../config/db';
import { env } from '../../config/env';
import { ApiError } from '../../models/api-error';
import { unixSeconds } from '../../utils/unix-time';
import { EmailService } from '../email/email.service';
import type { OtpPurpose } from '../email/otp-email';

export const OTP_RULES = {
  EXPIRES_IN_MINUTES: 10,
  MAX_ATTEMPTS: 5,
  /** Emails per address and purpose in any rolling hour. Failed sends are not counted. */
  MAX_SENDS_PER_HOUR: 3,
  RESEND_AFTER_SECONDS: 60,
} as const;

const HOUR = 60 * 60;
const KEEP_ROWS_FOR = 24 * HOUR;

export interface OtpSentResult {
  expiresInSeconds: number;
  resendAfterSeconds: number;
  /** Emails still allowed for this address and purpose in the current hour. */
  sendsLeft: number;
}

/** Bound to the row id, so a hash is useless for any other code. */
export function hashOtp(otpId: string, otp: string): string {
  return createHmac('sha256', env.JWT_SECRET).update(`email-otp:${otpId}:${otp}`).digest('hex');
}

function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const expired = () =>
  new ApiError('Otp.expired', 'This code has expired or was already used. Request a new one.');
const tooManyAttempts = () =>
  new ApiError('Otp.tooManyAttempts', 'Too many wrong attempts. Request a new code.', 400, {
    attemptsLeft: 0,
  });

/**
 * Creates, emails and checks one-time codes. Callers pass a lower-cased email.
 *
 * Usage: `request()` -> user types the code -> `verify()` -> `consume()` inside
 * the transaction that does the protected work.
 */
@Service()
export class OtpService {
  constructor(private readonly emailService: EmailService) {}

  async request(input: {
    email: string;
    purpose: OtpPurpose;
    recipientName?: string;
  }): Promise<OtpSentResult> {
    const { email, purpose, recipientName } = input;
    const otpId = randomUUID();
    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');

    const sendsLeft = await dbConfig.transaction(async (manager) => {
      // Serialises requests for one address, so parallel clicks cannot pass the limit together.
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `email-otp:${purpose}:${email}`,
      ]);
      const now = unixSeconds();
      const recent = (await manager.query(
        `SELECT created_date FROM email_otps
         WHERE email = $1 AND purpose = $2 AND send_failed = FALSE AND created_date > $3
         ORDER BY created_date DESC`,
        [email, purpose, now - HOUR],
      )) as Array<{ created_date: string }>;

      const oldest = recent[OTP_RULES.MAX_SENDS_PER_HOUR - 1];
      if (oldest) {
        const retryAfterSeconds = Math.max(1, Number(oldest.created_date) + HOUR - now);
        const minutes = Math.ceil(retryAfterSeconds / 60);
        throw new ApiError(
          'Otp.rateLimited',
          `Too many codes requested for this email. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
          429,
          { retryAfterSeconds },
        );
      }
      if (recent[0]) {
        const retryAfterSeconds =
          Number(recent[0].created_date) + OTP_RULES.RESEND_AFTER_SECONDS - now;
        if (retryAfterSeconds > 0) {
          throw new ApiError(
            'Otp.rateLimited',
            `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before requesting another code.`,
            429,
            { retryAfterSeconds },
          );
        }
      }

      await manager.query('DELETE FROM email_otps WHERE created_date < $1', [now - KEEP_ROWS_FOR]);
      await manager.query(
        `INSERT INTO email_otps (otp_id, email, purpose, code_hash, expires_date, created_date)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [otpId, email, purpose, hashOtp(otpId, otp), now + OTP_RULES.EXPIRES_IN_MINUTES * 60, now],
      );
      return OTP_RULES.MAX_SENDS_PER_HOUR - recent.length - 1;
    });

    // Sent after the commit: SMTP can take seconds and must not hold a database connection.
    const sent = await this.emailService
      .sendOtp({
        to: email,
        recipientName,
        otp,
        purpose,
        expiresInMinutes: OTP_RULES.EXPIRES_IN_MINUTES,
      })
      .then((result) => result.sent)
      .catch(() => false); // EmailService has already logged the cause
    if (!sent) {
      await dbConfig.query('UPDATE email_otps SET send_failed = TRUE WHERE otp_id = $1', [otpId]);
      throw new ApiError(
        'Otp.sendFailed',
        'We could not send the verification email. Please try again in a few minutes.',
        503,
      );
    }

    return {
      expiresInSeconds: OTP_RULES.EXPIRES_IN_MINUTES * 60,
      resendAfterSeconds: OTP_RULES.RESEND_AFTER_SECONDS,
      sendsLeft,
    };
  }

  /** Checks a code against the newest one sent. Returns its id for `consume()`; throws if wrong. */
  async verify(input: { email: string; purpose: OtpPurpose; otp: string }): Promise<string> {
    const [latest] = (await dbConfig.query(
      `SELECT otp_id, code_hash FROM email_otps
       WHERE email = $1 AND purpose = $2 AND send_failed = FALSE
       ORDER BY created_date DESC LIMIT 1`,
      [input.email, input.purpose],
    )) as Array<{ otp_id: string; code_hash: string }>;
    if (!latest) throw expired();

    // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
    const [counted] = (await dbConfig.query(
      `UPDATE email_otps SET attempt_count = attempt_count + 1
       WHERE otp_id = $1 AND consumed_date IS NULL AND expires_date > $2 AND attempt_count < $3
       RETURNING attempt_count`,
      [latest.otp_id, unixSeconds(), OTP_RULES.MAX_ATTEMPTS],
    )) as [Array<{ attempt_count: number }>, number];

    if (!counted.length) {
      const [row] = (await dbConfig.query(
        `SELECT 1 FROM email_otps
         WHERE otp_id = $1 AND consumed_date IS NULL AND expires_date > $2`,
        [latest.otp_id, unixSeconds()],
      )) as unknown[];
      throw row ? tooManyAttempts() : expired();
    }

    if (!hashesMatch(latest.code_hash, hashOtp(latest.otp_id, input.otp))) {
      const attemptsLeft = OTP_RULES.MAX_ATTEMPTS - counted[0].attempt_count;
      if (attemptsLeft <= 0) throw tooManyAttempts();
      throw new ApiError(
        'Otp.invalid',
        `Incorrect code. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left.`,
        400,
        { attemptsLeft },
      );
    }
    return latest.otp_id;
  }

  /**
   * Marks a verified code as used. Pass the transaction's manager: if the work
   * rolls back, the code stays usable; if two requests race, only one wins.
   */
  async consume(otpId: string, manager: EntityManager): Promise<void> {
    const [rows] = (await manager.query(
      `UPDATE email_otps SET consumed_date = $2
       WHERE otp_id = $1 AND consumed_date IS NULL RETURNING otp_id`,
      [otpId, unixSeconds()],
    )) as [unknown[], number];
    if (!rows.length) throw expired();
  }
}
