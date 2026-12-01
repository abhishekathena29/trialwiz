import { useEffect, useState } from 'react';
import { PiPicker } from '../../components/PiPicker';
import { loadVerifiedPis } from '../../services/verifiedPis';
import type { AuditActor } from '../../services/audit';
import { changePiToCoordinator } from '../../services/profiles';
import { accountLabel, type UserProfile } from '../../types';
import './Admin.css';

interface Props {
  admin: AuditActor;
  /** The account being made a trial coordinator — a PI (pending or verified), a Trial Team Doctor,
   * or a public account that should have registered as a coordinator. */
  pi: UserProfile;
  /** How many coordinators currently name this PI — they lose their approving PI. */
  linkedCoordinatorCount: number;
  onClose: () => void;
  onChanged: (message: string) => void;
}

/** Admin: turn an account into a Trial Coordinator under one or more PIs (e.g. someone who signed
 * up as a PI but works as a coordinator for Dr X). */
export function ChangeRoleModal({ admin, pi, linkedCoordinatorCount, onClose, onChanged }: Props) {
  const [supervisors, setSupervisors] = useState<UserProfile[]>([]);
  const [moveItems, setMoveItems] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Suggest a verified PI at the same hospital.
  useEffect(() => {
    let cancelled = false;
    const key = (pi.facility ?? '').trim().toLowerCase();
    if (!key) return;
    loadVerifiedPis()
      .then((all) => {
        const same = all.find((d) => d.uid !== pi.uid && (d.facility ?? '').trim().toLowerCase() === key);
        if (!cancelled && same) setSupervisors((cur) => (cur.length ? cur : [same]));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pi.uid, pi.facility]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supervisors.length) return;
    setBusy(true);
    setErr('');
    try {
      const moved = await changePiToCoordinator(admin, pi, supervisors, moveItems && pi.role === 'doctor');
      onChanged(
        `${pi.name} is now a Trial Coordinator under ${supervisors.map((s) => s.name).join(', ')}${moved ? ` — ${moved} claim(s)/trial(s) moved to ${supervisors[0].name}'s team` : ''}.`,
      );
      onClose();
    } catch (e) {
      console.error('[TrialWiz] role change error:', e);
      setErr(e instanceof Error ? e.message : 'Failed to change role.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="claim-modal-overlay" onClick={onClose}>
      <div className="claim-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="claim-modal-head">
          <div>
            <span className="claim-badge-role">Change Role</span>
            <h2>{accountLabel(pi)} → Trial Coordinator</h2>
            <p className="claim-sub">
              {pi.name} · {pi.email}
              {pi.facility ? ` · ${pi.facility}` : ''}
            </p>
          </div>
          <button className="claim-close-btn" onClick={onClose} type="button" aria-label="Close">
            ✕
          </button>
        </div>

        {err && <div className="login-err" style={{ margin: '12px 0' }}>{err}</div>}

        <form onSubmit={submit} className="claim-form">
          <div className="form-group">
            <label htmlFor="role-supervisor">
              Supervising Principal Investigator(s) <span className="req">*</span>
            </label>
            <span className="field-hint">
              They work under — and are approved for — these PIs straight away. Add more than one if they coordinate for
              several consultants.
            </span>
            <PiPicker id="role-supervisor" value={supervisors} onChange={setSupervisors} exclude={[pi.uid]} autoFocus />
          </div>

          {pi.role === 'doctor' && (
            <label className="checkbox-label" style={{ fontSize: 12.5 }}>
              <input type="checkbox" checked={moveItems} onChange={(e) => setMoveItems(e.target.checked)} />
              <span>
                Move the trials they claimed or added as a PI onto {supervisors[0]?.name ?? 'the first PI'}’s team (so that
                PI and their coordinators can manage and close them).
              </span>
            </label>
          )}

          <div className="note" style={{ marginTop: 12 }}>
            Claims they made stay theirs; as a coordinator they can still edit and close their team’s trials, but can no
            longer approve coordinators or authorize PIs.
            {linkedCoordinatorCount > 0 && (
              <>
                {' '}
                <b>
                  {linkedCoordinatorCount} coordinator{linkedCoordinatorCount === 1 ? '' : 's'} currently name
                  {linkedCoordinatorCount === 1 ? 's' : ''} this PI
                </b>{' '}
                — they keep their approval but will need another PI to approve anyone new.
              </>
            )}{' '}
            The change is recorded in the audit trail.
          </div>

          <div className="claim-actions" style={{ marginTop: 18 }}>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy || supervisors.length === 0}>
              {busy ? 'Changing…' : 'Change to Trial Coordinator'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
