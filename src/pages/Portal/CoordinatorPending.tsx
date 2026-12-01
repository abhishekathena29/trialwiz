import { signOut, type User } from 'firebase/auth';
import { useState } from 'react';
import { auth } from '../../firebase';
import type { UserProfile } from '../../types';
import { requestedPiNames } from '../../utils/team';
import { ManagePisModal } from './ManagePisModal';
import { PortalHeader } from './PortalHeader';
import { SignUpAgain } from './SignUpAgain';
import './Portal.css';

/** A coordinator no PI has approved yet — or whose every PI said no / revoked them. */
export function CoordinatorPending({ user, profile }: { user: User; profile: UserProfile }) {
  const [manageOpen, setManageOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const rejected = profile.status === 'rejected';
  const names = requestedPiNames(profile) || 'your Principal Investigator';

  return (
    <div className="tw-admin">
      <PortalHeader
        right={
          <span className="lockpill" onClick={() => auth && signOut(auth)}>
            {user.email} · sign out
          </span>
        }
      />
      <div className="login-wrap">
        <div className="login-card">
          <h1>{rejected ? 'Request not approved' : 'Waiting for approval'}</h1>
          <p>
            {rejected
              ? `Your request to work under ${names} wasn't approved, or your access was revoked. Ask a different Principal Investigator, or ask again.`
              : `Your coordinator account is saved and waiting for approval from ${names}. As soon as one of them approves you, you can claim, add and close their clinical trials${profile.facility ? ` at ${profile.facility}` : ''}.`}
          </p>
          {msg && <div className="login-ok">{msg}</div>}
          <button className="go" onClick={() => setManageOpen(true)}>
            {rejected ? 'Choose Principal Investigator(s) and ask again' : 'Add or change Principal Investigators'}
          </button>
          {rejected && <SignUpAgain email={profile.email} />}
        </div>
      </div>
      {manageOpen && <ManagePisModal profile={profile} onClose={() => setManageOpen(false)} onSaved={setMsg} />}
    </div>
  );
}
