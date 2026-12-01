import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { ClaimPrivateContact, TrialClaim } from '../types';
import { trialDocId } from '../utils/registryDocs';
import { sameSite } from '../utils/siteNormalize';

export const CLAIMS_COLLECTION = 'trialClaims';
/** Owner-only store for claim contact details the PI chose to keep personal (not public). */
export const CLAIM_PRIVATE_COLLECTION = 'claimPrivateContacts';

function requireDb() {
  if (!db) throw new Error('Firebase is not configured — see README.md.');
  return db;
}

/** One claim per NCT ID + site. Pass `city` for new claims so same-named facilities in
 * different cities don't collide; older claims were keyed by facility alone. */
export function makeClaimId(nctId: string, facility: string, city?: string): string {
  const cleanFac = (city ? `${facility} ${city}` : facility)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 60);
  return `${trialDocId(nctId)}__${cleanFac}`;
}

const norm = (v?: string) => (v ?? '').trim().toLowerCase();

/** Does this claim belong to this NCT ID at this site? Older claims have no city, so match on facility alone then. */
export function claimMatchesSite(
  claim: TrialClaim,
  nctId: string,
  site: { facility: string; city?: string },
): boolean {
  if (claim.nctId !== nctId) return false;
  if (norm(claim.facility) === norm(site.facility)) return !claim.city || !site.city || norm(claim.city) === norm(site.city);
  // Claimed under the registry's old spelling of the site (before clean-up)?
  return sameSite(claim, site);
}

function stripUndefined<T extends object>(obj: T): T {
  const out = {} as T;
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export async function claimTrial(
  claimData: Omit<TrialClaim, 'claimedAt' | 'updatedAt'>,
): Promise<void> {
  const firestore = requireDb();
  const id = claimData.id || makeClaimId(claimData.nctId, claimData.facility, claimData.city);
  await setDoc(
    doc(firestore, CLAIMS_COLLECTION, id),
    stripUndefined({
      ...claimData,
      id,
      claimedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
}

/** Contact fields a teammate may change on someone else's claim. */
export type TeammateClaimEdit = Partial<
  Pick<TrialClaim, 'contactName' | 'contactPhone' | 'contactEmail' | 'department' | 'notes'>
>;

/**
 * A member of the claimant's team (their PI, a fellow coordinator / trial team doctor) updates the
 * claim's public contact details. The claim stays the claimant's; the editor is noted. Personal
 * (non-public) contacts belong to the claimant alone and aren't touched.
 */
export async function updateClaimAsTeammate(claimId: string, edit: TeammateClaimEdit, editorName: string): Promise<void> {
  const firestore = requireDb();
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp(), updatedByName: editorName };
  for (const [k, v] of Object.entries(edit)) patch[k] = typeof v === 'string' ? v.trim() : '';
  await updateDoc(doc(firestore, CLAIMS_COLLECTION, claimId), patch);
}

/**
 * Someone on the claiming PI's team takes over a teammate's claim — e.g. the coordinator who
 * claimed it has left and their replacement now runs the trial. The claim stays with the same
 * PI's team (firestore.rules forbid moving it to another team); its contact becomes the new owner.
 */
export async function takeOverClaim(
  claim: TrialClaim,
  me: Pick<TrialClaim, 'claimedByUid' | 'claimedByName' | 'claimedByEmail' | 'claimedByRole' | 'claimedByTitle'>,
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, CLAIMS_COLLECTION, claim.id), {
    ...me,
    // A claimant's personal (non-public) contact can't be carried over — it was theirs alone.
    ...(claim.phoneVisibility === 'personal' ? { phoneVisibility: 'public' } : {}),
    ...(claim.emailVisibility === 'personal' ? { emailVisibility: 'public', contactEmail: me.claimedByEmail } : {}),
    updatedAt: serverTimestamp(),
    updatedByName: me.claimedByName,
  });
}

export async function unclaimTrial(claimId: string): Promise<void> {
  const firestore = requireDb();
  // Personal contact first: its rule checks the caller owns it, not the claim.
  await deleteDoc(doc(firestore, CLAIM_PRIVATE_COLLECTION, claimId)).catch(() => {});
  await deleteDoc(doc(firestore, CLAIMS_COLLECTION, claimId));
}

/** Stores (or clears) the personal — non-public — phone/email for a claim. Pass empty strings
 * for fields that are public; when both are empty the private doc is removed. */
export async function savePrivateContact(
  claimId: string,
  ownerUid: string,
  contactPhone: string,
  contactEmail: string,
): Promise<void> {
  const firestore = requireDb();
  const ref = doc(firestore, CLAIM_PRIVATE_COLLECTION, claimId);
  if (!contactPhone && !contactEmail) {
    await deleteDoc(ref).catch(() => {});
    return;
  }
  await setDoc(ref, {
    claimId,
    ownerUid,
    contactPhone,
    contactEmail,
    updatedAt: serverTimestamp(),
  });
}

/** The signed-in user's own personal claim contacts — nobody else (except admins) can read them. */
export function subscribeMyPrivateContacts(
  uid: string,
  onChange: (contacts: ClaimPrivateContact[]) => void,
): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, CLAIM_PRIVATE_COLLECTION), where('ownerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as ClaimPrivateContact)),
    (err) => {
      console.warn('[TrialWiz] private contacts subscription failed:', err);
      onChange([]);
    },
  );
}

/** Subscribe to all verified trial claims for public search and admin oversight. */
export function subscribeAllClaims(onChange: (claims: TrialClaim[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, CLAIMS_COLLECTION));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as TrialClaim)),
    (err) => {
      console.warn('[TrialWiz] claims subscription failed:', err);
      onChange([]);
    },
  );
}

/** Subscribe to claims made by a specific investigator or coordinator. */
export function subscribeUserClaims(uid: string, onChange: (claims: TrialClaim[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, CLAIMS_COLLECTION), where('claimedByUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as TrialClaim)),
    (err) => {
      console.warn('[TrialWiz] user claims subscription failed:', err);
      onChange([]);
    },
  );
}
