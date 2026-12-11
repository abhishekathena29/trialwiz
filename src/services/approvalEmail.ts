import { auth } from '../firebase';

/**
 * Approval emails are switched off for now. The code below and `api/notify-approval.ts` are kept as is:
 * set this to true once the email setup is done to turn sending back on.
 */
const APPROVAL_EMAILS_ENABLED = false;

/**
 * Asks the server to email someone that their account was approved (`api/notify-approval.ts`).
 * Pass the approval record just written — a `piAuthorizations` id (kind 'pi') or a `teamApprovals`
 * id (kind 'team'); the server works out who to email from that record. Fire-and-forget: the
 * approval has already happened, and a missing email setup (501) or a failed send must never
 * surface as a failed approval.
 */
export function notifyApproval(kind: 'pi' | 'team', recordId: string): void {
  if (!APPROVAL_EMAILS_ENABLED) return;
  const user = auth?.currentUser;
  if (!user) return;
  void (async () => {
    try {
      const res = await fetch('/api/notify-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ kind, recordId }),
      });
      if (!res.ok && res.status !== 501) console.warn('[TrialWiz] approval email not sent:', res.status, await res.text());
    } catch (e) {
      console.warn('[TrialWiz] approval email request failed:', e);
    }
  })();
}
