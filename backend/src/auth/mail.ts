import nodemailer from 'nodemailer';
import { config } from '../config.js';

export type AccountMail = (email: string, type: 'signup' | 'reset', token: string) => Promise<void>;

export function configuredMailer(): AccountMail | undefined {
  if (!config.SMTP_URL || !config.MAIL_FROM) return undefined;
  const transport = nodemailer.createTransport(config.SMTP_URL);
  const from = config.MAIL_FROM;
  return async (email, type, token) => {
    const link = new URL('/sign-in', config.APP_ORIGIN);
    link.hash = new URLSearchParams({ [type]: token }).toString();
    const subject = type === 'signup' ? 'Create your Classroom account' : 'Reset your Classroom password';
    await transport.sendMail({
      from,
      to: email,
      subject,
      text: subject + '\n\n' + link.href + '\n\nIf you did not request this, you can ignore this email.',
    });
  };
}
