import { ROLE_LABELS, type BusinessRole } from '@kasuwa/shared-types';
import type { EmailMessage } from './mailer.js';

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

interface Content {
  to: string;
  subject: string;
  paragraphs: string[];
  action: { label: string; url: string };
  footer: string;
}

function render({ to, subject, paragraphs, action, footer }: Content): EmailMessage {
  const p = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
  return {
    to,
    subject,
    text: [...paragraphs, `${action.label}: ${action.url}`, footer, 'KASUWA AI'].join('\n\n'),
    html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1c1917;max-width:520px;margin:0 auto;padding:24px">
${paragraphs.map(p).join('\n')}
<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#0f6b4f;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${escapeHtml(action.label)}</a></p>
<p style="color:#57534e;font-size:14px">${escapeHtml(footer)}</p>
<p style="color:#57534e;font-size:14px">KASUWA AI</p></div>`,
  };
}

// Tokens are placed in the URL fragment, which browsers never send to servers or in Referer.
const link = (origin: string, path: string, token: string) => `${origin}${path}#token=${token}`;

export const verificationEmail = (origin: string, to: string, name: string, token: string) =>
  render({
    to,
    subject: 'Confirm your email address',
    paragraphs: [`Hello ${name},`, 'Confirm your email address to start using KASUWA AI.'],
    action: { label: 'Confirm email', url: link(origin, '/verify-email', token) },
    footer:
      'This link expires in 24 hours. If you did not create this account, ignore this email. Without your confirmation the account cannot be used.',
  });

export const accountExistsEmail = (origin: string, to: string, name: string) =>
  render({
    to,
    subject: 'You already have a KASUWA AI account',
    paragraphs: [
      `Hello ${name},`,
      'Someone tried to register with this email address, which already has an account. If it was you, sign in instead.',
    ],
    action: { label: 'Sign in', url: `${origin}/login` },
    footer: 'If this was not you, no action is needed.',
  });

export const passwordResetEmail = (origin: string, to: string, name: string, token: string) =>
  render({
    to,
    subject: 'Reset your password',
    paragraphs: [`Hello ${name},`, 'Use the link below to choose a new password.'],
    action: { label: 'Reset password', url: link(origin, '/reset-password', token) },
    footer:
      'This link expires in 1 hour. If you did not ask for it, ignore this email and your password stays the same.',
  });

export const securityEmail = (origin: string, to: string, name: string, text: string) =>
  render({
    to,
    subject: 'A change to your KASUWA AI account',
    paragraphs: [`Hello ${name},`, text],
    action: { label: 'Reset password', url: `${origin}/forgot-password` },
    footer: 'If this was you, no action is needed. If not, reset your password now.',
  });

export const businessDeletionEmail = (
  origin: string,
  to: string,
  name: string,
  business: { _id: { toString(): string }; name: string },
  actor: string,
  /** Null if the deletion was cancelled. */
  when: string | null,
) =>
  render({
    to,
    subject: when ? `${business.name} will be deleted` : `${business.name} stays`,
    paragraphs: [
      `Hello ${name},`,
      when
        ? `${actor} asked us to delete ${business.name} with all its customers, conversations and orders. This happens on ${when} and cannot be undone after that.`
        : `${actor} cancelled the deletion of ${business.name}. Nothing was deleted.`,
    ],
    action: {
      label: 'Open Settings',
      url: `${origin}/dashboard/${business._id.toString()}/settings`,
    },
    footer: when
      ? 'Any owner can stop this in Settings until then. You can also download the data there.'
      : 'You receive this email because you own this business.',
  });

export const accountDeletedEmail = (origin: string, to: string, name: string) =>
  render({
    to,
    subject: 'Your KASUWA AI account was deleted',
    paragraphs: [`Hello ${name},`, 'Your account was deleted, as you asked.'],
    action: { label: 'KASUWA AI', url: origin },
    footer: 'This is the last email that you receive from us.',
  });

export const invitationEmail = (
  origin: string,
  to: string,
  inviter: string,
  business: string,
  role: BusinessRole,
  token: string,
) =>
  render({
    to,
    subject: `${inviter} invited you to ${business}`,
    paragraphs: [
      `${inviter} invited you to join ${business} on KASUWA AI as ${ROLE_LABELS[role]}.`,
    ],
    action: { label: 'View invitation', url: link(origin, '/invite', token) },
    footer: 'This invitation expires in 7 days. If you were not expecting it, ignore this email.',
  });

export const billingEmail = (
  origin: string,
  to: string,
  name: string,
  business: { _id: { toString(): string }; name: string },
  subject: string,
  text: string,
) =>
  render({
    to,
    subject: `${subject}: ${business.name}`,
    paragraphs: [`Hello ${name},`, `This is about ${business.name}.`, text],
    action: {
      label: 'Open Billing',
      url: `${origin}/dashboard/${business._id.toString()}/billing`,
    },
    footer: 'You receive this email because you manage the plan of this business.',
  });
