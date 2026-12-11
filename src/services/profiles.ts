import { deleteApp, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, firebaseConfig } from '../firebase';
import { accountLabel, type PiTitle, type PublicUserType, type UserContact, type UserProfile } from '../types';
import type { PrivacyConsent } from '../content/privacyConsent';
import { writeAudit, type AuditActor } from './audit';
import { recordAdminCreatedPi } from './piAuthorization';
import { recordAdminCreatedTeamMember } from './teamApprovals';
import { approvedPiUids } from '../utils/team';

export const USERS_COLLECTION = 'users';
/** Phone numbers live outside `users/` because PI profiles are publicly readable (coordinators
 * look them up before signing in). `userContacts/{uid}` is readable by the owner and admins only. */
export const USER_CONTACTS_COLLECTION = 'userContacts';

function requireDb() {
  if (!db) throw new Error('Firebase is not configured — see README.md.');
  return db;
}

/** The privacy policy the person agreed to at sign-up, stored on their profile. */
function consentField(consent?: PrivacyConsent) {
  return consent ? { privacyConsent: { ...consent, acceptedAt: serverTimestamp() } } : {};
}

/**
 * Records a sign-in in `users/{uid}`: stamps `lastLoginAt` on an existing profile, or — when
 * `createAs` is given and there's no profile yet — creates a basic one. Portal sign-up writes its
 * own richer doctor/coordinator doc, so portal sign-in passes no `createAs`. Never throws: a
 * failed write is logged and must not block the sign-in itself.
 */
export async function recordSignIn(
  user: User,
  createAs?: 'user' | 'admin',
  userType?: PublicUserType,
  name?: string,
  specialization?: string,
): Promise<void> {
  try {
    const firestore = requireDb();
    const ref = doc(firestore, USERS_COLLECTION, user.uid);
    if ((await getDoc(ref)).exists()) {
      await updateDoc(ref, { lastLoginAt: serverTimestamp() });
    } else if (createAs) {
      const email = user.email ?? '';
      await setDoc(ref, {
        uid: user.uid,
        email,
        name: name?.trim() || user.displayName || email.split('@')[0],
        role: createAs,
        ...(createAs === 'user' && userType ? { userType } : {}),
        ...(specialization?.trim() ? { specialization: specialization.trim() } : {}),
        signInProvider: user.providerData[0]?.providerId ?? 'password',
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('[TrialWiz] failed to record sign-in in users/:', err);
  }
}

/**
 * A public Trial Finder profile (individual / referring doctor), written unconditionally — used on
 * sign-up, including when someone whose provider account was rejected signs up again as a public
 * account (`recordSignIn` would only stamp the existing profile).
 */
export async function createPublicProfile(
  user: User,
  userType: PublicUserType,
  name?: string,
  specialization?: string,
  consent?: PrivacyConsent,
): Promise<void> {
  const firestore = requireDb();
  const email = user.email ?? '';
  await setDoc(doc(firestore, USERS_COLLECTION, user.uid), {
    ...consentField(consent),
    uid: user.uid,
    email,
    name: name?.trim() || user.displayName || email.split('@')[0],
    role: 'user',
    userType,
    ...(userType === 'doctor' && specialization?.trim() ? { specialization: specialization.trim() } : {}),
    signInProvider: user.providerData[0]?.providerId ?? 'password',
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });
}

export interface AccountPhones {
  /** Private phone — owner + admin only. */
  phone?: string;
  /** PI / doctor public phone — default contact shown on their trials. */
  publicPhone?: string;
}

/** Stores a user's phone numbers (no-op when both are blank). */
export async function saveUserPhones(uid: string, phones: AccountPhones): Promise<void> {
  const phone = (phones.phone ?? '').trim();
  const publicPhone = (phones.publicPhone ?? '').trim();
  if (!phone && !publicPhone) return;
  const firestore = requireDb();
  await setDoc(doc(firestore, USER_CONTACTS_COLLECTION, uid), {
    uid,
    phone,
    publicPhone,
    updatedAt: serverTimestamp(),
  });
}

/** One user's contact doc — for the signed-in user's own phone. */
export function subscribeUserContact(uid: string, onChange: (contact: UserContact | null) => void): () => void {
  if (!db) {
    onChange(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, USER_CONTACTS_COLLECTION, uid),
    (snap) => onChange(snap.exists() ? (snap.data() as UserContact) : null),
    () => onChange(null),
  );
}

/** Admin-only: every user's contact phone, keyed by uid. */
export function subscribeAllUserContacts(onChange: (byUid: Map<string, UserContact>) => void): () => void {
  if (!db) {
    onChange(new Map());
    return () => {};
  }
  return onSnapshot(
    collection(db, USER_CONTACTS_COLLECTION),
    (snap) => onChange(new Map(snap.docs.map((d) => [d.id, d.data() as UserContact]))),
    (err) => {
      console.warn('[TrialWiz] user contacts subscription failed:', err);
      onChange(new Map());
    },
  );
}

export async function createDoctorProfile(
  uid: string,
  email: string,
  name: string,
  facility: string,
  city = '',
  state = '',
  phones: AccountPhones = {},
  specialization = '',
  piTitle: PiTitle = 'pi',
  /** Trial Team Doctors: the PIs they work with — each can verify them. */
  pis: PiRef[] = [],
  consent?: PrivacyConsent,
): Promise<void> {
  const firestore = requireDb();
  await saveUserPhones(uid, phones);
  await setDoc(doc(firestore, USERS_COLLECTION, uid), {
    ...consentField(consent),
    uid,
    email,
    name,
    role: 'doctor',
    piTitle,
    ...(pis.length ? requestedPiFields(pis) : {}),
    specialization: specialization.trim(),
    facility: facility.trim(),
    city: city.trim(),
    state: state.trim(),
    status: 'pending',
    signInProvider: 'password',
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });
}

/** Admin-only: every account profile (all roles) — the admin dashboard derives its doctor,
 * coordinator and new-account views from this one live list. */
export function subscribeAllUsers(onChange: (users: UserProfile[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, USERS_COLLECTION),
    (snap) => onChange(snap.docs.map((d) => d.data() as UserProfile)),
    (err) => {
      console.warn('[TrialWiz] all-users subscription failed:', err);
      onChange([]);
    },
  );
}

export async function rejectDoctor(doctorUid: string): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, USERS_COLLECTION, doctorUid), {
    status: 'rejected',
  });
}

