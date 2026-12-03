/** Passwords that were handed out in bulk or are trivially guessable. Signing in with one of these
 * shows a reminder to change it (portal / admin) — it is never forced. */
const WEAK = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890', '111111', '000000', '654321', '123123',
  'password', 'password1', 'qwerty', 'qwerty123', 'abc123', 'trialwiz', 'trialwiz123', 'admin', 'admin123',
]);

export function isWeakPassword(password: string, email = ''): boolean {
  const p = password.trim().toLowerCase();
  if (p.length < 8) return true;
  if (WEAK.has(p)) return true;
  if (/^(\d)\1+$/.test(p)) return true; // 11111111
  const local = email.split('@')[0]?.toLowerCase();
  return Boolean(local && local.length >= 4 && p.includes(local));
}

/** Set for this browser session when someone signs in with a weak password, so the portal and
 * admin can suggest changing it. A reminder only — nothing is blocked. */
const SESSION_KEY = 'trialwiz_weak_pw';

export function flagWeakPassword(uid: string): void {
  try {
    sessionStorage.setItem(SESSION_KEY, uid);
  } catch {
    // ignore
  }
}
export function weakPasswordThisSession(uid: string): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === uid;
  } catch {
    return false;
  }
}
export function clearWeakPassword(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}
