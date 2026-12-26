import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

/** Development only: prints the message, including its links. Rejected in production by env.ts. */
class ConsoleMailer implements Mailer {
  constructor(private readonly logger: Logger) {}
  async send({ to, subject, text }: EmailMessage) {
    this.logger.info(`[development email, not sent]\nTo: ${to}\nSubject: ${subject}\n\n${text}`);
  }
}

/** Works with any provider that offers SMTP (Resend, Postmark, SES, Mailgun, ...). */
class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport({
      url,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  async send(message: EmailMessage) {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

export function createMailer(env: Env, logger: Logger): Mailer {
  return env.EMAIL_PROVIDER === 'smtp' && env.SMTP_URL
    ? new SmtpMailer(env.SMTP_URL, env.EMAIL_FROM)
    : new ConsoleMailer(logger);
}
