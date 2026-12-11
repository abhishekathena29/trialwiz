import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { PolicyAudience } from '../../content/privacyConsent';
import { PrivacyPolicyFor } from '../../content/privacyPolicy';
import { PortalHeader } from '../Portal/PortalHeader';
import '../Admin/Admin.css';
import '../Portal/Portal.css';

const TABS: Array<{ key: PolicyAudience; label: string }> = [
  { key: 'individual', label: 'Individuals' },
  { key: 'doctor', label: 'Doctors' },
  { key: 'pi', label: 'Principal Investigators' },
  { key: 'trialDoctor', label: 'Trial Team Doctors' },
  { key: 'coordinator', label: 'Trial coordinators' },
];

/** `/privacy` — the same policy text shown at sign-up, readable any time. `?for=pi` opens a tab. */
export function PrivacyPage() {
  const [params] = useSearchParams();
  const initial = TABS.find((t) => t.key === params.get('for'))?.key ?? 'individual';
  const [audience, setAudience] = useState<PolicyAudience>(initial);

  return (
    <div className="tw-admin">
      <PortalHeader title="TrialWiz · Privacy policy" subtitle="What we collect, who can see it, and your choices" />
      <div className="pp-page">
        <div className="pp-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={audience === t.key}
              className={audience === t.key ? 'on' : ''}
              onClick={() => setAudience(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <PrivacyPolicyFor audience={audience} />
        <p>
          <Link to="/">‹ Back to the Trial Finder</Link>
        </p>
      </div>
    </div>
  );
}
