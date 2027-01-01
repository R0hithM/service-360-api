import { RenderedEmail, renderEmail } from './email-renderer';

interface OtpPurposeCopy {
  subject: string;
  heading: string;
  /** Sentence shown above the code. */
  intro: string;
  /** What to do if the recipient did not ask for the code. */
  ignoreNote: string;
}

/** Wording per OTP purpose. A new purpose only needs a new entry here. */
export const OTP_PURPOSES = {
  email_verification: {
    subject: 'Verify your email address',
    heading: 'Verify your email address',
    intro: 'Enter this code to confirm that this email address belongs to you.',
    ignoreNote: "If you didn't ask to verify this address, you can ignore this email.",
  },
  organization_registration: {
    subject: 'Verify your email to create your organization',
    heading: 'Verify your email address',
    intro: 'Enter this code to finish creating your organization on VYAVAST.',
    ignoreNote:
      "If you didn't try to register, you can ignore this email. No organization will be created.",
  },
  password_reset: {
    subject: 'Reset your password',
    heading: 'Reset your password',
    intro: 'We received a request to reset your password. Enter this code to continue.',
    ignoreNote:
      "If you didn't ask to reset your password, ignore this email. Your password will stay the same.",
  },
  login: {
    subject: 'Your sign-in code',
    heading: 'Sign in to your account',
    intro: 'Enter this code to finish signing in to VYAVAST.',
    ignoreNote:
      "If you didn't request this sign-in code, you can safely ignore this email. No one can sign in without this code.",
  },
  staff_email_change: {
    subject: 'Verify your new login email address',
    heading: 'Verify your new email address',
    intro: 'Enter this code to confirm your updated Staff Portal login email address.',
    ignoreNote:
      "If you didn't ask to update your staff login email, you can ignore this email.",
  },
  generic: {
    subject: 'Your verification code',
    heading: 'Your verification code',
    intro: 'Enter this code to continue.',
    ignoreNote: "If you didn't ask for this code, you can ignore this email.",
  },
} as const satisfies Record<string, OtpPurposeCopy>;

export type OtpPurpose = keyof typeof OTP_PURPOSES;

export interface OtpEmailInput {
  recipientName?: string | null;
  otp: string;
  purpose: OtpPurpose;
  expiresInMinutes: number;
}

/**
 * The code is deliberately left out of the subject and preheader: both show on
 * lock screens and end up in mail logs.
 */
export function buildOtpEmail(input: OtpEmailInput): RenderedEmail & { subject: string } {
  const otp = input.otp.trim();
  if (!otp) throw new Error('OTP email: otp is empty');
  if (!Number.isInteger(input.expiresInMinutes) || input.expiresInMinutes <= 0) {
    throw new Error('OTP email: expiresInMinutes must be a positive whole number');
  }

  const copy = OTP_PURPOSES[input.purpose];
  const expiryLabel = `${input.expiresInMinutes} minute${input.expiresInMinutes === 1 ? '' : 's'}`;
  const rendered = renderEmail('otp', {
    ...copy,
    preheader: `Your code is inside. It expires in ${expiryLabel}.`,
    recipientName: input.recipientName?.trim(),
    otp,
    expiryLabel,
  });
  return { ...rendered, subject: copy.subject };
}
