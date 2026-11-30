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

async function sendMail(toEmail: string, subject: string, textBody: string): Promise<void> {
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
  const app = clean(process.env.APP_NAME) || 'Home manager';
  await sendMail(
    toEmail,
    `${code} is your ${app} verification code`,
    `Hello ${username},\n\nYour ${app} verification code is: ${code}\n\nIt expires in ${minutes} minutes. If you did not ask for it, ignore this email.\n`
  );
}

export async function sendPasswordResetCode(
  toEmail: string,
  code: string,
  username: string,
  minutes = 15
): Promise<void> {
  const app = clean(process.env.APP_NAME) || 'Home manager';
  await sendMail(
    toEmail,
    `${code} is your ${app} password reset code`,
    `Hello ${username},\n\nWe received a request to reset your ${app} password.\n\nYour 6-digit password reset code is: ${code}\n\nIt expires in ${minutes} minutes. If you did not ask for this reset, you can safely ignore this email.\n`
  );
}
