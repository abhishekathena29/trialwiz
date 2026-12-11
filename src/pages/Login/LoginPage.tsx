import { createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { flagWeakPassword, isWeakPassword } from '../../utils/passwordPolicy';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { logUsage } from '../../analytics/usageLog';
import { markAnalyticsExcluded } from '../../analytics/exclude';
import { deletedAccountState } from '../../services/accountDeletion';
import { SpecializationOptions } from '../../components/SpecializationOptions';
import { auth, db, firebaseConfigured } from '../../firebase';
import { useAuthUser } from '../../hooks/useAuthUser';
import {
  USERS_COLLECTION,
  createCoordinatorProfile,
  createDoctorProfile,
  createPublicProfile,
  recordSignIn,
  saveUserPhones,
} from '../../services/profiles';
import { PiPicker } from '../../components/PiPicker';
import { PrivacyConsentModal } from '../../components/PrivacyConsentModal';
import { consentFor, type PrivacyConsent } from '../../content/privacyConsent';
import { loadVerifiedPis } from '../../services/verifiedPis';
import type { UserCredential } from 'firebase/auth';
import type { UserProfile } from '../../types';
import { friendlyAuthError } from '../../utils/authErrors';
import '../Admin/Admin.css';
import '../Portal/Portal.css';
import { HospitalInput } from '../../components/HospitalInput';
import { PortalHeader } from '../Portal/PortalHeader';

/** The account types offered on the one login page. Individuals and referring doctors get a
 * public Trial Finder account (role 'user'); PIs, coordinators and trial team doctors get a
 * provider account. */
export type LoginRole = 'individual' | 'doctor' | 'pi' | 'coordinator' | 'trialDoctor';

const ROLES: Array<{ key: LoginRole; label: string; hint: string }> = [
  { key: 'individual', label: 'Individual', hint: 'Patient, family member or caregiver — save trials to review later.' },
  { key: 'doctor', label: 'Doctor', hint: 'Referring doctor — search and save trials for your patients.' },
  {
    key: 'pi',
    label: 'Principal Investigator',
    hint: 'Claim trials at your hospital, publish contacts, close trials and approve your coordinators. Verified by TrialWiz admin.',
  },
  {
    key: 'coordinator',
    label: 'Trial Coordinator',
    hint: 'Works under one or more Principal Investigators — each PI approves you before you can manage their trials.',
  },
  {
    key: 'trialDoctor',
    label: 'Trial Team Doctor',
    hint: 'A doctor on a hospital trial team, working with one or more Principal Investigators. Same features as a PI — claim and close trials, publish contacts. Verified by the PI(s) you name, a verified PI at your hospital, or TrialWiz admin.',
  },
];

/** "a***@gmail.com" — enough to recognise your own address without showing it to everyone. */
function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!domain) return email;
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

/**
 * May this existing login sign up again? Yes when it has no profile (an earlier sign-up that never
 * finished), when its account was rejected / revoked, or when admin deleted it and released the
 * email. No when it's a live account (they should log in) or a deleted one admin kept blocked.
 */
async function reRegistrationCheck(user: User): Promise<'ok' | 'active' | 'blocked'> {
  const deleted = await deletedAccountState(user.uid);
  if (deleted === 'blocked') return 'blocked';
  if (deleted === 'reusable' || !db) return 'ok';
  const snap = await getDoc(doc(db, USERS_COLLECTION, user.uid));
  if (!snap.exists()) return 'ok';
  return (snap.data() as UserProfile).status === 'rejected' ? 'ok' : 'active';
}

function isLoginRole(v: string | null): v is LoginRole {
  return v === 'individual' || v === 'doctor' || v === 'pi' || v === 'coordinator' || v === 'trialDoctor';
}

/** Where a signed-in account belongs, decided by what it actually is — not by the role picked
 * on the form, so picking the "wrong" tile at sign-in still lands people in the right place. */
async function destinationFor(user: User): Promise<string> {
  if (!db) return '/';
  try {
    if ((await getDoc(doc(db, 'admins', user.uid))).exists()) {
      markAnalyticsExcluded(); // admin's own searches never count in the analytics
      return '/admin';
    }
  } catch {
    // Not readable / not an admin — fall through.
  }
  try {
    const snap = await getDoc(doc(db, USERS_COLLECTION, user.uid));
    const role = snap.exists() ? (snap.data() as UserProfile).role : undefined;
    if (role === 'doctor' || role === 'coordinator') return '/portal';
    if (role === 'admin') return '/admin';
  } catch {
    // fall through
  }
  return '/';
}

