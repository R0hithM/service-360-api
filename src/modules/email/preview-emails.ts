/**
 * Renders every OTP email with sample data into .email-previews/. Sends nothing.
 *
 *   npm run email:preview
 */
import fs from 'node:fs';
import path from 'node:path';
import { OTP_PURPOSES, OtpPurpose, buildOtpEmail } from './otp-email';

const OUT_DIR = path.join(__dirname, '../../../.email-previews');
fs.mkdirSync(OUT_DIR, { recursive: true });

const links = (Object.keys(OTP_PURPOSES) as OtpPurpose[]).map((purpose) => {
  const { subject, html, text } = buildOtpEmail({
    recipientName: 'Rahul Verma',
    otp: '482913',
    purpose,
    expiresInMinutes: 10,
  });
  const name = `otp-${purpose}`;
  fs.writeFileSync(path.join(OUT_DIR, `${name}.html`), html);
  fs.writeFileSync(path.join(OUT_DIR, `${name}.txt`), text);
  return `<li><a href="${name}.html">${name}</a> (<a href="${name}.txt">text</a>): ${subject}</li>`;
});

const indexFile = path.join(OUT_DIR, 'index.html');
fs.writeFileSync(
  indexFile,
  `<!DOCTYPE html><meta charset="utf-8"><title>Email previews</title><h1>Email previews</h1><ul>${links.join('')}</ul>`,
);
console.log(`Open ${indexFile}`);
