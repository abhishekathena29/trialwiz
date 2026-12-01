/**
 * One-off backfill for multi-PI teams (Dec 2026). Safe to re-run.
 *
 *  1. Coordinators: copies the single `requestedDoctorEmail` / `doctorUid` into the list fields
 *     `requestedDoctorEmails` / `piUids` that a coordinator working for several PIs uses.
 *  2. Claims, added locations and submitted trials with no `teamPiUid`: stamps the PI whose team
 *     made them (the claimant themselves if a PI, else the coordinator's PI). Without it, a claim
 *     made by a coordinator who later left — or was revoked — can't be closed by their replacement.
 *
 *   GOOGLE_APPLICATION_CREDENTIALS=key.json npx tsx scripts/migrate-teams.ts            # preview
 *   GOOGLE_APPLICATION_CREDENTIALS=key.json npx tsx scripts/migrate-teams.ts --apply
 */
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const apply = process.argv.includes('--apply');
initializeApp({ credential: applicationDefault(), projectId: process.env.GCLOUD_PROJECT ?? 'thetrialwiz' });
const db = getFirestore();
const writer = db.bulkWriter();

interface Profile {
  uid: string;
  role?: string;
  status?: string;
  requestedDoctorEmail?: string;
  requestedDoctorName?: string;
  requestedDoctorEmails?: string[];
  requestedDoctorNames?: Record<string, string>;
  doctorUid?: string | null;
  piUids?: string[];
}

const users = new Map<string, Profile>();
for (const d of (await db.collection('users').get()).docs) users.set(d.id, { ...(d.data() as Profile), uid: d.id });

// 1. coordinators
let members = 0;
for (const u of users.values()) {
  if (u.role !== 'coordinator') continue;
  const patch: Record<string, unknown> = {};
  const email = (u.requestedDoctorEmail ?? '').trim().toLowerCase();
  if (email && !(u.requestedDoctorEmails ?? []).includes(email)) {
    patch.requestedDoctorEmails = [email, ...(u.requestedDoctorEmails ?? [])];
    patch.requestedDoctorNames = { [email]: u.requestedDoctorName ?? '', ...(u.requestedDoctorNames ?? {}) };
  }
  if (u.status === 'approved' && u.doctorUid && !(u.piUids ?? []).includes(u.doctorUid)) {
    patch.piUids = [u.doctorUid, ...(u.piUids ?? [])];
  }
  if (Object.keys(patch).length) {
    members++;
    console.log(`  member ${u.uid}: ${Object.keys(patch).join(', ')}`);
    if (apply) void writer.update(db.doc(`users/${u.uid}`), patch);
  }
}

/** The team a person's work belongs to. */
function teamOf(uid: string | undefined): string | undefined {
  const p = uid ? users.get(uid) : undefined;
  if (!p) return undefined;
  if (p.role === 'doctor') return p.uid;
  return p.doctorUid ?? p.piUids?.[0] ?? undefined;
}

// 2. team items
const counts: Record<string, number> = {};
for (const [col, byField] of [
  ['trialClaims', 'claimedByUid'],
  ['addedSites', 'addedByUid'],
  ['submittedTrials', 'submittedBy'],
] as const) {
  counts[col] = 0;
  for (const d of (await db.collection(col).get()).docs) {
    const data = d.data();
    if (data.teamPiUid) continue;
    const team = (col === 'submittedTrials' && data.doctorUid) || teamOf(data[byField]);
    if (!team) {
      console.log(`  ${col}/${d.id}: no team found for ${data[byField]} — left as is`);
      continue;
    }
    counts[col]++;
    if (apply) void writer.update(d.ref, { teamPiUid: team });
  }
}

await writer.close();
console.log(`\n${apply ? 'Updated' : 'Would update'}: ${members} coordinator profile(s),`, counts);
if (!apply) console.log('Preview only — re-run with --apply to write.');
