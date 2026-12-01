import type { UserProfile } from '../types';

/**
 * Team membership helpers. A trial coordinator (or a Trial Team Doctor linked to PIs) can work
 * under several Principal Investigators: they name each one (`requestedDoctorEmails`), and each PI
 * approves or revokes them independently (`piUids`). Older accounts only have the single
 * `requestedDoctorEmail` / `doctorUid` pair — every helper here reads both shapes, and
 * firestore.rules (`teamPisOf`, `isDoctorApproval`) applies the same logic.
 */

const clean = (e?: string | null) => (e ?? '').trim().toLowerCase();

/** Every PI email this person asked to work under. */
export function requestedPiEmails(p: Pick<UserProfile, 'requestedDoctorEmail' | 'requestedDoctorEmails'>): string[] {
  const out = new Set<string>();
  for (const e of [p.requestedDoctorEmail, ...(p.requestedDoctorEmails ?? [])]) if (clean(e)) out.add(clean(e));
  return [...out];
}

/** PIs who currently approve this person (an older account's `doctorUid` counts). */
export function approvedPiUids(p: Pick<UserProfile, 'piUids' | 'doctorUid' | 'status'>): string[] {
  const out = new Set(p.piUids ?? []);
  if (p.doctorUid && p.status === 'approved') out.add(p.doctorUid);
  return [...out];
}

/** The PIs whose team this account is on — a PI's own uid plus any PIs they're linked to. Claims,
 * trials and locations carrying one of these as `teamPiUid` are this person's team's. */
export function teamPiUidsOf(p: UserProfile): string[] {
  const out = new Set(approvedPiUids(p));
  if (p.role === 'doctor') out.add(p.uid);
  return [...out];
}

export type MemberState = 'approved' | 'rejected' | 'pending';

/** Where `member` stands with one PI. */
export function memberStateFor(member: UserProfile, pi: Pick<UserProfile, 'uid' | 'email'>): MemberState | null {
  if (approvedPiUids(member).includes(pi.uid)) return 'approved';
  if ((member.rejectedPiUids ?? []).includes(pi.uid)) return 'rejected';
  // Older accounts: one PI, rejection recorded only in `status`.
  if (member.status === 'rejected' && !member.rejectedPiUids && clean(member.requestedDoctorEmail) === clean(pi.email)) return 'rejected';
  if (requestedPiEmails(member).includes(clean(pi.email))) return 'pending';
  return null;
}

/**
 * The profile fields after PI `piUid` approves, rejects or revokes `member`. Only that PI's own
 * entry changes; `doctorUid` (first PI, kept for older code paths) and `status` follow from the
 * resulting list — exactly what firestore.rules `isDoctorApproval` checks.
 */
export function decisionPatch(
  member: UserProfile,
  piUid: string,
  decision: 'approved' | 'rejected' | 'revoked',
): { piUids: string[]; rejectedPiUids: string[]; doctorUid: string | null; status: UserProfile['status'] } {
  const legacy = member.doctorUid ?? null;
  // Fold an older single PI link into the list so it isn't lost.
  const pis = new Set(member.piUids ?? []);
  if (legacy && member.status === 'approved') pis.add(legacy);
  const rejected = new Set(member.rejectedPiUids ?? []);
  if (decision === 'approved') {
    pis.add(piUid);
    rejected.delete(piUid);
  } else {
    pis.delete(piUid);
    rejected.add(piUid);
  }
  const piUids = [...pis];
  const doctorUid = piUids.length === 0 ? null : legacy && piUids.includes(legacy) ? legacy : piUids[0];
  let status: UserProfile['status'];
  if (piUids.length > 0) status = 'approved';
  else if (member.role === 'doctor' && member.status === 'approved' && member.authorizedByRole !== 'pi') status = 'approved';
  else {
    // Rejected only once every PI they asked has said no; otherwise still waiting on someone.
    const waiting = requestedPiEmails(member).length > rejected.size;
    status = waiting ? 'pending' : 'rejected';
  }
  return { piUids, rejectedPiUids: [...rejected], doctorUid, status };
}

/** "Dr A, Dr B" — the PIs a member asked for, by name where known. */
export function requestedPiNames(p: UserProfile): string {
  const names = p.requestedDoctorNames ?? {};
  return requestedPiEmails(p)
    .map((e) => names[e] || (clean(p.requestedDoctorEmail) === e && p.requestedDoctorName) || e)
    .join(', ');
}

/**
 * Profile patch that moves `member` off PI `from` — onto PI `to` when given (keeping an approval
 * from `from` as an approval from `to` if `keepApproval`), otherwise just dropping `from`. Other
 * PIs they work under are untouched. Used when an admin deletes or merges a PI's account.
 */
export function replacePiPatch(
  member: UserProfile,
  from: Pick<UserProfile, 'uid' | 'email'>,
  to?: Pick<UserProfile, 'uid' | 'email' | 'name'>,
  keepApproval = true,
): Record<string, unknown> {
  const fromEmail = clean(from.email);
  const wasApproved = approvedPiUids(member).includes(from.uid);
  const pis = approvedPiUids(member).filter((u) => u !== from.uid);
  if (to && wasApproved && keepApproval && !pis.includes(to.uid)) pis.push(to.uid);
  const emails = requestedPiEmails(member).filter((e) => e !== fromEmail);
  const names = { ...(member.requestedDoctorNames ?? {}) };
  delete names[fromEmail];
  if (to && !emails.includes(clean(to.email))) {
    emails.push(clean(to.email));
    names[clean(to.email)] = to.name;
  }
  const rejected = (member.rejectedPiUids ?? []).filter((u) => u !== from.uid);
  const firstEmail = emails[0] ?? '';
  const status: UserProfile['status'] =
    pis.length > 0 ? 'approved' : member.role === 'doctor' ? member.status : member.status === 'rejected' && emails.length === 0 ? 'rejected' : 'pending';
  return {
    requestedDoctorEmails: emails,
    requestedDoctorNames: names,
    requestedDoctorEmail: firstEmail,
    requestedDoctorName: names[firstEmail] ?? (firstEmail === clean(member.requestedDoctorEmail) ? member.requestedDoctorName ?? '' : ''),
    piUids: pis,
    rejectedPiUids: rejected,
    ...(member.role === 'coordinator' ? { doctorUid: pis[0] ?? null } : {}),
    status,
  };
}
