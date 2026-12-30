/**
 * Checks the SMTP settings in .env and sends one sample OTP email.
 *
 *   npm run email:test -- you@example.com
 */
import 'reflect-metadata';
import { env } from '../../config/env';
import { EmailService } from './email.service';

async function main(): Promise<void> {
  const to = process.argv[2];
  if (!to?.includes('@')) {
    throw new Error('Usage: npm run email:test -- you@example.com');
  }
  const service = new EmailService();
  if (!service.isEnabled) {
    throw new Error('Set EMAIL_ENABLED=true, SMTP_USER and SMTP_PASS in .env first.');
  }
  await service.verifyConnection();
  console.log(`SMTP login OK (${env.SMTP_HOST}:${env.SMTP_PORT})`);
  await service.sendOtp({ to, otp: '482913', purpose: 'generic', expiresInMinutes: 10 });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
