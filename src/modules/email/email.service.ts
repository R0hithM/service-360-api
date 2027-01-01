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

export interface DailyLoginOrgRow {
  organizationName: string;
  uniqueUsers: number;
  loginCount: number;
  lastLoginIst: string;
}

export interface DailyLoginUserRow {
  fullName: string;
  email: string;
  organizationName: string;
  roleLabel: string;
  portalType: 'ERP / Admin' | 'Staff Portal' | 'ERP + Staff';
  loginCount: number;
  lastLoginIst: string;
}

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIstTimestamp(date: Date = new Date()): string {
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date) + ' IST'
  );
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

  /** Sends an internal alert to support@vyavast.in when a new organization registers. */
  async sendNewOrganizationAlert(input: {
    organizationId: string;
    organizationName: string;
    ownerName: string;
    ownerEmail: string;
    ownerMobile?: string | null;
  }): Promise<EmailResult> {
    const ts = formatIstTimestamp();
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0b162d;border-bottom:2px solid #e2e8f0;padding-bottom:8px;">New Organization Registered</h2>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr><td style="padding:8px 0;color:#64748b;width:170px;">Organization</td><td style="padding:8px 0;font-weight:bold;">${escapeHtml(input.organizationName)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Owner Name</td><td style="padding:8px 0;">${escapeHtml(input.ownerName)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Email</td><td style="padding:8px 0;">${escapeHtml(input.ownerEmail)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Mobile</td><td style="padding:8px 0;">${escapeHtml(input.ownerMobile || '—')}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Organization ID</td><td style="padding:8px 0;font-family:monospace;font-size:12px;">${escapeHtml(input.organizationId)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Registered At</td><td style="padding:8px 0;">${escapeHtml(ts)}</td></tr>
        </table>
      </div>
    `;
    const text = `New Organization Registered\nOrg: ${input.organizationName}\nOwner: ${input.ownerName}\nEmail: ${input.ownerEmail}\nMobile: ${input.ownerMobile || '—'}\nID: ${input.organizationId}\nAt: ${ts}`;
    return this.send({
      to: env.SUPPORT_NOTIFY_EMAIL,
      subject: `[Vyavast] New Organization: ${input.organizationName}`,
      html,
      text,
    });
  }

  /** Sends an internal alert to support@vyavast.in when a new ERP user or Staff member is created. */
  async sendNewUserAlert(input: {
    accountType: 'ERP User' | 'Staff Member';
    name: string;
    email: string;
    mobile?: string | null;
    organizationName: string;
    roleLabel?: string | null;
    staffType?: string | null;
  }): Promise<EmailResult> {
    const ts = formatIstTimestamp();
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0b162d;border-bottom:2px solid #e2e8f0;padding-bottom:8px;">New ${escapeHtml(input.accountType)} Created</h2>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr><td style="padding:8px 0;color:#64748b;width:170px;">Account Type</td><td style="padding:8px 0;font-weight:bold;">${escapeHtml(input.accountType)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Name</td><td style="padding:8px 0;">${escapeHtml(input.name)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Email</td><td style="padding:8px 0;">${escapeHtml(input.email || '—')}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Mobile</td><td style="padding:8px 0;">${escapeHtml(input.mobile || '—')}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Organization</td><td style="padding:8px 0;">${escapeHtml(input.organizationName)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;">Role</td><td style="padding:8px 0;">${escapeHtml(input.roleLabel || '—')}</td></tr>
          ${input.staffType ? `<tr><td style="padding:8px 0;color:#64748b;">Staff Type</td><td style="padding:8px 0;">${escapeHtml(input.staffType)}</td></tr>` : ''}
          <tr><td style="padding:8px 0;color:#64748b;">Created At</td><td style="padding:8px 0;">${escapeHtml(ts)}</td></tr>
        </table>
      </div>
    `;
    const text = `New ${input.accountType} Created\nName: ${input.name}\nEmail: ${input.email || '—'}\nMobile: ${input.mobile || '—'}\nOrg: ${input.organizationName}\nRole: ${input.roleLabel || '—'}\nAt: ${ts}`;
    return this.send({
      to: env.SUPPORT_NOTIFY_EMAIL,
      subject: `[Vyavast] New ${input.accountType}: ${input.name}`,
      html,
      text,
    });
  }

  /** Sends the daily 10:00 PM IST login digest to support@vyavast.in. */
  async sendDailyLoginDigest(input: {
    reportDate: string;
    totalOrganizations: number;
    totalUniqueUsers: number;
    totalSessions: number;
    organizations: DailyLoginOrgRow[];
    users: DailyLoginUserRow[];
  }): Promise<EmailResult> {
    const orgRowsHtml = input.organizations.length
      ? input.organizations
          .map(
            (o) =>
              `<tr>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(o.organizationName)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;text-align:center;">${o.uniqueUsers}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;text-align:center;">${o.loginCount}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(o.lastLoginIst)}</td>
              </tr>`,
          )
          .join('')
      : `<tr><td colspan="4" style="padding:10px;border:1px solid #e2e8f0;text-align:center;color:#64748b;">No organization logins today.</td></tr>`;

    const userRowsHtml = input.users.length
      ? input.users
          .map(
            (u) =>
              `<tr>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.fullName)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.email)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.organizationName)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.roleLabel)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.portalType)}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;text-align:center;">${u.loginCount}</td>
                <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(u.lastLoginIst)}</td>
              </tr>`,
          )
          .join('')
      : `<tr><td colspan="7" style="padding:10px;border:1px solid #e2e8f0;text-align:center;color:#64748b;">No user/staff logins today.</td></tr>`;

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:900px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0b162d;border-bottom:2px solid #e2e8f0;padding-bottom:8px;">
          Daily Login Activity Report — ${escapeHtml(input.reportDate)} (10:00 PM IST)
        </h2>
        <div style="display:flex;gap:12px;margin:16px 0;font-size:14px;">
          <div style="background:#f1f5f9;padding:12px 16px;border-radius:8px;"><strong>Organizations:</strong> ${input.totalOrganizations}</div>
          <div style="background:#f1f5f9;padding:12px 16px;border-radius:8px;"><strong>Unique Users / Staff:</strong> ${input.totalUniqueUsers}</div>
          <div style="background:#f1f5f9;padding:12px 16px;border-radius:8px;"><strong>Total Logins:</strong> ${input.totalSessions}</div>
        </div>
        <h3 style="margin-top:20px;">Organizations Logged In Today</h3>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Organization</th>
              <th style="padding:8px;border:1px solid #e2e8f0;">Unique Users</th>
              <th style="padding:8px;border:1px solid #e2e8f0;">Logins</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Last Login (IST)</th>
            </tr>
          </thead>
          <tbody>${orgRowsHtml}</tbody>
        </table>
        <h3 style="margin-top:24px;">Staff &amp; Users Logged In Today</h3>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Name</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Email</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Organization</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Role</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Portal</th>
              <th style="padding:8px;border:1px solid #e2e8f0;">Logins</th>
              <th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">Last Login (IST)</th>
            </tr>
          </thead>
          <tbody>${userRowsHtml}</tbody>
        </table>
      </div>
    `;

    const text = `Daily Login Digest (${input.reportDate} 10:00 PM IST)\nOrganizations: ${input.totalOrganizations}\nUnique Users/Staff: ${input.totalUniqueUsers}\nTotal Logins: ${input.totalSessions}`;

    return this.send({
      to: env.SUPPORT_NOTIFY_EMAIL,
      subject: `[Vyavast] Daily Login Report (${input.reportDate}) — ${input.totalOrganizations} Orgs, ${input.totalUniqueUsers} Users`,
      html,
      text,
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