export function subscribeDoctors(onChange: (doctors: UserProfile[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, USERS_COLLECTION), where('role', '==', 'doctor'));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as UserProfile)),
    (err) => {
      console.warn('[TrialWiz] doctor subscription failed:', err);
      onChange([]);
    },
  );
}

/** Account types the admin (and the sign-up page) can create. Individuals and referring doctors
 * are public Trial Finder accounts (role 'user'); PIs and trial team doctors are role 'doctor'
 * (same features, different label); coordinators work under a PI. */
export type NewAccountRole = 'individual' | 'doctor' | 'pi' | 'coordinator' | 'trialDoctor';

export interface AdminCreateAccountParams {
  role: NewAccountRole;
  name: string;
  email: string;
  password: string;
  facility?: string;
  city?: string;
  state?: string;
  phones?: AccountPhones;
  /** PIs and doctors only. */
  specialization?: string;
  /** Coordinators only: the approved PI(s) they'll work under. */
  supervisors?: UserProfile[];
  /** The admin creating the account — recorded as the authorizer of a new PI. */
  admin?: AuditActor;
}

/**
 * Admin-only: creates a Firebase Auth user plus its profile, already approved. Uses a throwaway
 * secondary Firebase app so the admin's own session isn't replaced by the new account's.
 */
