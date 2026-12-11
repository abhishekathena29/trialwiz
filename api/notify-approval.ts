/**
 * Vercel serverless function: emails a provider when their account is approved — a PI or Trial
 * Team Doctor verified by TrialWiz admin or a verified PI at their hospital, or a coordinator /
 * Trial Team Doctor approved by one of their Principal Investigators. A coordinator under several
 * PIs gets one email per PI who approves them. Files in `email-attachments/` are attached.
 *
 *   POST /api/notify-approval   { "kind": "pi" | "team", "recordId": "<approval record id>" }
 *   Authorization: Bearer <the approver's Firebase ID token>
 *
 * The browser only names the approval record it just wrote (`piAuthorizations/{id}` or
 * `teamApprovals/{id}`); everything else — who is emailed, at which address, who approved them —
 * is read here from Firestore. The caller must be the approver on that record, the record must be
 * a recent approval and the account must now be approved, and each record is emailed at most once
 * (`approvalEmails/{kind}_{recordId}`), so the endpoint can't be used to send arbitrary email.
 *
 * Sent over SMTP, so any mailbox works — including a personal Gmail with an App Password.
 * Vercel env vars: FIREBASE_SERVICE_ACCOUNT (as for /api/delete-login), SMTP_USER, SMTP_PASS, and
 * optionally SMTP_HOST / SMTP_PORT (default Gmail: smtp.gmail.com:465), EMAIL_FROM (default
 * "TrialWiz <SMTP_USER>"), EMAIL_REPLY_TO and APP_URL (site address used in the email).
 * Without SMTP_USER / SMTP_PASS it answers 501 and approvals work as before, just without the email.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Timestamp } from 'firebase-admin/firestore';
import nodemailer from 'nodemailer';

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status: (code: number) => Res;
  json: (body: unknown) => void;
}

/** An approval older than this can't trigger an email (stops replays of old records). */
const MAX_AGE_MS = 15 * 60 * 1000;
const ATTACHMENTS_DIR = join(process.cwd(), 'email-attachments');
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  return initializeApp({ credential: cert(JSON.parse(raw)) });
}

type MemberKind = 'pi' | 'trialDoctor' | 'coordinator';

const ROLE_LABEL: Record<MemberKind, string> = {
  pi: 'Principal Investigator',
  trialDoctor: 'Trial Team Doctor',
  coordinator: 'Trial Coordinator',
};

const WHAT_NEXT: Record<MemberKind, string[]> = {
  pi: [
    'Claim the trials running at your hospital and publish the contact details patients should use.',
    'Add new trials or extra locations, and close trials that have stopped recruiting.',
    'Approve the trial coordinators who work with you, and verify other PIs at your hospital.',
  ],
  trialDoctor: [
    'Claim the trials running at your hospital and publish the contact details patients should use.',
    'Add new trials or extra locations, and close trials that have stopped recruiting.',
  ],
  coordinator: [
    "See and manage your Principal Investigator's trials in the provider portal.",
    'Claim trials, keep contact details up to date, and add new trials or locations for your team.',
  ],
};