export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user, loading: authLoading } = useAuthUser();

  const initialRole = params.get('role');
  const [role, setRole] = useState<LoginRole>(isLoginRole(initialRole) ? initialRole : 'individual');
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('mode') === 'signup' ? 'signup' : 'signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [phone, setPhone] = useState(''); // private phone (every role)
  const [publicPhone, setPublicPhone] = useState(''); // PIs and doctors only
  const [specialization, setSpecialization] = useState(''); // PIs and doctors only
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMsg, setResetMsg] = useState('');

  const [facility, setFacility] = useState('');
  const [city, setCity] = useState('');
  const [state, setStateField] = useState('');
  /** Coordinators (required) and Trial Team Doctors (optional): the PIs they work under. */
  const [pickedPis, setPickedPis] = useState<UserProfile[]>([]);
  /** PI sign-up: existing accounts under the name being typed (most PIs were pre-registered). */
  const [nameMatches, setNameMatches] = useState<UserProfile[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /** Sign-up: the privacy policy popup, shown after "Create account" and before the account exists. */
  const [policyOpen, setPolicyOpen] = useState(false);

  async function sendReset() {
    setErr('');
    setResetMsg('');
    if (!auth) return;
    if (!email.trim()) {
      setErr('Type your email above first, then tap "Forgot password".');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      // Firebase doesn't reveal whether the email has an account — so neither do we.
      setResetMsg(`If ${email.trim()} has a TrialWiz account, a password reset link is on its way. Check your inbox (and spam).`);
    } catch (e) {
      setErr(e instanceof Error ? friendlyAuthError(e.message) : 'Could not send the reset email.');
    }
  }

  /** Works under a PI, who approves them. */
  const isTeam = role === 'coordinator';
  /** PI or Trial Team Doctor — the same kind of account, only the label differs. */
  const isPiLike = role === 'pi' || role === 'trialDoctor';
  const isProvider = isPiLike || isTeam;
  const twoPhones = role === 'pi' || role === 'doctor' || role === 'trialDoctor';

  // Coordinators work at their (first) PI's hospital — pre-fill it.
  const firstPi = pickedPis[0];
  useEffect(() => {
    if (!isTeam || !firstPi) return;
    void Promise.resolve().then(() => {
      setFacility(firstPi.facility || '');
      setCity(firstPi.city || '');
      setStateField(firstPi.state || '');
    });
  }, [isTeam, firstPi]);

  // PI / Trial Team Doctor sign-up: "is this you?" — most PIs already have an account created from
  // the trial registries, and a second account means a merge later.
  useEffect(() => {
    const q = name.toLowerCase().replace(/\bdr\.?\s*/g, '').trim();
    if (!isPiLike || mode !== 'signup' || q.length < 4) {
      void Promise.resolve().then(() => setNameMatches([]));
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      loadVerifiedPis()
        .then((pis) => {
          if (cancelled) return;
          const words = q.split(/\s+/).filter((w) => w.length >= 2);
          setNameMatches(pis.filter((p) => words.every((w) => p.name.toLowerCase().includes(w))).slice(0, 4));
        })
        .catch(() => !cancelled && setNameMatches([]));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [name, isPiLike, mode]);

  if (!firebaseConfigured || !auth) {
    return (
      <div className="tw-admin">
        <PortalHeader title="TrialWiz · Log in" subtitle="One login for individuals, doctors, Principal Investigators and trial teams" />
        <div className="login-wrap">
          <div className="setup-note">
            <b>Firebase isn't configured yet.</b> Sign-in needs Firebase Auth + Firestore — see <code>README.md</code>.
            You can still search and browse trials without an account.
          </div>
        </div>
      </div>
    );
  }

  // Already signed in (and not mid-submit): offer to continue rather than show the form.
  if (!authLoading && user && !busy) {
    return (
      <div className="tw-admin">
        <PortalHeader title="TrialWiz · Log in" subtitle="One login for individuals, doctors, Principal Investigators and trial teams" />
        <div className="login-wrap">
          <div className="login-card">
            <h1>You're signed in</h1>
            <p>
              Signed in as <b>{user.email}</b>.
            </p>
            <button className="go" onClick={async () => navigate(await destinationFor(user), { replace: true })}>
              Continue
            </button>
            <p className="login-foot">
              <button className="linkbtn" type="button" onClick={() => auth && signOut(auth)}>
                Not you? Sign out
              </button>
            </p>
          </div>
        </div>
      </div>
    );
  }

  const passwordsMismatch = mode === 'signup' && confirmPassword.length > 0 && password !== confirmPassword;
  const signupFieldsOk =
    role === 'individual' || role === 'doctor'
      ? true
      : name.trim().length > 0 &&
        (isPiLike ? facility.trim().length > 0 : pickedPis.length > 0);
  const canSubmit =
    !busy &&
    email.trim().length > 0 &&
    password.length >= 6 &&
    (mode === 'signin' || (!passwordsMismatch && confirmPassword.length > 0 && signupFieldsOk));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!auth || !canSubmit) return;
    if (mode === 'signup') {
      // Nothing is created until they agree to the privacy policy for their account type.
      setErr('');
      setPolicyOpen(true);
      return;
    }
    void run();
  }

  async function run(consent?: PrivacyConsent) {
    if (!auth) return;
    setBusy(true);
    setErr('');
    try {
      let signedIn: User;
      if (mode === 'signup') {
        let cred: UserCredential;
        try {
          cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        } catch (createErr) {
          if ((createErr as { code?: string }).code !== 'auth/email-already-in-use') throw createErr;
          // This email already has a login. If its account was rejected / revoked (e.g. they signed
          // up under the wrong role), the same person may sign up again — the password proves it.
          try {
            cred = await signInWithEmailAndPassword(auth, email.trim(), password);
          } catch {
            setErr(
              'This email already has a TrialWiz account. Log in instead. If that account was not approved or was revoked, enter its password here to sign up again with the right role (forgot it? use “Forgot password” on the log-in screen).',
            );
            return;
          }
          const check = await reRegistrationCheck(cred.user);
          if (check !== 'ok') {
            await signOut(auth);
            setErr(
              check === 'active'
                ? 'This email already has an active TrialWiz account — log in instead. To change its account type, contact TrialWiz admin.'
                : 'This account was removed by TrialWiz admin. Contact admin if you need to use this email again.',
            );
            return;
          }
        }
        signedIn = cred.user;
        const phones = twoPhones ? { phone, publicPhone } : { phone };
        if (isPiLike) {
          await createDoctorProfile(
            signedIn.uid,
            email.trim(),
            name.trim(),
            facility,
            city,
            state,
            phones,
            specialization,
            role === 'trialDoctor' ? 'trialDoctor' : 'pi',
            role === 'trialDoctor' ? pickedPis.map((p) => ({ email: p.email, name: p.name })) : [],
            consent,
          );
        } else if (isTeam && firstPi) {
          await createCoordinatorProfile(
            signedIn.uid,
            email.trim(),
            name.trim(),
            pickedPis.map((p) => ({ email: p.email, name: p.name })),
            firstPi.facility || facility.trim(),
            firstPi.city || city.trim(),
            firstPi.state || state.trim(),
            phones,
            consent,
          );
        } else {
          await createPublicProfile(
            signedIn,
            role === 'doctor' ? 'doctor' : 'individual',
            name,
            role === 'doctor' ? specialization : undefined,
            consent,
          );
          await saveUserPhones(signedIn.uid, phones);
        }
        logUsage('signup', 'email', role);
      } else {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        signedIn = cred.user;
        // Deleted by an admin, but the login lingers until purge-deleted-accounts runs — refuse it
        // here, before recordSignIn could recreate a public profile for it.
        const deleted = await deletedAccountState(signedIn.uid);
        if (deleted !== 'active') {
          await signOut(auth);
          setErr(
            deleted === 'reusable'
              ? 'This account was removed by TrialWiz admin, but you can use this email again: choose “New here? Create an account”, pick the right account type and use the same password.'
              : 'This account has been removed by TrialWiz admin. Contact admin if you think this is a mistake.',
          );
          return;
        }
        const dest = await destinationFor(signedIn);
        // Backfills a basic profile only for public accounts that predate profile records.
        await recordSignIn(signedIn, dest === '/' ? 'user' : dest === '/admin' ? 'admin' : undefined);
        // Signed in with the shared starting password (123456) or another guessable one: the
        // portal / admin shows a dismissible reminder to change it. Never forced.
        if (isWeakPassword(password, email)) flagWeakPassword(signedIn.uid);
        logUsage('signin', 'email');
        navigate(dest, { replace: true });
        return;
      }
      navigate(await destinationFor(signedIn), { replace: true });
    } catch (e) {
      console.error('[TrialWiz] login error:', e);
      setErr(e instanceof Error ? friendlyAuthError(e.message) : 'Something went wrong — please try again.');
    } finally {
      setBusy(false);
    }
  }

  const roleInfo = ROLES.find((r) => r.key === role)!;
  const isSignup = mode === 'signup';

  return (
    <div className="tw-admin">
      <PortalHeader title="TrialWiz · Log in" subtitle="One login for individuals, doctors, Principal Investigators and trial teams" />
      <div className="login-wrap portal-auth-wrap">
        <div className="login-card">
          <h1>{isSignup ? 'Create an account' : 'Log in to TrialWiz'}</h1>
          <p>
            {isSignup
              ? 'Choose who you are — this sets up the right kind of account.'
              : "One login for everyone — you'll land on the right page for your account."}
          </p>

          {isSignup && (
            <>
              <label>I am a</label>
              <div className="roletoggle four" role="radiogroup" aria-label="Account type">
                {ROLES.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    role="radio"
                    aria-checked={role === r.key}
                    className={role === r.key ? 'on' : ''}
                    onClick={() => {
                      setRole(r.key);
                      setErr('');
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="role-hint">{roleInfo.hint}</div>
            </>
          )}

          {err && <div className="login-err">{err}</div>}

          <form onSubmit={submit}>
            {isSignup && (
              <span className="req-legend">
                Fields marked <span className="req">*</span> are required.
              </span>
            )}
            {isSignup && (
              <>
                <label htmlFor="lname">
                  Full name {isProvider ? <span className="req">*</span> : <span className="sup">(optional)</span>}
                </label>
                <input
                  id="lname"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={twoPhones ? 'Dr. Firstname Lastname' : 'Firstname Lastname'}
                  required={isProvider}
                  autoComplete="name"
                />
                {isPiLike && nameMatches.length > 0 && (
                  <div className="note" style={{ margin: '6px 0 4px' }}>
                    <b>Already have an account?</b> TrialWiz has pre-registered Principal Investigators from the trial
                    registries. If one of these is you, log in with that email instead of creating a second account
                    (forgot the password? use “Forgot password” on the log-in screen):
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                      {nameMatches.map((p) => (
                        <li key={p.uid}>
                          <b>{p.name}</b>
                          {p.facility ? ` · ${p.facility}` : ''} · {maskEmail(p.email)}{' '}
                          <button
                            type="button"
                            className="linkbtn"
                            onClick={() => {
                              setMode('signin');
                              setEmail(p.email);
                              setErr('');
                            }}
                          >
                            Log in as this account
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {mode === 'signup' && isPiLike && (
              <>
                <label htmlFor="lfacility">
                  Hospital / Institution name <span className="req">*</span>
                </label>
                <HospitalInput
                  id="lfacility"
                  value={facility}
                  onChange={setFacility}
                  onPick={(h) => {
                    setCity(h.city);
                    setStateField(h.state);
                  }}
                  required
                />
                <div className="form-row-2">
                  <div>
                    <label htmlFor="lcity">City</label>
                    <input id="lcity" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. New Delhi" />
                  </div>
                  <div>
                    <label htmlFor="lstate">State</label>
                    <input id="lstate" value={state} onChange={(e) => setStateField(e.target.value)} placeholder="e.g. Delhi" />
                  </div>
                </div>
              </>
            )}

            {mode === 'signup' && isTeam && (
              <>
                <label htmlFor="lpis">
                  Your Principal Investigator(s) <span className="req">*</span>
                </label>
                <span className="field-hint">
                  Start typing your consultant’s name, email or hospital. Work with more than one? Add each of them — every
                  PI approves you separately, and you can manage all their trials.
                </span>
                <PiPicker id="lpis" value={pickedPis} onChange={setPickedPis} />
                {firstPi && (
                  <span className="field-hint">
                    Your hospital is taken from {firstPi.name}: <b>{firstPi.facility || 'not set'}</b>
                    {firstPi.city ? `, ${firstPi.city}` : ''}.
                  </span>
                )}
              </>
            )}

            {mode === 'signup' && role === 'trialDoctor' && (
              <>
                <label htmlFor="ltdpis">Principal Investigator(s) you work with</label>
                <span className="field-hint">
                  Optional — the PIs you name can verify you and you’ll see their trials. Leave blank to be verified by a PI
                  at your hospital or TrialWiz admin.
                </span>
                <PiPicker id="ltdpis" value={pickedPis} onChange={setPickedPis} />
              </>
            )}

            {isSignup && twoPhones && (
              <>
                <label htmlFor="lspec">Specialization</label>
                <input
                  id="lspec"
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  placeholder="e.g. Medical Oncology"
                  list="specialization-options"
                />
                <SpecializationOptions />
              </>
            )}

            {isSignup && twoPhones && (
              <>
                <label htmlFor="lpubphone">Public phone</label>
                <input
                  id="lpubphone"
                  type="tel"
                  value={publicPhone}
                  onChange={(e) => setPublicPhone(e.target.value)}
                  placeholder="e.g. clinic / trial unit number"
                />
                <span className="field-hint">
                  {role === 'pi' || role === 'trialDoctor'
                    ? 'Shown to patients and doctors as the contact number on the trials you claim.'
                    : 'A number you are happy to share publicly.'}
                </span>
              </>
            )}

            {isSignup && (
              <>
                <label htmlFor="lphone">{twoPhones ? 'Private phone' : 'Phone number'}</label>
                <input
                  id="lphone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  autoComplete="tel"
                />
                <span className="field-hint">Visible only to you and TrialWiz admin — never shown publicly.</span>
              </>
            )}

            <label htmlFor="lemail">
              Email {isSignup && <span className="req">*</span>}
            </label>
            <input
              id="lemail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
            <label htmlFor="lpass">
              Password {isSignup && <><span className="req">*</span> <span className="sup">(at least 6 characters)</span></>}
            </label>
            <div className="passwrap">
              <input
                id="lpass"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                className="pwtoggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {mode === 'signup' && (
              <>
                <label htmlFor="lpass2">
                  Confirm password <span className="req">*</span>
                </label>
                <input
                  id="lpass2"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                {passwordsMismatch && <div className="login-err">Passwords don't match yet.</div>}
              </>
            )}
            {mode === 'signin' && (
              <button type="button" className="linkbtn forgotpw" onClick={sendReset} disabled={busy}>
                Forgot password? Email me a reset link
              </button>
            )}
            {resetMsg && <div className="login-ok">{resetMsg}</div>}
            <button className="go" type="submit" disabled={!canSubmit}>
              {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Log in'}
            </button>
            {isSignup && (
              <span className="field-hint" style={{ display: 'block', marginTop: 8, textAlign: 'center' }}>
                You'll be asked to agree to our{' '}
                <a href={`/privacy?for=${role}`} target="_blank" rel="noreferrer">
                  privacy policy
                </a>{' '}
                before your account is created.
              </span>
            )}
          </form>
          {policyOpen && (
            <PrivacyConsentModal
              audience={role}
              onCancel={() => setPolicyOpen(false)}
              onAgree={() => {
                setPolicyOpen(false);
                void run(consentFor(role));
              }}
            />
          )}

          <p className="login-foot">
            <button
              className="linkbtn"
              type="button"
              onClick={() => {
                setMode(mode === 'signup' ? 'signin' : 'signup');
                setErr('');
                setConfirmPassword('');
              }}
            >
              {mode === 'signup' ? 'Already have an account? Log in' : 'New here? Create an account'}
            </button>
          </p>
          {isPiLike && mode === 'signup' && (
            <p className="login-foot">
              Your account is saved straight away and verified by TrialWiz admin — or by a verified Principal
              Investigator at your own hospital — before you can claim trials. If admin already created your account,
              just sign in.
            </p>
          )}
        </div>
        <Link className="login-back" to="/">
          ‹ Back to the public Trial Finder
        </Link>
      </div>
    </div>
  );
}
