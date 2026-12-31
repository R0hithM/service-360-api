import nodemailer, { Transporter } from 'nodemailer';
import { Service } from 'typedi';
import { env, isTest } from '../../config/env';
import { logger } from '../../utils/logger';
import { EmailTemplateContext, renderEmail } from './email-renderer';
import { OtpEmailInput, buildOtpEmail } from './otp-email';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

export interface EmailResult {
  /** False when sending is disabled for this environment. */
  sent: boolean;
  messageId?: string;
}

// nodemailer's defaults wait for minutes; callers send from inside HTTP requests.
const CONNECT_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 20_000;

/** `rahul@example.com` -> `r***@example.com` */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at > 0 ? `${email[0]}***${email.slice(at)}` : '***';
}

@Service()
export class EmailService {
  private transporter?: Transporter;

  get isEnabled(): boolean {
    return env.EMAIL_ENABLED && !this.isTestRun();
  }

  /** Sends one email. Throws when the SMTP server rejects it or cannot be reached. */
  async send(message: EmailMessage): Promise<EmailResult> {
    const ref = { to: maskEmail(message.to), subject: message.subject };
    if (!this.isEnabled) {
      logger.info('Email: disabled, not sent', ref);
      return { sent: false };
    }
    try {
      const info = await this.getTransporter().sendMail({
        from: { name: env.SMTP_FROM_NAME, address: env.SMTP_FROM_EMAIL ?? env.SMTP_USER ?? '' },
        // An address object, so a comma in the value can never add recipients.
        to: { name: '', address: message.to },
        replyTo: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });
      logger.info('Email: sent', { ...ref, messageId: info.messageId });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      // Only the error code: SMTP error text can repeat the full recipient address.
      logger.error('Email: sending failed', { ...ref, code: (error as { code?: string })?.code });
      throw error;
    }
  }

  /** Renders templates/email/<template>.hbs in the shared layout and sends it. */
  async sendTemplate(
    to: string,
    template: string,
    context: EmailTemplateContext,
  ): Promise<EmailResult> {
    return this.send({ to, subject: context.subject, ...renderEmail(template, context) });
  }

  /** Sends a one-time code. Creating, storing and checking the code is up to the caller. */
  async sendOtp({ to, ...otp }: OtpEmailInput & { to: string }): Promise<EmailResult> {
    return this.send({ to, ...buildOtpEmail(otp) });
  }

  /** Sends a staff portal account activation email with a single-use Set Password link. */
  async sendStaffActivation(input: {
    to: string;
    recipientName?: string | null;
    organizationName: string;
    roleName?: string | null;
    resetUrl: string;
    expiryHours: number;
  }): Promise<EmailResult> {
    return this.sendTemplate(input.to, 'staff-activation', {
      subject: `Activate your ${input.organizationName} account`,
      preheader: 'Click inside to set your password and activate your login.',
      recipientName: input.recipientName?.trim() || '',
      organizationName: input.organizationName,
      email: input.to,
      roleName: input.roleName?.trim() || 'Staff Member',
      resetUrl: input.resetUrl,
      expiryHours: input.expiryHours,
    });
  }

  /** Checks the SMTP connection and login without sending anything. */
  async verifyConnection(): Promise<void> {
    await this.getTransporter().verify();
  }

  /** `node --test` sets NODE_TEST_CONTEXT, so tests never email even with a live local .env. */
  protected isTestRun(): boolean {
    return isTest() || Boolean(process.env.NODE_TEST_CONTEXT);
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      const secure = env.SMTP_PORT === 465;
      this.transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure,
        requireTLS: !secure,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        connectionTimeout: CONNECT_TIMEOUT_MS,
        greetingTimeout: CONNECT_TIMEOUT_MS,
        socketTimeout: SOCKET_TIMEOUT_MS,
      });
    }
    return this.transporter;
  }
}