/** `email-attachments/all/*` plus `email-attachments/<pi|trialDoctor|coordinator>/*`. */
function attachmentsFor(kind: MemberKind): Array<{ filename: string; content: Buffer }> {
  const out: Array<{ filename: string; content: Buffer }> = [];
  for (const sub of ['all', kind]) {
    const dir = join(ATTACHMENTS_DIR, sub);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (name.startsWith('.') || name.toLowerCase() === 'readme.md' || !statSync(path).isFile()) continue;
      if (statSync(path).size > MAX_ATTACHMENT_BYTES) continue;
      out.push({ filename: name, content: readFileSync(path) });
    }
  }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function buildEmail(p: { name: string; kind: MemberKind; approver: string; hospital: string; loginUrl: string; attachments: string[] }) {
  const role = ROLE_LABEL[p.kind];
  const subject = `Your TrialWiz ${role} account is approved`;
  const steps = WHAT_NEXT[p.kind];
  const text = [
    `Dear ${p.name},`,
    '',
    `Your TrialWiz account as a ${role}${p.hospital ? ` at ${p.hospital}` : ''} has been approved by ${p.approver}.`,
    '',
    'You can now:',
    ...steps.map((s) => `  - ${s}`),
    '',
    `Log in: ${p.loginUrl}`,
    "Don't know your password? Use “Forgot password” on the log-in page.",
    ...(p.attachments.length ? ['', `Attached: ${p.attachments.join(', ')}`] : []),
    '',
    '— TrialWiz',
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f4fa;font-family:Arial,Helvetica,sans-serif;color:#2a2140">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid #e6e1f0">
<tr><td style="padding:28px 28px 8px">
<div style="font-size:20px;font-weight:800;margin-bottom:14px">TrialWiz</div>
<p style="margin:0 0 12px;font-size:15px">Dear ${esc(p.name)},</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">Your TrialWiz account as a <b>${esc(role)}</b>${p.hospital ? ` at <b>${esc(p.hospital)}</b>` : ''} has been approved by <b>${esc(p.approver)}</b>.</p>
<p style="margin:0 0 6px;font-size:15px">You can now:</p>
<ul style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.55">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
<p style="margin:0 0 18px"><a href="${esc(p.loginUrl)}" style="display:inline-block;background:#7a2fd0;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 20px;border-radius:999px">Log in to TrialWiz</a></p>
<p style="margin:0 0 12px;font-size:13px;color:#6b6380">Don't know your password? Use “Forgot password” on the log-in page.</p>
${p.attachments.length ? `<p style="margin:0 0 12px;font-size:13px;color:#6b6380">Attached: ${p.attachments.map(esc).join(', ')}</p>` : ''}
</td></tr>
<tr><td style="padding:14px 28px 24px;font-size:12px;color:#8a83a0;border-top:1px solid #eee9f5">You're receiving this because an account was created for you on TrialWiz. If this wasn't you, reply to this email.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

function millis(t: unknown): number {
  return t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : 0;
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const a = app();
  if (!a) return res.status(501).json({ error: 'FIREBASE_SERVICE_ACCOUNT is not configured on the server' });
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpUser || !smtpPass) return res.status(501).json({ error: 'SMTP_USER / SMTP_PASS are not configured on the server' });

  const header = String(req.headers.authorization ?? '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}) as { kind?: unknown; recordId?: unknown };
  const kind = body.kind === 'pi' || body.kind === 'team' ? body.kind : null;
  const recordId = typeof body.recordId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(body.recordId) ? body.recordId : '';
  if (!token || !kind || !recordId) return res.status(400).json({ error: 'kind, recordId and an ID token are required' });

  const db = getFirestore(a);
  let caller: string;
  try {
    caller = (await getAuth(a).verifyIdToken(token)).uid;
  } catch {
    return res.status(401).json({ error: 'Invalid sign-in token' });
  }

  // ---- the approval record the caller just wrote ----
  const rec = (await db.doc(`${kind === 'pi' ? 'piAuthorizations' : 'teamApprovals'}/${recordId}`).get()).data();
  if (!rec) return res.status(404).json({ error: 'No such approval' });
  const approverUid = kind === 'pi' ? rec.authorizedByUid : rec.decidedByUid;
  if (approverUid !== caller) return res.status(403).json({ error: 'Only the approver can send this email' });
  if (kind === 'team' && rec.decision !== 'approved') return res.status(400).json({ error: 'Not an approval' });
  const at = millis(kind === 'pi' ? rec.authorizedAt : rec.decidedAt);
  if (!at || Date.now() - at > MAX_AGE_MS) return res.status(400).json({ error: 'This approval is too old to email' });

  const memberUid = String(kind === 'pi' ? rec.piUid : rec.memberUid);
  const member = (await db.doc(`users/${memberUid}`).get()).data();
  if (!member?.email || member.status !== 'approved') return res.status(409).json({ error: 'Account is not approved' });

  const memberKind: MemberKind =
    member.role === 'coordinator' ? 'coordinator' : member.piTitle === 'trialDoctor' ? 'trialDoctor' : 'pi';
  const approverRole = kind === 'pi' ? rec.authorizedByRole : rec.decidedByRole;
  const approverName = String((kind === 'pi' ? rec.authorizedByName : rec.decidedByName) || '');
  const approver = approverRole === 'admin' ? 'TrialWiz admin' : `${approverName}${kind === 'team' ? ' (Principal Investigator)' : ', a verified Principal Investigator at your hospital'}`;

  // ---- once per approval record ----
  const logRef = db.doc(`approvalEmails/${kind}_${recordId}`);
  try {
    await logRef.create({ kind, recordId, memberUid, to: member.email, requestedBy: caller, requestedAt: FieldValue.serverTimestamp(), status: 'sending' });
  } catch {
    return res.status(200).json({ ok: true, alreadySent: true });
  }

  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
  const appUrl = (process.env.APP_URL || (host ? `https://${host}` : '')).replace(/\/$/, '');
  const attachments = attachmentsFor(memberKind);
  const mail = buildEmail({
    name: String(member.name || member.email),
    kind: memberKind,
    approver,
    hospital: String(member.facility || ''),
    loginUrl: `${appUrl}/login`,
    attachments: attachments.map((f) => f.filename),
  });

  const port = Number(process.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user: smtpUser, pass: smtpPass },
  });
  try {
    const info = await transport.sendMail({
      from: process.env.EMAIL_FROM || `TrialWiz <${smtpUser}>`,
      to: member.email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(process.env.EMAIL_REPLY_TO && { replyTo: process.env.EMAIL_REPLY_TO }),
      ...(attachments.length && { attachments }),
    });
    await logRef.update({ status: 'sent', providerId: info.messageId ?? '', sentAt: FieldValue.serverTimestamp(), attachments: attachments.map((f) => f.filename) });
  } catch (e) {
    // Let a retry (e.g. after fixing the password) go through.
    await logRef.delete().catch(() => {});
    return res.status(502).json({ error: e instanceof Error ? e.message : 'Could not send the email' });
  }
  return res.status(200).json({ ok: true });
}
