import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { accountLabel, type TeamApproval, type UserProfile } from '../types';
import { decisionPatch } from '../utils/team';
import { notifyApproval } from './approvalEmail';
import { writeAudit } from './audit';

export const TEAM_APPROVALS_COLLECTION = 'teamApprovals';
// Same value as profiles.USERS_COLLECTION — not imported, to keep this module free of a cycle.
const USERS = 'users';

function requireDb() {
  if (!db) throw new Error('Firebase is not configured — see README.md.');
  return db;
}

export interface TeamDecider {
  uid: string;
  name: string;
  email: string;
  role: 'admin' | 'pi';
}

function record(
  id: string,
  member: UserProfile,
  decision: TeamApproval['decision'],
  pi: { uid: string; name: string; facility?: string },
  by: TeamDecider,
): Record<string, unknown> {
  return {
    id,
    memberUid: member.uid,
    memberName: member.name,
    memberEmail: member.email,
    memberRole: member.role === 'doctor' ? 'trialDoctor' : 'coordinator',
    decision,
    piUid: pi.uid,
    piName: pi.name,
    hospital: (member.facility || pi.facility || '').trim(),
    decidedByUid: by.uid,
    decidedByName: by.name,
    decidedByEmail: by.email,
    decidedByRole: by.role,
    decidedAt: serverTimestamp(),
  };
}

const DECISION_LABEL: Record<TeamApproval['decision'], string> = {
  approved: 'approved',
  rejected: 'rejected',
  revoked: 'access revoked',
};

/**
 * A PI approves, rejects or revokes a trial coordinator (or a Trial Team Doctor) who named them.
 * Only this PI's own link changes — a coordinator working for several PIs keeps the others. The
 * profile change and the log entry are one atomic batch (firestore.rules checks the log entry
 * against the profile's post-write state), so nobody is ever approved or revoked without a record.
 */
export async function decideTeamMember(
  member: UserProfile,
  decision: TeamApproval['decision'],
  pi: UserProfile,
): Promise<void> {
  const firestore = requireDb();
  const logRef = doc(collection(firestore, TEAM_APPROVALS_COLLECTION));
  const batch = writeBatch(firestore);
  const patch: Record<string, unknown> = { ...decisionPatch(member, pi.uid, decision) };
  // A Trial Team Doctor verified through a PI is recorded as authorized by that PI.
  if (member.role === 'doctor' && decision === 'approved' && member.status !== 'approved') {
    Object.assign(patch, {
      authorizedByUid: pi.uid,
      authorizedByName: pi.name,
      authorizedByRole: 'pi',
      authorizedAt: serverTimestamp(),
    });
  }
  if (member.role === 'doctor') delete patch.doctorUid; // a Trial Team Doctor's team is `piUids`
  batch.update(doc(firestore, USERS, member.uid), patch);
  batch.set(logRef, record(logRef.id, member, decision, pi, { uid: pi.uid, name: pi.name, email: pi.email, role: 'pi' }));
  await batch.commit();
  if (decision === 'approved') notifyApproval('team', logRef.id);
  await writeAudit(
    { uid: pi.uid, email: pi.email, name: pi.name },
    'team_member_decided',
    `${member.name} <${member.email}>`,
    `${accountLabel(member)} ${DECISION_LABEL[decision]} by Principal Investigator ${pi.name}`,
  ).catch((e) => console.warn('[TrialWiz] audit write failed (team decision):', e));
}

/** Log entry for a coordinator an admin created already-approved under a PI. `notify` emails them
 * (once per account: callers with several supervising PIs pass it for the first only). */
export async function recordAdminCreatedTeamMember(member: UserProfile, pi: UserProfile, admin: TeamDecider, notify = true): Promise<void> {
  const firestore = requireDb();
  const ref = doc(collection(firestore, TEAM_APPROVALS_COLLECTION));
  await setDoc(ref, record(ref.id, member, 'approved', pi, admin));
  if (notify) notifyApproval('team', ref.id);
}

function subscribe(q: ReturnType<typeof query>, onChange: (rows: TeamApproval[]) => void): () => void {
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as TeamApproval)),
    (err) => {
      console.warn('[TrialWiz] team approval log subscription failed:', err);
      onChange([]);
    },
  );
}

/** Admin-only: every team approval decision, newest first. */
export function subscribeAllTeamApprovals(onChange: (rows: TeamApproval[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  return subscribe(query(collection(db, TEAM_APPROVALS_COLLECTION), orderBy('decidedAt', 'desc')), onChange);
}

/** A PI's own team decisions (sorted client-side, so no composite index is needed). */
export function subscribePiTeamApprovals(piUid: string, onChange: (rows: TeamApproval[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  return subscribe(query(collection(db, TEAM_APPROVALS_COLLECTION), where('piUid', '==', piUid)), onChange);
}
