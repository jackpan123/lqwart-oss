/**
 * Transactional emails rendered to plain HTML strings, without a templating
 * runtime. Every interpolated value is escaped and links must be http(s).
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const isHttpUrl = (url?: string): url is string => !!url && /^https?:\/\//i.test(url);

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

interface ActionEmailInput {
  appName: string;
  logoUrl?: string;
  subject: string;
  /** Inbox preview line. */
  preview: string;
  heading: string;
  body: string;
  actionLabel: string;
  url: string;
  /** e.g. "The link stays valid for 24 hours." */
  expiry?: string;
  /** Why the reader got this email and what to do if they did not expect it. */
  footnote: string;
}

const INK = '#16181d';
const SOFT = '#5b6170';
const ACCENT = '#5b5bf0';

/** Single call-to-action layout shared by all emails. */
export function renderActionEmail(input: ActionEmailInput): RenderedEmail {
  const e = escapeHtml;
  const href = isHttpUrl(input.url) ? e(input.url) : '#';
  const logo = isHttpUrl(input.logoUrl)
    ? `<img src="${e(input.logoUrl)}" width="28" height="28" alt="" style="vertical-align:middle;margin-right:10px;border-radius:8px">`
    : '';
  const expiry = input.expiry ? `<p style="margin:14px 0 0;color:${SOFT};font-size:12px">${e(input.expiry)}</p>` : '';

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(input.subject)}</title></head>
<body style="margin:0;background:#eef0f3;font-family:Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${e(input.preview)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="background:${INK};border-radius:14px 14px 0 0;padding:16px 24px;color:#ffffff;font-size:15px;font-weight:600">${logo}${e(input.appName)}</td></tr>
<tr><td style="background:#ffffff;border-radius:0 0 14px 14px;padding:28px 24px 24px">
<h1 style="margin:0 0 12px;color:${INK};font-size:22px;line-height:28px">${e(input.heading)}</h1>
<p style="margin:0 0 20px;color:${SOFT};font-size:14px;line-height:22px">${e(input.body)}</p>
<a href="${href}" style="display:inline-block;background:${ACCENT};color:#ffffff;border-radius:10px;padding:12px 22px;font-size:14px;font-weight:600;text-decoration:none">${e(input.actionLabel)}</a>
${expiry}
<p style="margin:24px 0 4px;color:${SOFT};font-size:12px">Button not working? Open this address in your browser:</p>
<a href="${href}" style="color:${ACCENT};font-size:12px;word-break:break-all">${href}</a>
<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e6e8ec;color:#8a909c;font-size:12px">${e(input.footnote)}</p>
</td></tr>
</table>
</td></tr></table>
</body>
</html>`;

  const text = [input.heading, input.body, `${input.actionLabel}: ${input.url}`, input.expiry, input.footnote]
    .filter(Boolean)
    .join('\n\n');

  return { subject: input.subject, html, text };
}

type Brand = { appName: string; logoUrl?: string; url: string };

export function verifyEmail({ appName, logoUrl, url }: Brand): RenderedEmail {
  return renderActionEmail({
    appName,
    logoUrl,
    url,
    subject: `Confirm your email address for ${appName}`,
    preview: `Confirm your email address for ${appName}`,
    heading: 'Confirm your email address',
    body: `One click and your ${appName} account is ready to use.`,
    actionLabel: 'Confirm email',
    expiry: 'The link stays valid for 24 hours.',
    footnote: `You are receiving this because someone signed up for ${appName} with this address. If it was not you, no action is needed.`,
  });
}

export function resetPasswordEmail({ appName, logoUrl, url }: Brand): RenderedEmail {
  return renderActionEmail({
    appName,
    logoUrl,
    url,
    subject: `Choose a new password for ${appName}`,
    preview: `Choose a new password for ${appName}`,
    heading: 'Choose a new password',
    body: `We received a request to reset the password of your ${appName} account.`,
    actionLabel: 'Set new password',
    expiry: 'For your security the link stays valid for 1 hour.',
    footnote: 'If you did not ask to reset your password, ignore this email. Your current password keeps working.',
  });
}

export function workspaceInvitationEmail({
  appName,
  logoUrl,
  url,
  inviter,
  workspace,
}: Brand & { inviter: string; workspace: string }): RenderedEmail {
  return renderActionEmail({
    appName,
    logoUrl,
    url,
    subject: `${inviter} invited you to ${workspace} on ${appName}`,
    preview: `${inviter} invited you to the ${workspace} workspace`,
    heading: `Join ${workspace}`,
    body: `${inviter} invited you to work together in the ${workspace} workspace on ${appName}.`,
    actionLabel: 'Accept invitation',
    expiry: 'The invitation is valid for 7 days.',
    footnote: 'If you were not expecting this invitation, you can ignore this email.',
  });
}
