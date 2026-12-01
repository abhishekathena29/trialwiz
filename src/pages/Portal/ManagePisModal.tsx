import { useEffect, useMemo, useState } from 'react';
import { PiPicker } from '../../components/PiPicker';
import { loadVerifiedPis } from '../../services/verifiedPis';
import { updateRequestedPis } from '../../services/profiles';
import type { UserProfile } from '../../types';
import { memberStateFor, requestedPiEmails } from '../../utils/team';
import './Portal.css';

const STATE_LABEL = { approved: 'Approved', pending: 'Waiting for approval', rejected: 'Not approved / revoked' } as const;

/**
 * A trial coordinator (or a Trial Team Doctor linked to PIs) manages the Principal Investigators
 * they work under: see where each stands, ask another consultant, withdraw a request, or leave a
 * team. Each PI approves or revokes them independently.
 */
export function ManagePisModal({ profile, onClose, onSaved }: { profile: UserProfile; onClose: () => void; onSaved: (m: string) => void }) {
  const [allPis, setAllPis] = useState<UserProfile[] | null>(null);
  const [added, setAdded] = useState<UserProfile[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadVerifiedPis()
      .then((pis) => !cancelled && setAllPis(pis))
      .catch(() => !cancelled && setAllPis([]));
    return () => {
      cancelled = true;
    };
  }, []);

  // Current PIs: everyone asked, plus anyone who approved them (older accounts).
  const current = useMemo(() => {
    if (!allPis) return [];
    const emails = new Set(requestedPiEmails(profile));
    return allPis.filter((p) => emails.has(p.email.trim().toLowerCase()) || memberStateFor(profile, p) === 'approved');
  }, [allPis, profile]);
  const kept = current.filter((p) => !removed.has(p.uid));
  const finalList = [...kept, ...added];
  const dirty = added.length > 0 || removed.size > 0;

  async function save() {
    if (!finalList.length) {
      setErr('Keep at least one Principal Investigator. To stop using TrialWiz, contact admin.');
      return;
    }
    const leaving = current.filter((p) => removed.has(p.uid) && memberStateFor(profile, p) === 'approved');
    if (
      leaving.length &&
      !window.confirm(
        `Leave ${leaving.map((p) => p.name).join(', ')}'s trial team? You'll stop seeing and managing their trials until they approve you again.`,
      )
    )
      return;
    setBusy(true);
    setErr('');
    try {
      await updateRequestedPis(
        profile,
        finalList.map((p) => ({ email: p.email, name: p.name })),
        leaving.map((p) => p.uid),
      );
      onSaved(
        added.length
          ? `Request sent to ${added.map((p) => p.name).join(', ')} — they'll see it under Trial Team & Approvals.`
          : 'Your Principal Investigators have been updated.',
      );
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="claim-modal-overlay" onClick={onClose}>
      <div className="claim-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 580 }}>
        <div className="claim-modal-head">
          <div>
            <span className="claim-badge-role">Your trial teams</span>
            <h2>My Principal Investigators</h2>
            <p className="claim-sub">
              Work with more than one consultant? Add each of them — every PI approves you separately, and you can then
              claim, manage and close the trials of every team you’re on.
            </p>
          </div>
          <button className="claim-close-btn" onClick={onClose} type="button" aria-label="Close">
            ✕
          </button>
        </div>

        {err && <div className="login-err" style={{ margin: '12px 0' }}>{err}</div>}

        <div className="card full" style={{ marginTop: 12 }}>
          {allPis === null ? (
            <div className="sup">Loading…</div>
          ) : current.length === 0 ? (
            <div className="sup">You haven’t named a Principal Investigator yet.</div>
          ) : (
            current.map((p) => {
              const state = memberStateFor(profile, p) ?? 'pending';
              const gone = removed.has(p.uid);
              return (
                <div className="reqrow" key={p.uid} style={gone ? { opacity: 0.5 } : undefined}>
                  <div className="reqinfo">
                    <b>{p.name}</b>
                    <span>{[p.facility, p.city].filter(Boolean).join(', ') || p.email}</span>
                  </div>
                  <span className={`pill ${state}`}>{STATE_LABEL[state]}</span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={() =>
                      setRemoved((cur) => {
                        const next = new Set(cur);
                        if (next.has(p.uid)) next.delete(p.uid);
                        else next.add(p.uid);
                        return next;
                      })
                    }
                  >
                    {gone ? 'Undo' : state === 'approved' ? 'Leave team' : 'Withdraw'}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="form-group" style={{ marginTop: 12 }}>
          <label htmlFor="manage-pis-add">Ask another Principal Investigator</label>
          <PiPicker
            id="manage-pis-add"
            value={added}
            onChange={setAdded}
            exclude={[profile.uid, ...current.map((p) => p.uid)]}
          />
          {current.some((p) => memberStateFor(profile, p) === 'rejected' && !removed.has(p.uid)) && (
            <span className="field-hint">Saving also re-sends your request to any PI listed as “not approved”.</span>
          )}
        </div>

        <div className="claim-actions" style={{ marginTop: 18 }}>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={save}
              disabled={busy || allPis === null || (!dirty && !current.some((p) => memberStateFor(profile, p) === 'rejected'))}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
