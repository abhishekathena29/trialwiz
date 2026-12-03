import { useState } from 'react';
import { setAdminContact, type AdminContactMark } from '../../services/adminContacts';
import { formatTimestamp } from '../../utils/timestamps';

/** Admin outreach tracker for one account: a "Contacted" checkbox, when it was ticked, and a
 * short private note ("called 12 Nov — will claim RGCI trials"). */
export function ContactedCell({ uid, mark, adminEmail }: { uid: string; mark?: AdminContactMark; adminEmail: string }) {
  const [busy, setBusy] = useState(false);
  // Shown straight away, before the save round-trips; dropped once the saved value arrives.
  const [pending, setPending] = useState<boolean | null>(null);
  const saved = Boolean(mark?.contacted);
  const contacted = pending ?? saved;
  if (pending !== null && pending === saved && !busy) setPending(null);

  async function save(patch: { contacted?: boolean; note?: string }) {
    setBusy(true);
    if (patch.contacted !== undefined) setPending(patch.contacted);
    try {
      await setAdminContact(uid, patch, adminEmail);
    } catch (e) {
      setPending(null);
      console.error('[TrialWiz] saving contacted mark failed:', e);
      const denied = (e as { code?: string }).code === 'permission-denied' || /permission/i.test(String(e));
      window.alert(
        denied
          ? 'Could not save: the database refused it. The live Firestore rules are older than this app — deploy them with "firebase deploy --only firestore:rules" (they include the adminContacts rule this tick needs).'
          : e instanceof Error
            ? e.message
            : 'Could not save.',
      );
    } finally {
      setBusy(false);
    }
  }

  function editNote() {
    const next = window.prompt('Private note (only admins see this):', mark?.note ?? '');
    if (next !== null) void save({ note: next });
  }

  return (
    <div className={`contacted-cell${contacted ? ' on' : ''}`}>
      <label title={contacted ? 'You marked this person as contacted' : 'Tick once you have contacted them'}>
        <input type="checkbox" checked={contacted} disabled={busy} onChange={(e) => save({ contacted: e.target.checked })} />
        <span>{contacted ? 'Contacted' : 'Not yet'}</span>
      </label>
      {contacted && mark?.contactedAt != null && <div className="sup">{formatTimestamp(mark.contactedAt)}</div>}
      <button type="button" className="linkbtn contacted-note" onClick={editNote} disabled={busy}>
        {mark?.note ? `📝 ${mark.note}` : '+ note'}
      </button>
    </div>
  );
}
