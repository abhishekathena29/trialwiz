/**
 * Vercel serverless function: erases the Firebase Auth login of an account an admin deleted, so
 * the person can sign up again with the same email straight away (the browser can't delete another
 * user's login — that needs the Admin SDK; before this, it waited for `npm run purge-deleted-accounts`).
 *
 *   POST /api/delete-login   { "uid": "<deleted account uid>" }
 *   Authorization: Bearer <the admin's Firebase ID token>
 *
 * Only callers on the Firestore `admins` allowlist, and only uids that have a `deletedAccounts`
 * tombstone and no live `users/` profile. Needs the Vercel env var FIREBASE_SERVICE_ACCOUNT set to
 * the service-account key JSON (Firebase console → Project settings → Service accounts). Without it
 * the endpoint answers 501 and the dashboard falls back to the purge script.
 */
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status: (code: number) => Res;
  json: (body: unknown) => void;
}

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  return initializeApp({ credential: cert(JSON.parse(raw)) });
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const a = app();
  if (!a) return res.status(501).json({ error: 'FIREBASE_SERVICE_ACCOUNT is not configured on the server' });

  const header = String(req.headers.authorization ?? '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}) as { uid?: unknown };
  const uid = typeof body.uid === 'string' ? body.uid : '';
  if (!token || !uid) return res.status(400).json({ error: 'uid and an ID token are required' });

  const auth = getAuth(a);
  const db = getFirestore(a);
  let caller: string;
  try {
    caller = (await auth.verifyIdToken(token)).uid;
  } catch {
    return res.status(401).json({ error: 'Invalid sign-in token' });
  }
  if (!(await db.doc(`admins/${caller}`).get()).exists) return res.status(403).json({ error: 'Admins only' });
  if (caller === uid) return res.status(400).json({ error: 'You can’t remove your own login' });

  const tomb = db.doc(`deletedAccounts/${uid}`);
  if (!(await tomb.get()).exists) return res.status(404).json({ error: 'Not a deleted account' });
  if ((await db.doc(`users/${uid}`).get()).exists) return res.status(409).json({ error: 'This account has a profile again' });

  try {
    await auth.deleteUser(uid);
  } catch (e) {
    if ((e as { code?: string }).code !== 'auth/user-not-found') {
      return res.status(500).json({ error: e instanceof Error ? e.message : 'Could not delete the login' });
    }
  }
  await tomb.update({ authDeleted: true, authDeletedAt: FieldValue.serverTimestamp(), authDeletedBy: caller });
  return res.status(200).json({ ok: true });
}