export async function createAccountByAdmin(params: AdminCreateAccountParams): Promise<string> {
  const firestore = requireDb();
  const isTeam = params.role === 'coordinator';
  const isPi = params.role === 'pi' || params.role === 'trialDoctor';
  const supervisors = params.supervisors ?? [];
  if (isTeam && supervisors.length === 0) {
    throw new Error('Choose the Principal Investigator this coordinator works under.');
  }
  const appName = `admin_create_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const secondaryApp = initializeApp(firebaseConfig, appName);
  try {
    const secondaryAuth = getAuth(secondaryApp);
    const email = params.email.trim();
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, params.password);
    await signOut(secondaryAuth);
    const uid = cred.user.uid;
    const base = { uid, email, name: params.name.trim(), signInProvider: 'password', createdAt: serverTimestamp() };
    const specialization = (params.specialization ?? '').trim();

    let profile: Record<string, unknown>;
    if (isPi) {
      profile = {
        ...base,
        role: 'doctor',
        piTitle: params.role === 'trialDoctor' ? 'trialDoctor' : 'pi',
        specialization,
        facility: (params.facility ?? '').trim(),
        city: (params.city ?? '').trim(),
        state: (params.state ?? '').trim(),
        status: 'approved',
        // Admin-created PIs are authorized by the admin at creation time.
        authorizedByUid: params.admin?.uid ?? '',
        authorizedByName: params.admin?.name ?? 'TrialWiz admin',
        authorizedByRole: 'admin',
        authorizedAt: serverTimestamp(),
      };
    } else if (isTeam) {
      const sup = supervisors[0];
      profile = {
        ...base,
        role: 'coordinator',
        status: 'approved',
        ...requestedPiFields(supervisors),
        piUids: supervisors.map((p) => p.uid),
        doctorUid: sup.uid,
        facility: (params.facility ?? '').trim() || sup.facility || '',
        city: (params.city ?? '').trim() || sup.city || '',
        state: (params.state ?? '').trim() || sup.state || '',
      };
    } else {
      profile = {
        ...base,
        role: 'user',
        userType: params.role,
        ...(params.role === 'doctor' && specialization ? { specialization } : {}),
      };
    }
    await setDoc(doc(firestore, USERS_COLLECTION, uid), profile);
    await saveUserPhones(uid, params.phones ?? {});
    if (isPi && params.admin) {
      await recordAdminCreatedPi(profile as unknown as UserProfile, { ...params.admin, name: params.admin.name ?? 'TrialWiz admin', role: 'admin' }).catch(
        (e) => console.warn('[TrialWiz] authorization history write failed (admin-created PI):', e),
      );
    }
    if (isTeam && params.admin) {
      for (const [i, sup] of supervisors.entries()) {
        await recordAdminCreatedTeamMember(profile as unknown as UserProfile, sup, {
          uid: params.admin.uid,
          email: params.admin.email,
          name: params.admin.name ?? 'TrialWiz admin',
          role: 'admin',
        }, i === 0).catch((e) => console.warn('[TrialWiz] team approval log write failed (admin-created member):', e));
      }
    }

    return uid;
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function findDoctorByEmail(email: string): Promise<UserProfile | null> {
  const firestore = requireDb();
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const q = query(
    collection(firestore, USERS_COLLECTION),
    where('role', '==', 'doctor'),
    where('email', '==', clean),
  );
  const snap = await getDocs(q);
  if (!snap.empty) {
    return snap.docs[0].data() as UserProfile;
  }
  // Fallback scan in case email was saved with different casing
  const allQ = query(collection(firestore, USERS_COLLECTION), where('role', '==', 'doctor'));
  const allSnap = await getDocs(allQ);
  const docMatch = allSnap.docs.find((d) => (d.data() as UserProfile).email?.toLowerCase() === clean);
  return docMatch ? (docMatch.data() as UserProfile) : null;
}

/** A PI someone asks to work under. */
export interface PiRef {
  email: string;
  name: string;
}

/** The `requestedDoctor*` fields for a list of PIs — the first is also kept in the older
 * single-PI fields, which older code paths and accounts still use. */
function requestedPiFields(pis: PiRef[]) {
  const list = pis.map((p) => ({ email: p.email.trim().toLowerCase(), name: p.name }));
  return {
    requestedDoctorEmail: list[0]?.email ?? '',
    requestedDoctorName: list[0]?.name ?? '',
    requestedDoctorEmails: list.map((p) => p.email),
    requestedDoctorNames: Object.fromEntries(list.map((p) => [p.email, p.name])),
  };
}

/** A trial coordinator signs up, naming one or more PIs they work under. Each PI approves them
 * separately; they're pending until the first one does. */
export async function createCoordinatorProfile(
  uid: string,
  email: string,
  name: string,
  pis: PiRef[],
  facility: string,
  city: string,
  state: string,
  phones: AccountPhones = {},
  consent?: PrivacyConsent,
): Promise<void> {
  const firestore = requireDb();
  if (!pis.length) throw new Error('Choose at least one Principal Investigator.');
  await saveUserPhones(uid, phones);
  await setDoc(doc(firestore, USERS_COLLECTION, uid), {
    ...consentField(consent),
    uid,
    email,
    name,
    role: 'coordinator',
    status: 'pending',
    ...requestedPiFields(pis),
    doctorUid: null,
    facility,
    city,
    state,
    signInProvider: 'password',
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });
}

/**
 * A coordinator (or Trial Team Doctor) changes which PIs they ask to work under — adding a
 * consultant, or asking again after a rejection. PIs who already approved them stay; a PI who is
 * asked again has their earlier rejection withdrawn so they see a fresh request. Someone with no
 * approving PI goes (back) to pending.
 */
export async function updateRequestedPis(me: UserProfile, pis: PiRef[], leaveUids: string[] = []): Promise<void> {
  const firestore = requireDb();
  if (!pis.length) throw new Error('Choose at least one Principal Investigator.');
  const asked = new Set(pis.map((p) => p.email.trim().toLowerCase()));
  const askedPis = await Promise.all([...asked].map((e) => findDoctorByEmail(e)));
  // Asking a PI again withdraws their earlier rejection, so they see a fresh request.
  const rejectedPiUids = (me.rejectedPiUids ?? []).filter((uid) => !askedPis.some((p) => p?.uid === uid));
  // Leaving a team: drop that PI's approval (only ever shrinks — firestore.rules).
  const piUids = approvedPiUids(me).filter((uid) => !leaveUids.includes(uid) && askedPis.some((p) => p?.uid === uid));
  const doctorUid = piUids.length === 0 ? null : me.doctorUid && piUids.includes(me.doctorUid) ? me.doctorUid : piUids[0];
  const patch: Record<string, unknown> = {
    ...requestedPiFields(pis),
    ...(me.rejectedPiUids ? { rejectedPiUids } : {}),
    ...(me.piUids || piUids.length !== approvedPiUids(me).length ? { piUids } : {}),
  };
  if (me.role === 'coordinator') {
    patch.doctorUid = doctorUid;
    if (piUids.length === 0) patch.status = 'pending';
  }
  if (me.role === 'doctor' && me.status === 'rejected') patch.status = 'pending';
  await updateDoc(doc(firestore, USERS_COLLECTION, me.uid), patch);
}

/** Older single-PI re-request (rejected coordinator naming a PI again). */
export async function requestDoctor(me: UserProfile, requestedDoctorEmail: string, name = ''): Promise<void> {
  await updateRequestedPis(me, [{ email: requestedDoctorEmail, name }]);
}

/** Everyone who named this PI or works under them — coordinators and linked Trial Team Doctors,
 * any status; the dashboard splits them per this PI's decision. Reads both the multi-PI fields and
 * the older single-PI ones. Live. */
export function subscribeTeamForPi(pi: Pick<UserProfile, 'uid' | 'email'>, onChange: (members: UserProfile[]) => void): () => void {
  const firestore = db;
  if (!firestore) {
    onChange([]);
    return () => {};
  }
  const email = pi.email.trim().toLowerCase();
  const users = collection(firestore, USERS_COLLECTION);
  const queries = [
    query(users, where('role', '==', 'coordinator'), where('requestedDoctorEmail', '==', email)),
    query(users, where('role', '==', 'coordinator'), where('requestedDoctorEmails', 'array-contains', email)),
    query(users, where('role', '==', 'coordinator'), where('piUids', 'array-contains', pi.uid)),
    query(users, where('role', '==', 'coordinator'), where('doctorUid', '==', pi.uid)),
    query(users, where('role', '==', 'doctor'), where('requestedDoctorEmails', 'array-contains', email)),
    query(users, where('role', '==', 'doctor'), where('piUids', 'array-contains', pi.uid)),
  ];
  const parts: UserProfile[][] = queries.map(() => []);
  const emit = () => {
    const byUid = new Map<string, UserProfile>();
    for (const list of parts) for (const p of list) if (p.uid !== pi.uid) byUid.set(p.uid, p);
    onChange([...byUid.values()]);
  };
  const unsubs = queries.map((q, i) =>
    onSnapshot(
      q,
      (snap) => {
        parts[i] = snap.docs.map((d) => d.data() as UserProfile);
        emit();
      },
      (err) => {
        console.warn('[TrialWiz] team subscription failed:', err);
        parts[i] = [];
        emit();
      },
    ),
  );
  return () => unsubs.forEach((u) => u());
}

/** Admin-only: every trial coordinator account, any status. */
export function subscribeCoordinators(onChange: (coordinators: UserProfile[]) => void): () => void {
  if (!db) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, USERS_COLLECTION), where('role', '==', 'coordinator'));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => d.data() as UserProfile)),
    (err) => {
      console.warn('[TrialWiz] coordinator list subscription failed:', err);
      onChange([]);
    },
  );
}

/**
 * Admin-only: turns a Principal Investigator into a trial coordinator working under another PI.
 * The account is linked to (and approved for) the chosen supervising PI straight away, since the
 * admin is making the call. Their existing claims stay in place. Recorded in the audit trail.
 */
export async function changePiToCoordinator(
  admin: AuditActor,
  account: UserProfile,
  supervisors: UserProfile[],
  /** Move what they claimed / added as a PI onto the first supervisor's team. */
  moveTeamItems = true,
): Promise<number> {
  const firestore = requireDb();
  if (!supervisors.length) throw new Error('Choose at least one supervising Principal Investigator.');
  const first = supervisors[0];
  let moved = 0;
  if (moveTeamItems) {
    for (const [col, field] of [
      ['trialClaims', 'teamPiUid'],
      ['addedSites', 'teamPiUid'],
      ['submittedTrials', 'teamPiUid'],
      ['submittedTrials', 'doctorUid'],
    ] as const) {
      const snap = await getDocs(query(collection(firestore, col), where(field, '==', account.uid)));
      for (const d of snap.docs) {
        await updateDoc(d.ref, { [field]: first.uid });
        moved++;
      }
    }
  }
  await updateDoc(doc(firestore, USERS_COLLECTION, account.uid), {
    role: 'coordinator',
    status: 'approved',
    ...requestedPiFields(supervisors),
    piUids: supervisors.map((s) => s.uid),
    rejectedPiUids: [],
    doctorUid: first.uid,
    facility: account.facility || first.facility || '',
    city: account.city || first.city || '',
    state: account.state || first.state || '',
  });
  for (const [i, sup] of supervisors.entries()) {
    await recordAdminCreatedTeamMember({ ...account, role: 'coordinator' }, sup, {
      uid: admin.uid,
      email: admin.email,
      name: admin.name ?? 'TrialWiz admin',
      role: 'admin',
    }, i === 0).catch((e) => console.warn('[TrialWiz] team approval log write failed (role change):', e));
  }
  await writeAudit(
    admin,
    'role_changed',
    `${account.name} <${account.email}>`,
    `${accountLabel(account)} → Trial Coordinator (under ${supervisors.map((s) => `${s.name} <${s.email}>`).join(', ')})${moved ? ` · ${moved} team item(s) moved to ${first.name}` : ''}`,
  ).catch((e) => console.warn('[TrialWiz] audit write failed (role change):', e));
  return moved;
}

/** Admin-only: promotes a trial coordinator to an approved Principal Investigator. */
export async function changeCoordinatorToPi(admin: AuditActor, coordinator: UserProfile): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, USERS_COLLECTION, coordinator.uid), {
    role: 'doctor',
    piTitle: 'pi',
    status: 'approved',
    requestedDoctorEmail: '',
    requestedDoctorName: '',
    requestedDoctorEmails: [],
    requestedDoctorNames: {},
    piUids: [],
    rejectedPiUids: [],
    doctorUid: null,
    authorizedByUid: admin.uid,
    authorizedByName: admin.name ?? 'TrialWiz admin',
    authorizedByRole: 'admin',
    authorizedAt: serverTimestamp(),
  });
  await writeAudit(
    admin,
    'role_changed',
    `${coordinator.name} <${coordinator.email}>`,
    'Trial Coordinator → Principal Investigator',
  ).catch((e) => console.warn('[TrialWiz] audit write failed (role change):', e));
}

/** Profile fields an admin (or the account owner, within firestore.rules limits) can edit. */
export interface AccountEdit {
  name?: string;
  /** Admin only, role 'doctor' accounts: PI vs Trial Team Doctor label. */
  piTitle?: PiTitle;
  /** Admin only, public (role 'user') accounts: Individual vs Referring doctor. */
  userType?: PublicUserType;
  facility?: string;
  city?: string;
  state?: string;
  specialization?: string;
}

function cleanEdit(edit: AccountEdit): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(edit)) {
    if (typeof v === 'string') out[k] = v.trim();
  }
  if (out.name === '') delete out.name;
  return out;
}

/** Saves both phone numbers as given (blank clears one). Unlike `saveUserPhones`, never a no-op. */
async function writePhones(uid: string, phones: AccountPhones): Promise<void> {
  const firestore = requireDb();
  await setDoc(doc(firestore, USER_CONTACTS_COLLECTION, uid), {
    uid,
    phone: (phones.phone ?? '').trim(),
    publicPhone: (phones.publicPhone ?? '').trim(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Admin-only: edits an account's details — name, hospital, city/state, specialization and phone
 * numbers. Recorded in the audit trail with a summary of what changed.
 */
export async function updateAccountByAdmin(
  admin: AuditActor,
  account: UserProfile,
  edit: AccountEdit,
  phones: AccountPhones,
  previousPhones: AccountPhones,
): Promise<void> {
  const firestore = requireDb();
  const patch = cleanEdit(edit);
  const changed = Object.entries(patch)
    .filter(([k, v]) => ((account as unknown as Record<string, unknown>)[k] ?? '') !== v)
    .map(([k, v]) => `${k}: "${(account as unknown as Record<string, unknown>)[k] ?? ''}" → "${v}"`);
  if (Object.keys(patch).length) await updateDoc(doc(firestore, USERS_COLLECTION, account.uid), patch);
  const phoneChanged =
    (phones.phone ?? '').trim() !== (previousPhones.phone ?? '').trim() ||
    (phones.publicPhone ?? '').trim() !== (previousPhones.publicPhone ?? '').trim();
  if (phoneChanged) {
    await writePhones(account.uid, phones);
    changed.push('phone numbers');
  }
  if (changed.length === 0) return;
  await writeAudit(
    admin,
    'account_edited',
    `${account.name} <${account.email}>`,
    `${accountLabel(account)} · ${changed.join('; ')}`,
  ).catch((e) => console.warn('[TrialWiz] audit write failed (account edit):', e));
}

/** The signed-in user edits their own details. A verified PI moving hospital is allowed (their
 * hospital decides which PIs they may authorize, so the move is recorded in the audit trail for
 * admin to see). */
export async function updateOwnAccount(account: UserProfile, edit: AccountEdit, phones: AccountPhones): Promise<void> {
  const firestore = requireDb();
  const patch = cleanEdit(edit);
  delete patch.piTitle; // the PI / Trial Team Doctor label is set by admin
  delete patch.userType; // so is Individual vs Referring doctor
  if (Object.keys(patch).length) await updateDoc(doc(firestore, USERS_COLLECTION, account.uid), patch);
  await writePhones(account.uid, phones);
  const before = (account.facility ?? '').trim();
  if (patch.facility !== undefined && patch.facility !== before && account.role !== 'user') {
    await writeAudit(
      { uid: account.uid, email: account.email, name: account.name },
      'hospital_changed',
      `${account.name} <${account.email}>`,
      `${accountLabel(account)} changed their hospital: "${before}" → "${patch.facility}"`,
    ).catch((e) => console.warn('[TrialWiz] audit write failed (hospital change):', e));
  }
}
