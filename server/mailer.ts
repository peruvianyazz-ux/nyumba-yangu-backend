import nodemailer from 'nodemailer';

export class MailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailError';
  }
}

function clean(val: string | undefined): string {
  return (val || '').trim();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);
}

/** Email-client-safe HTML: no scripts, remote assets, or unsupported clipboard APIs. */
export function buildVerificationEmailHtml(
  appName: string,
  username: string,
  code: string,
  minutes: number,
  purpose: 'verification' | 'password reset' = 'verification'
): string {
  const app = escapeHtml(appName);
  const name = escapeHtml(username);
  const safeCode = escapeHtml(code);
  const safeMinutes = Math.max(1, Math.floor(minutes));
  const heading = purpose === 'password reset' ? 'Reset your password' : 'Verify your email';
  const explanation = purpose === 'password reset'
    ? `We received a request to reset your ${app} password. Enter this code in Maze to continue.`
    : `Use this code to finish verifying your email address and secure your ${app} account.`;

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#20242b;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;">
    <tr><td style="padding:32px 28px 12px;">
      <p style="margin:0 0 22px;font-size:13px;font-weight:700;letter-spacing:1.4px;color:#64748b;text-transform:uppercase;">${app}</p>
      <h1 style="margin:0 0 14px;font-size:26px;line-height:1.25;color:#171b22;">${heading}</h1>
      <p style="margin:0;font-size:15px;line-height:1.6;color:#4b5563;">Hello ${name}, ${explanation}</p>
    </td></tr>
    <tr><td style="padding:24px 28px 10px;">
      <p style="margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:1px;color:#64748b;text-transform:uppercase;">Your 6-digit code</p>
      <div id="verification-code" style="padding:22px 12px;border:1px solid #e5e7eb;border-radius:12px;background:#f8fafc;text-align:center;font-family:Consolas,'Courier New',monospace;font-size:38px;font-weight:700;letter-spacing:12px;line-height:1.2;color:#111827;">${safeCode}</div>
      <p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#64748b;">Tap and hold the code to select and copy it, then return to Maze.</p>
    </td></tr>
    <tr><td style="padding:18px 28px 30px;">
      <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#4b5563;">This code expires in <strong>${safeMinutes} minutes</strong>. For your security, never share it with anyone.</p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#6b7280;">If you did not request this, you can safely ignore this email.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildResetEmailHtml(appName: string, username: string, code: string, minutes: number): string {
  return buildVerificationEmailHtml(appName, username, code, minutes, 'password reset');
}

export function mailerMode(): 'smtp' | 'console' | 'off' {
  if (
    clean(process.env.BREVO_API_KEY) ||
    clean(process.env.RESEND_API_KEY) ||
    (clean(process.env.SMTP_USER) && clean(process.env.SMTP_PASSWORD))
  ) {
    return 'smtp';
  }
  return process.env.VERCEL ? 'off' : 'console';
}

async function postJson(url: string, headers: Record<string, string>, payload: unknown, provider: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : 'NetworkError';
    throw new MailError(`Could not reach ${provider} (${name})`);
  }
  if (!res.ok) {
    throw new MailError(`Email API rejected (${provider} HTTP ${res.status})`);
  }
}

async function sendMail(toEmail: string, subject: string, textBody: string, htmlBody?: string): Promise<void> {
  const mode = mailerMode();
  if (mode === 'off') {
    throw new MailError('Email sending is not set up on this server');
  }
  if (mode === 'console') {
    console.log(`[mailer] To <${toEmail}> | ${subject}\n${textBody}`);
    return;
  }

  const appName = clean(process.env.APP_NAME) || 'Maze® — Home manager';
  const brevoKey = clean(process.env.BREVO_API_KEY);
  const resendKey = clean(process.env.RESEND_API_KEY);
  const user = clean(process.env.SMTP_USER);
  const sender = clean(process.env.SMTP_FROM) || user;

  if (brevoKey) {
    if (!sender) {
      throw new MailError('Set SMTP_FROM to your verified Brevo sender email');
    }
    await postJson(
      'https://api.brevo.com/v3/smtp/email',
      { 'api-key': brevoKey },
      {
        sender: { name: appName, email: sender },
        to: [{ email: toEmail }],
        subject,
        textContent: textBody,
        ...(htmlBody ? { htmlContent: htmlBody } : {}),
      },
      'Brevo'
    );
    return;
  }

  if (resendKey) {
    const fromEmail = sender || 'onboarding@resend.dev';
    await postJson(
      'https://api.resend.com/emails',
      { Authorization: `Bearer ${resendKey}` },
      {
        from: `${appName} <${fromEmail}>`,
        to: [toEmail],
        subject,
        text: textBody,
        ...(htmlBody ? { html: htmlBody } : {}),
      },
      'Resend'
    );
    return;
  }

  const host = clean(process.env.SMTP_HOST) || 'smtp.gmail.com';
  const port = Number.parseInt(clean(process.env.SMTP_PORT) || '587', 10) || 587;
  let pass = clean(process.env.SMTP_PASSWORD);
  if (host.toLowerCase().includes('gmail.com') && pass.replace(/\s+/g, '').length === 16) {
    pass = pass.replace(/\s+/g, '');
  }

  const ports = port === 587 ? [587, 465] : port === 465 ? [465, 587] : [port];
  let lastErr: unknown;

  for (const p of ports) {
    const transporter = nodemailer.createTransport({
      host,
      port: p,
      secure: p === 465,
      auth: { user, pass },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 12000,
    });

    try {
      await transporter.sendMail({
        from: `"${appName}" <${sender}>`,
        to: toEmail,
        subject,
        text: textBody,
        ...(htmlBody ? { html: htmlBody } : {}),
      });
      return;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      if (/535|Invalid login|Username and Password not accepted/i.test(msg)) {
        throw new MailError('Email login failed — check SMTP_USER and App Password');
      }
    }
  }

  const code = lastErr instanceof Error ? lastErr.name : 'SMTPError';
  throw new MailError(`Could not send email (${code})`);
}

export async function sendVerificationCode(
  toEmail: string,
  code: string,
  username: string,
  minutes = 15
): Promise<void> {
  const app = clean(process.env.APP_NAME) || 'Maze® — Home manager';
  await sendMail(
    toEmail,
    `Your ${app} verification code`,
    `Hello ${username},\n\nYour ${app} verification code is: ${code}\n\nIt expires in ${minutes} minutes. If you did not ask for it, ignore this email.\n`,
    buildVerificationEmailHtml(app, username, code, minutes)
  );
}

export async function sendPasswordResetCode(
  toEmail: string,
  code: string,
  username: string,
  minutes = 15
): Promise<void> {
  const app = clean(process.env.APP_NAME) || 'Maze® — Home manager';
  await sendMail(
    toEmail,
    `Your ${app} password reset code`,
    `Hello ${username},\n\nWe received a request to reset your ${app} password.\n\nYour 6-digit password reset code is: ${code}\n\nIt expires in ${minutes} minutes. If you did not ask for this reset, you can safely ignore this email.\n`,
    buildResetEmailHtml(app, username, code, minutes)
  );
}
