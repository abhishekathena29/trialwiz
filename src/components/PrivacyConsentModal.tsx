import { useState } from 'react';
import type { PolicyAudience } from '../content/privacyConsent';
import { PrivacyPolicyFor } from '../content/privacyPolicy';

const TITLE: Record<PolicyAudience, string> = {
  individual: 'Privacy policy',
  doctor: 'Privacy policy for doctors',
  pi: 'Privacy policy for Principal Investigators',
  trialDoctor: 'Privacy policy for Trial Team Doctors',
  coordinator: 'Privacy policy for trial coordinators',
};

/**
 * Shown when someone presses "Create account": the policy for the account type they picked. The
 * account is only created once they tick the box and agree; cancelling leaves the form as it was.
 */
export function PrivacyConsentModal({
  audience,
  onAgree,
  onCancel,
}: {
  audience: PolicyAudience;
  onAgree: () => void;
  onCancel: () => void;
}) {
  const [checked, setChecked] = useState(false);

  return (
    <div className="claim-modal-overlay" onClick={onCancel}>
      <div
        className="claim-modal pp-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pp-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="claim-modal-head">
          <div>
            <h2 id="pp-title">{TITLE[audience]}</h2>
            <p className="claim-sub">Please read and agree before we create your account.</p>
          </div>
          <button className="claim-close-btn" onClick={onCancel} type="button" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="pp-scroll" tabIndex={0}>
          <PrivacyPolicyFor audience={audience} />
        </div>

        <label className="checkbox-label pp-agree">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>I have read the privacy policy and agree to TrialWiz collecting and using my data as described.</span>
        </label>

        <div className="claim-actions">
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={!checked} onClick={onAgree}>
              Agree and create account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
