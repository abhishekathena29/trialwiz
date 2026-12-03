import { signOut, type User } from 'firebase/auth';
import { useEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CANCERS } from '../../data/cancerTaxonomy';
import { auth } from '../../firebase';
import { useClosedTrials } from '../../hooks/useClosedTrials';
import { useTrialCatalogue } from '../../hooks/useTrialCatalogue';
import { ChangePasswordModal } from '../../components/ChangePasswordModal';
import { weakPasswordThisSession } from '../../utils/passwordPolicy';
import { EditAccountModal } from '../../components/EditAccountModal';
import { MergeRequestModal } from './MergeRequestModal';
import { ManagePisModal } from './ManagePisModal';
import { useTeamPis } from '../../hooks/useTeamPis';
import { addSiteToTrial, removeAddedSite, subscribeAddedSites, updateAddedSite } from '../../services/addedSites';
import { reopenTrial } from '../../services/closedTrials';
import { subscribeHospitalPis } from '../../services/piAuthorization';
import { subscribeTeamForPi, subscribeUserContact } from '../../services/profiles';
import { decideTeamMember, subscribePiTeamApprovals } from '../../services/teamApprovals';
import { claimMatchesSite, subscribeAllClaims, subscribeMyPrivateContacts, takeOverClaim } from '../../services/trialClaims';
import { memberStateFor, requestedPiNames, teamPiUidsOf } from '../../utils/team';
import {
  ROLE_LABEL,
  accountLabel,
  type AddedSite,
  type ClaimPrivateContact,
  type SubmittedTrial,
  type ClosedTrial,
  type TeamApproval,
  type TrialClaim,
  type UserProfile,
} from '../../types';
import { formatTimestamp, timestampMs } from '../../utils/timestamps';
import { groupByNctId, type GroupedTrial, type TrialLocation } from '../../utils/groupTrials';
import { hospitalMatcher } from '../../utils/hospitalMatch';
import { siteMatchesInvestigator } from '../../utils/piMatch';
import { SiteFormModal } from './SiteFormModal';
import { AddTrialForm } from './AddTrialForm';
import { ClaimTrialModal } from './ClaimTrialModal';
import { CloseTrialModal } from './CloseTrialModal';
import { HospitalPisSection } from './HospitalPisSection';
import { MySubmittedTrials } from './MySubmittedTrials';
import { PortalHeader } from './PortalHeader';
import './Portal.css';

function RequestRow({
  coordinator,
  onApprove,
  onReject,
  busy,
}: {
  coordinator: UserProfile;
  onApprove: () => void;
  onReject: () => void;
  busy: boolean;
}) {
  return (
    <div className="reqrow">
      <div className="reqinfo">
        <b>
          {coordinator.name} <span className="pill">{accountLabel(coordinator)}</span>
        </b>
        <span>
          {coordinator.email} · {coordinator.facility}, {coordinator.city}
          {coordinator.specialization && ` · ${coordinator.specialization}`}
        </span>
      </div>
      <div className="reqactions">
        <button className="btn primary" onClick={onApprove} disabled={busy}>
          Approve
        </button>
        <button className="btn" onClick={onReject} disabled={busy}>
          Reject
        </button>
      </div>
    </div>
  );
}

/** Location + registered hospital + published contact details for one claim. Personal
 * (non-public) phone/email only appear for the claim's owner, tagged as such. */
function ClaimDetails({
  claim,
  isMine,
  teamLabel,
  privateContact,
}: {
  claim: TrialClaim;
  isMine: boolean;
  /** Set when a teammate made the claim, e.g. "your Principal Investigator". */
  teamLabel?: string;
  privateContact?: ClaimPrivateContact;
}) {
  const personalPhone = isMine && claim.phoneVisibility === 'personal' ? privateContact?.contactPhone : undefined;
  const personalEmail = isMine && claim.emailVisibility === 'personal' ? privateContact?.contactEmail : undefined;
  return (
    <div className="claim-status-box verified">
      <div className="claim-status-header">
        <span className="verified-icon">🛡️</span>
        <b>
          {isMine
            ? 'Claimed by You (Principal Investigator / Study Team)'
            : `Claimed by ${claim.claimedByName} (${claim.claimedByTitle ?? ROLE_LABEL[claim.claimedByRole] ?? claim.claimedByRole})`}
        </b>
        {teamLabel && <span className="pill approved">{teamLabel}</span>}
      </div>
      <div className="claim-contact-details">
        <span>
          📍 Location: <b>{[claim.facility, claim.city, claim.state].filter(Boolean).join(', ')}</b>
        </span>
        {claim.hospitalName && (
          <span>
            🏥 Hospital: <b>{claim.hospitalName}</b>
          </span>
        )}
      </div>
      <div className="claim-contact-details">
        {claim.contactName && <span>👤 {claim.contactName}</span>}
        {claim.contactPhone && (
          <span>
            📞 Direct Phone: <a href={`tel:${claim.contactPhone}`}>{claim.contactPhone}</a>
          </span>
        )}
        {personalPhone && (
          <span>
            📞 Phone: <a href={`tel:${personalPhone}`}>{personalPhone}</a>
            <span className="personal-tag">Personal</span>
          </span>
        )}
        {claim.contactEmail && (
          <span>
            ✉️ Email: <a href={`mailto:${claim.contactEmail}`}>{claim.contactEmail}</a>
          </span>
        )}
        {personalEmail && (
          <span>
            ✉️ Email: <a href={`mailto:${personalEmail}`}>{personalEmail}</a>
            <span className="personal-tag">Personal</span>
          </span>
        )}
        {claim.department && <span>🏢 {claim.department}</span>}
      </div>
      {claim.notes && (
        <div className="claim-notes-preview">
          <b>Screening Notes:</b> {claim.notes}
        </div>
      )}
      {claim.updatedByName && claim.updatedByName !== claim.claimedByName && (
        <div className="sup">Contact details last updated by {claim.updatedByName}</div>
      )}
    </div>
  );
}

type ClaimTarget = { trial: GroupedTrial; claim?: TrialClaim; defaultSiteKey?: string };

type TabKey = 'my-trials' | 'hospital-trials' | 'claimed-trials' | 'closed-trials' | 'coordinators' | 'hospital-pis' | 'add-trial';
type ClaimFilter = 'all' | 'unclaimed' | 'team' | 'mine';
type SiteEdit = { mode: 'add'; study: GroupedTrial } | { mode: 'edit'; site: AddedSite };

function roleBadge(p: UserProfile): string {
  if (p.role === 'doctor') return p.piTitle === 'trialDoctor' ? '🩺 Trial Team Doctor' : '🩺 Principal Investigator';
  return '📋 Clinical Research Coordinator';
}

interface DashboardProps {
  user: User;
  profile: UserProfile;
  /** Admin "View as": render exactly what this user sees, but block every action. */
  readOnly?: boolean;
  /** Replaces the header's sign-out pill (View as shows an "exit" link instead). */
  headerRight?: ReactNode;
}

export function DoctorDashboard({ user, profile, readOnly = false, headerRight }: DashboardProps) {
  /** A Principal Investigator or Trial Team Doctor (role 'doctor'). */
  const isDoctor = profile.role === 'doctor';
  /** The PIs whose team this user is on — themselves if a PI, every PI that approved them if a
   * coordinator (a coordinator can work for several consultants). */
  const myTeamPis = useMemo(() => new Set(teamPiUidsOf(profile)), [profile]);
  /** Profiles of the PIs a coordinator works under. */
  const myPis = useTeamPis(profile);
  const [managePisOpen, setManagePisOpen] = useState(false);
  const { rows: allTrials, loading: trialsLoading } = useTrialCatalogue();
  const [claims, setClaims] = useState<TrialClaim[]>([]);
  const [coordinators, setCoordinators] = useState<UserProfile[]>([]);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  // Tabs
  // Opens on the PI's own trials — no searching needed to see what's already listed.
  const [activeTab, setActiveTab] = useState<TabKey>('my-trials');

  // Hospital filter state (initialized to profile.facility)
  const initialHospital = profile.facility || '';
  const [hospitalQuery, setHospitalQuery] = useState(initialHospital);
  const [cancerFilter, setCancerFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>('all');
  const [siteEdit, setSiteEdit] = useState<SiteEdit | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwReminderDismissed, setPwReminderDismissed] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [flashMsg, setFlashMsg] = useState<string | null>(null);
  const [addedSites, setAddedSites] = useState<AddedSite[]>([]);
  const [teamLog, setTeamLog] = useState<TeamApproval[]>([]);
  useEffect(() => subscribeAddedSites(setAddedSites), []);
  useEffect(() => {
    if (isDoctor) return subscribePiTeamApprovals(user.uid, setTeamLog);
  }, [isDoctor, user.uid]);
  const addedByKey = useMemo(() => new Map(addedSites.map((a) => [a.key, a])), [addedSites]);
  const sortedTeamLog = useMemo(
    () => [...teamLog].sort((a, b) => (timestampMs(b.decidedAt) ?? 0) - (timestampMs(a.decidedAt) ?? 0)),
    [teamLog],
  );

  /** Read-only view: swallow clicks on buttons and form submits; links, inputs and selects still work. */
  function blockAction(e: SyntheticEvent) {
    const el = e.target as HTMLElement;
    if (e.type === 'submit' || el.closest('button')) {
      e.preventDefault();
      e.stopPropagation();
      flash('Read-only view — actions are disabled while viewing as this user.');
    }
  }

  function flash(message: string) {
    setFlashMsg(message);
    setTimeout(() => setFlashMsg(null), 6000);
  }

  // Modal for claiming
  const [claimTarget, setClaimTarget] = useState<ClaimTarget | null>(null);
  const [closeTarget, setCloseTarget] = useState<TrialClaim | null>(null);
  const [privateContacts, setPrivateContacts] = useState<ClaimPrivateContact[]>([]);
  const [myPublicPhone, setMyPublicPhone] = useState('');
  const closedTrials = useClosedTrials();

  useEffect(() => subscribeMyPrivateContacts(user.uid, setPrivateContacts), [user.uid]);

  // Other PIs at this PI's hospital — they can authorize the pending ones.
  const [hospitalPis, setHospitalPis] = useState<UserProfile[]>([]);
  useEffect(() => {
    if (isDoctor) return subscribeHospitalPis(profile.facility ?? '', setHospitalPis);
  }, [isDoctor, profile.facility]);
  const pendingHospitalPis = hospitalPis.filter((p) => p.uid !== user.uid && p.status === 'pending').length;
  // Only the public number is offered for trial contacts — the private one never goes public.
  useEffect(() => subscribeUserContact(user.uid, (c) => setMyPublicPhone(c?.publicPhone ?? '')), [user.uid]);

  const privateByClaim = useMemo(() => new Map(privateContacts.map((p) => [p.claimId, p])), [privateContacts]);
  const closedClaimIds = useMemo(() => new Set(closedTrials.map((c) => c.claimId)), [closedTrials]);

  // Subscriptions
  // Coordinators and trial team doctors who named this PI.
  useEffect(() => {
    if (isDoctor) {
      return subscribeTeamForPi({ uid: user.uid, email: profile.email }, setCoordinators);
    }
  }, [isDoctor, user.uid, profile.email]);

  useEffect(() => {
    return subscribeAllClaims(setClaims);
  }, []);

  // Split by *this* PI's decision — a coordinator approved by another consultant is still pending here.
  const { pendingCoordinators, approvedCoordinators, rejectedCoordinators } = useMemo(() => {
    const me = { uid: user.uid, email: profile.email };
    const by = (state: string) => coordinators.filter((c) => memberStateFor(c, me) === state);
    return { pendingCoordinators: by('pending'), approvedCoordinators: by('approved'), rejectedCoordinators: by('rejected') };
  }, [coordinators, user.uid, profile.email]);

  // Every study with all of its sites — the claim modal lets the PI pick any of them.
  const groupsById = useMemo(() => new Map(groupByNctId(allTrials).map((g) => [g.nctId, g])), [allTrials]);

  // Saved phone numbers across existing claims and profile
  const savedPhones = useMemo(() => {
    const phones = new Set<string>();
    if (myPublicPhone) phones.add(myPublicPhone);
    for (const c of claims) {
      if (c.claimedByUid === user.uid && c.contactPhone) {
        phones.add(c.contactPhone);
      }
    }
    for (const p of privateContacts) {
      if (p.contactPhone) phones.add(p.contactPhone);
    }
    return Array.from(phones);
  }, [claims, user.uid, myPublicPhone, privateContacts]);

  /** A claim made by this user's trial team: their PI, or anyone working under the same PI.
   * Older claims have no `teamPiUid`, so the PI's own claims and their approved members' claims
   * are also recognised by who made them. */
  const isTeamClaim = useMemo(() => {
    const memberUids = new Set(approvedCoordinators.map((c) => c.uid));
    return (c: TrialClaim) =>
      c.claimedByUid !== user.uid &&
      ((Boolean(c.teamPiUid) && myTeamPis.has(c.teamPiUid!)) || myTeamPis.has(c.claimedByUid) || memberUids.has(c.claimedByUid));
  }, [approvedCoordinators, myTeamPis, user.uid]);

  function teamLabelFor(c: TrialClaim): string | undefined {
    if (!isTeamClaim(c)) return undefined;
    if (myTeamPis.has(c.claimedByUid)) return 'Your Principal Investigator';
    return 'Your trial team';
  }

  /** The PIs whose trials "My Trials" shows: this user, or — for a coordinator — every PI they work
   * under (falls back to the PI named at sign-up while their profiles load). */
  const teamPiList = useMemo(
    () =>
      isDoctor
        ? [{ name: profile.name, email: profile.email, otherEmails: profile.mergedEmails }]
        : myPis.length
          ? myPis.map((p) => ({ name: p.name, email: p.email, otherEmails: p.mergedEmails }))
          : [{ name: profile.requestedDoctorName, email: profile.requestedDoctorEmail }],
    [isDoctor, profile.name, profile.email, profile.mergedEmails, profile.requestedDoctorName, profile.requestedDoctorEmail, myPis],
  );
  const teamPiLabel = isDoctor ? 'you' : teamPiList.map((p) => p.name).filter(Boolean).join(' & ') || 'your Principal Investigator';

  // "My Trials": every live trial site that is the team's — listed under the PI in the registry
  // (site contact name or email), claimed by the team, or submitted by the team.
  const myTrials = useMemo(() => {
    const why = new Map<string, Set<string>>();
    const rows = allTrials.filter((r) => {
      const reasons: string[] = [];
      for (const pi of teamPiList) {
        const m = siteMatchesInvestigator(r, pi);
        if (!m) continue;
        const who = isDoctor ? 'you' : pi.name || 'your PI';
        reasons.push(m === 'email' ? `Registry contact email is ${isDoctor ? 'yours' : `${who}'s`}` : `Registry lists ${who} as site investigator`);
      }
      const claim = claims.find((c) => claimMatchesSite(c, r.nctId, r));
      if (claim && (claim.claimedByUid === user.uid || isTeamClaim(claim))) reasons.push('Claimed by your team');
      const sub = r as Partial<SubmittedTrial>;
      if (
        r.nctId.startsWith('TW-') &&
        (sub.submittedBy === user.uid || [sub.teamPiUid, sub.doctorUid, sub.submittedBy].some((x) => x && myTeamPis.has(x)))
      )
        reasons.push('Submitted by your team');
      if (!reasons.length) return false;
      const set = why.get(r.nctId) ?? new Set<string>();
      reasons.forEach((x) => set.add(x));
      why.set(r.nctId, set);
      return true;
    });
    return { trials: groupByNctId(rows), why };
  }, [allTrials, teamPiList, isDoctor, claims, user.uid, isTeamClaim, myTeamPis]);

  // Site rows at the hospital typed in the filter. Every distinctive word must match the site (or
  // its acronym), so "AIIMS" no longer pulls in Tata Memorial etc. — see hospitalMatcher.
  const hospitalFilteredTrials = useMemo(() => {
    const m = hospitalMatcher(hospitalQuery);
    if (m.empty) return allTrials;
    return allTrials.filter((t) => m.matches(t.facility, t.city, t.state));
  }, [allTrials, hospitalQuery]);

  // One card per NCT ID, same as the public Trial Finder — sites are only the matching ones.
  const hospitalTrials = useMemo(() => groupByNctId(hospitalFilteredTrials), [hospitalFilteredTrials]);

  // Search, cancer type and claim-status filters within the hospital's trials. The search also
  // covers each site's investigator / contact name, so a trial registered under a doctor who has
  // no TrialWiz account yet can still be found by their name.
  const visibleTrials = useMemo(() => {
    return hospitalTrials.filter((t) => {
      if (cancerFilter !== 'all' && t.cancerType !== cancerFilter) return false;
      if (searchQuery.trim()) {
        const sq = searchQuery.trim().toLowerCase();
        const hay = `${t.nctId} ${t.briefTitle} ${t.cancerType} ${t.phases.join(' ')} ${t.sites
          .map((x) => `${x.facility} ${x.contactName ?? ''}`)
          .join(' ')} ${claims
          .filter((c) => c.nctId === t.nctId)
          .map((c) => `${c.claimedByName} ${c.contactName}`)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(sq)) return false;
      }
      if (claimFilter !== 'all') {
        const siteClaims = t.sites.map((x) => claims.find((c) => claimMatchesSite(c, t.nctId, x)));
        if (claimFilter === 'unclaimed' && !siteClaims.some((c) => !c)) return false;
        if (claimFilter === 'mine' && !siteClaims.some((c) => c?.claimedByUid === user.uid)) return false;
        if (claimFilter === 'team' && !siteClaims.some((c) => c && (c.claimedByUid === user.uid || isTeamClaim(c))))
          return false;
      }
      return true;
    });
  }, [hospitalTrials, cancerFilter, searchQuery, claimFilter, claims, user.uid, isTeamClaim]);

  // Claims made by this user, by their trial team (e.g. a trial team doctor sees everything their
  // PI already claimed, without claiming it again), or by others at the same hospital — per NCT ID.
  const myClaimsByNct = useMemo(() => {
    const myHospital = (profile.facility ?? '').trim().toLowerCase();
    const map = new Map<string, TrialClaim[]>();
    for (const c of claims) {
      if (closedClaimIds.has(c.id)) continue; // closed sites live in the repository tab
      const sameHospital = myHospital && (c.hospitalName ?? '').trim().toLowerCase() === myHospital;
      if (c.claimedByUid !== user.uid && !sameHospital && !isTeamClaim(c)) continue;
      map.set(c.nctId, [...(map.get(c.nctId) ?? []), c]);
    }
    return map;
  }, [claims, user.uid, profile.facility, closedClaimIds, isTeamClaim]);

  // Closed sites this user should see: ones they closed, claimed, or at their hospital.
  const myClosedTrials = useMemo(() => {
    const myHospital = (profile.facility ?? '').trim().toLowerCase();
    const myClaimIds = new Set(claims.filter((c) => c.claimedByUid === user.uid).map((c) => c.id));
    return closedTrials.filter(
      (c) =>
        c.closedByUid === user.uid ||
        myClaimIds.has(c.claimId) ||
        (Boolean(c.teamPiUid) && myTeamPis.has(c.teamPiUid!)) ||
        (myHospital && (c.hospitalName ?? '').trim().toLowerCase() === myHospital),
    );
  }, [closedTrials, claims, user.uid, profile.facility, myTeamPis]);

  /** Who may close a claimed site (firestore.rules mirror this): the claimant, anyone on the
   * claiming PI's team — the PI and every coordinator under them, so a replacement coordinator can
   * close a departed colleague's trial — and, for a PI, any claim at their hospital. */
  function canClose(claim: TrialClaim): boolean {
    if (claim.claimedByUid === user.uid || isTeamClaim(claim)) return true;
    if (!isDoctor) return false;
    const myHospital = (profile.facility ?? '').trim().toLowerCase();
    return Boolean(myHospital) && (claim.hospitalName ?? '').trim().toLowerCase() === myHospital;
  }

  /** Reopen: whoever closed it, or anyone on that site's team. */
  function canReopen(c: ClosedTrial): boolean {
    return c.closedByUid === user.uid || (Boolean(c.teamPiUid) && myTeamPis.has(c.teamPiUid!));
  }

  async function handleTakeOver(claim: TrialClaim) {
    if (
      !window.confirm(
        `Take over this claim from ${claim.claimedByName}?\n\nYou become its owner and contact for ${claim.nctId} at ${claim.facility}. Use this when they have left or handed the trial over to you. It stays with your Principal Investigator's team.`,
      )
    )
      return;
    try {
      await takeOverClaim(claim, {
        claimedByUid: user.uid,
        claimedByName: profile.name,
        claimedByEmail: profile.email,
        claimedByRole: profile.role === 'doctor' ? 'doctor' : 'coordinator',
        claimedByTitle: accountLabel(profile),
      });
      flash(`You now own the claim on ${claim.nctId} — update its contact details if needed.`);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not take over the claim.');
    }
  }

  async function handleReopen(c: ClosedTrial) {
    if (!window.confirm(`Reopen ${c.nctId} at ${c.facility}? It will appear in the active trial lists again.`)) return;
    try {
      await reopenTrial(c, { uid: user.uid, email: profile.email, name: profile.name });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Failed to reopen the trial.');
    }
  }

  function renderClaimActions(claim: TrialClaim, primaryLabel: string) {
    const mine = claim.claimedByUid === user.uid;
    const team = isTeamClaim(claim);
    if (!mine && !team && !canClose(claim)) return null;
    return (
      <div className="pi-trial-actions">
        {mine && (
          <button className="btn" onClick={() => openExistingClaim(claim)} title="Edit contact phone/email and their visibility">
            {primaryLabel}
          </button>
        )}
        {!mine && team && (
          <button
            className="btn"
            onClick={() => openExistingClaim(claim)}
            title="Update this team claim's public contact details"
          >
            ✏️ Edit Team Claim Contact
          </button>
        )}
        {!mine && team && (
          <button
            className="btn"
            onClick={() => handleTakeOver(claim)}
            title="The person who claimed this has left or handed it to you — make yourself its owner"
          >
            👤 Take over claim
          </button>
        )}
        {canClose(claim) && (
          <button className="btn-danger" onClick={() => setCloseTarget(claim)} title="Mark this trial as closed at this site">
            Close trial
          </button>
        )}
      </div>
    );
  }

  function getSiteClaim(nctId: string, site: TrialLocation): TrialClaim | undefined {
    return claims.find((c) => claimMatchesSite(c, nctId, site));
  }

  /** Full study for the modal; falls back to the claim's stored location if the study left the feed. */
  function studyFor(nctId: string, fallback?: TrialClaim): GroupedTrial | undefined {
    const g = groupsById.get(nctId);
    if (g || !fallback) return g;
    return {
      key: nctId,
      nctId,
      briefTitle: fallback.briefTitle ?? nctId,
      conditions: [],
      cancerType: fallback.cancerType ?? '',
      overallStatus: '',
      phases: [],
      metastatic: 'unspecified',
      lineOfTherapy: 'unspecified',
      sites: [],
    };
  }

  function openNewClaim(trial: GroupedTrial) {
    const full = studyFor(trial.nctId);
    if (!full) return;
    // Preselect the first unclaimed site at the PI's hospital.
    const preferred = trial.sites.find((x) => !getSiteClaim(trial.nctId, x));
    setClaimTarget({ trial: full, defaultSiteKey: preferred?.key });
  }

  function openExistingClaim(claim: TrialClaim) {
    const full = studyFor(claim.nctId, claim);
    if (full) setClaimTarget({ trial: full, claim });
  }

  // "Claim" on the public Trial Finder links here as /portal?claim=<id>: open that trial's claim
  // form (or its existing claim) once the catalogue has loaded.
  const [params, setParams] = useSearchParams();
  const deepLinkDone = useRef(false);
  useEffect(() => {
    const wanted = params.get('claim');
    if (!wanted || readOnly || deepLinkDone.current || trialsLoading) return;
    deepLinkDone.current = true;
    const study = groupsById.get(wanted);
    void Promise.resolve().then(() => {
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.delete('claim');
        return next;
      }, { replace: true });
      if (!study) {
        flash(`Trial ${wanted} isn't in the active catalogue any more (closed or no longer recruiting).`);
        return;
      }
      setActiveTab('hospital-trials');
      setSearchQuery(wanted);
      setHospitalQuery('');
      const mine = claims.find((c) => c.nctId === wanted && (c.claimedByUid === user.uid || isTeamClaim(c)));
      if (mine) openExistingClaim(mine);
      else openNewClaim(study);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot on first load
  }, [params, trialsLoading, groupsById]);

  async function decide(c: UserProfile, decision: 'approved' | 'rejected' | 'revoked') {
    if (
      decision === 'revoked' &&
      !window.confirm(
        `Revoke ${c.name}'s access to your trial team?\n\nThey can no longer claim, edit or close your team's trials. Claims they made stay with your team — you and your other coordinators can still manage and close them.`,
      )
    )
      return;
    setBusyUid(c.uid);
    try {
      await decideTeamMember(c, decision, profile);
      flash(
        `${c.name} ${decision === 'approved' ? 'approved' : decision === 'revoked' ? 'removed from your team' : 'rejected'} — recorded in your team approval log.`,
      );
    } catch (e) {
      console.error('[TrialWiz] team decision failed:', e);
      window.alert(e instanceof Error ? e.message : 'Failed to save the decision.');
    } finally {
      setBusyUid(null);
    }
  }
  const handleApprove = (c: UserProfile) => decide(c, 'approved');
  const handleReject = (c: UserProfile) => decide(c, 'rejected');
  const handleRevoke = (c: UserProfile) => decide(c, 'revoked');

  /** Added locations: whoever added it, or anyone on the same PI's team, may change it. */
  function canEditAddedSite(a: AddedSite): boolean {
    return a.addedByUid === user.uid || (Boolean(a.teamPiUid) && myTeamPis.has(a.teamPiUid!)) || myTeamPis.has(a.addedByUid);
  }

  async function handleRemoveAddedSite(a: AddedSite) {
    if (!window.confirm(`Remove the location "${a.facility}, ${a.city}" from ${a.nctId}?`)) return;
    try {
      await removeAddedSite(a.id);
      flash(`Removed ${a.facility} from ${a.nctId}.`);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Failed to remove the location.');
    }
  }

  /** One study card — shared by "My Trials" and "Hospital Clinical Trials". `why` explains, on the
   * My Trials tab, how the trial was matched to this PI. */
  function renderTrialCard(trial: GroupedTrial, why?: string) {
    const siteClaims = trial.sites.map((site) => ({ site, claim: getSiteClaim(trial.nctId, site) }));
    const anyClaimed = siteClaims.some((x) => x.claim);
    const totalSites = groupsById.get(trial.nctId)?.sites.length ?? trial.sites.length;
    const study = groupsById.get(trial.nctId);
    const hasUnclaimedSite = (study?.sites ?? trial.sites).some((x) => !getSiteClaim(trial.nctId, x));

    return (
      <div key={trial.key} className={`pi-trial-card ${anyClaimed ? 'claimed' : ''}`}>
        <div className="pi-trial-top">
          <div className="pi-trial-pills">
            <span className="pill on">✓ {trial.overallStatus}</span>
            {trial.phases.map((p) => (
              <span className="pill" key={p}>
                {p}
              </span>
            ))}
            <span className="pill" style={{ background: 'var(--wash)', color: 'var(--brand-d)' }}>
              {trial.cancerType}
            </span>
          </div>
          <span className="src">{trial.nctId}</span>
        </div>

        <h3 className="pi-trial-title">{trial.briefTitle}</h3>
        {why && <div className="my-trial-why">⭐ {why}</div>}

        {totalSites > 1 && (
          <div className="sup" style={{ marginBottom: 6 }}>
            Runs at {totalSites} locations in India
            {trial.sites.length < totalSites ? ` · ${trial.sites.length} matching your hospital` : ''}
          </div>
        )}

        {siteClaims.map(({ site, claim }) => {
          const added = addedByKey.get(site.key);
          return (
          <div key={site.key}>
            <div className="pi-trial-site">
              <b>📍 {site.facility}</b>
              {site.city && <span> · {site.city}</span>}
              {site.state && <span>, {site.state}</span>}
              {added && (
                <span className="sup">
                  {' '}
                  · location added by {added.addedByName}
                  {canEditAddedSite(added) && (
                    <>
                      {' · '}
                      <button className="linkbtn" type="button" onClick={() => setSiteEdit({ mode: 'edit', site: added })}>
                        Edit location
                      </button>
                      {!claim && (
                        <>
                          {' · '}
                          <button className="linkbtn" type="button" onClick={() => handleRemoveAddedSite(added)}>
                            Remove
                          </button>
                        </>
                      )}
                    </>
                  )}
                </span>
              )}
            </div>
            {claim ? (
              <>
                <ClaimDetails
                  claim={claim}
                  isMine={claim.claimedByUid === user.uid}
                  teamLabel={teamLabelFor(claim)}
                  privateContact={privateByClaim.get(claim.id)}
                />
                {renderClaimActions(claim, '✏️ Edit Claim Contact Info')}
              </>
            ) : (
              <>
                <div className="claim-status-box unclaimed">
                  <div className="unclaimed-text">
                    <b>Unclaimed at this location:</b> Claim this trial to publish your direct contact
                    number and verify Principal Investigator study leadership for referring oncologists.
                  </div>
                </div>
                {(site.contactPhone || site.contactName) && (
                  <div className="pi-registry-contact">
                    <span className="sup">{added ? 'Location contact:' : 'Registry default contact:'}</span>{' '}
                    {site.contactName && <span>{site.contactName}{site.contactPhone ? ' · ' : ''}</span>}
                    {site.contactPhone && <span>📞 {site.contactPhone}</span>}
                  </div>
                )}
              </>
            )}
          </div>
          );
        })}

        {/* Actions */}
        <div className="pi-trial-actions">
          {hasUnclaimedSite && (
            <button
              className="btn primary"
              onClick={() => openNewClaim(trial)}
              title="Choose a location for this trial and add direct contact details"
            >
              🛡️ Claim this Trial
            </button>
          )}
          {study && (
            <button
              className="btn"
              onClick={() => setSiteEdit({ mode: 'add', study })}
              title="This trial runs at a location that's missing or listed wrongly — add the correct one"
            >
              ➕ Add a Location
            </button>
          )}
          {!trial.nctId.startsWith('TW-') && (
            <a
              className="btn"
              href={trial.registryUrl || `https://clinicaltrials.gov/study/${trial.nctId}`}
              target="_blank"
              rel="noopener"
            >
              View Registry Record ↗
            </a>
          )}
        </div>
      </div>
    );
  }

    return (
    <div className="tw-admin">
      <PortalHeader
        right={
          headerRight ?? (
            <span className="lockpill" onClick={() => auth && signOut(auth)}>
              {user.email} · sign out
            </span>
          )
        }
      />

      <div className="wrap">
        {/* Welcome Header Banner */}
        <div className="pi-welcome-card">
          <div className="pi-header-content">
            <div className="pi-badge">
              <span>{roleBadge(profile)}</span>
            </div>
            <h1>{profile.name}</h1>
            <p className="pi-hospital-line">
              Affiliation: <b>{profile.facility || 'Hospital not set'}</b>
              {profile.city && <span> · {profile.city}</span>}
              {profile.state && <span>, {profile.state}</span>}
            </p>
            {!isDoctor && (
              <p className="pi-hospital-line">
                {myPis.length > 1 ? 'Principal Investigators' : 'Principal Investigator'}:{' '}
                <b>{myPis.length ? myPis.map((p) => p.name).join(', ') : profile.requestedDoctorName || requestedPiNames(profile)}</b>
              </p>
            )}
            {!readOnly && <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button className="btn" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setEditProfileOpen(true)}>
                ✏️ Edit my profile
              </button>
              <button className="btn" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setPwOpen(true)}>
                🔑 Change password
              </button>
              {!isDoctor && (
                <button
                  className="btn"
                  style={{ fontSize: 12, padding: '4px 10px' }}
                  onClick={() => setManagePisOpen(true)}
                  title="Work with more than one consultant? Ask each of them to approve you."
                >
                  👥 My Principal Investigators
                </button>
              )}
              <button
                className="btn"
                style={{ fontSize: 12, padding: '4px 10px' }}
                onClick={() => setMergeOpen(true)}
                title="Registered twice with different emails? Merge the other account into this one."
              >
                ⇄ Merge another account
              </button>
            </div>}
          </div>
          <div className="pi-kpi-group">
            <div className="pi-kpi-item clickable" onClick={() => setActiveTab('my-trials')}>
              <span className="pi-kpi-num">{trialsLoading ? '…' : myTrials.trials.length}</span>
              <span className="pi-kpi-lbl">{isDoctor ? 'Your Trials' : 'Team Trials'}</span>
            </div>
            <div className="pi-kpi-item">
              <span className="pi-kpi-num">{hospitalTrials.length}</span>
              <span className="pi-kpi-lbl">Trials at Hospital</span>
            </div>
            <div className="pi-kpi-item">
              <span className="pi-kpi-num">{myClaimsByNct.size}</span>
              <span className="pi-kpi-lbl">Claimed Studies</span>
            </div>
            {isDoctor && (
              <div className="pi-kpi-item">
                <span className="pi-kpi-num">{approvedCoordinators.length}</span>
                <span className="pi-kpi-lbl">Trial Team</span>
              </div>
            )}
          </div>
        </div>

        {!readOnly && !pwReminderDismissed && (profile.mustChangePassword || weakPasswordThisSession(user.uid)) && (
          <div className="note" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 220 }}>
              🔑 <b>You’re using a shared starting password</b> (such as 123456). We recommend choosing your own — you can do
              it any time from <i>Edit my profile</i>.
            </span>
            <button className="btn primary" onClick={() => setPwOpen(true)}>
              Change password
            </button>
            <button className="btn" onClick={() => setPwReminderDismissed(true)}>
              Not now
            </button>
          </div>
        )}

        {flashMsg && (
          <div className="note" style={{ background: '#e3f7e9', color: '#16794b', borderColor: '#a3e6b7' }}>
            ✓ {flashMsg}
          </div>
        )}

        {!trialsLoading && myTrials.trials.length === 0 && (
          <div className="no-trials-banner">
            <div className="ntb-icon">⚠️</div>
            <div>
              <b>
                {isDoctor
                  ? 'There are currently NO trials actively recruiting under you or your trial team on TrialWiz.'
                  : `There are currently NO trials actively recruiting under ${teamPiLabel}'s trial team on TrialWiz.`}
              </b>
              <p>
                No registry site lists {isDoctor ? 'you' : teamPiLabel} as its investigator, and your team hasn't claimed or
                added a trial yet. If a trial is running under {isDoctor ? 'you' : 'your PI'}, find it under Hospital Clinical
                Trials and claim it, or add it as a new trial.
              </p>
              <div className="ntb-actions">
                <button className="btn primary" onClick={() => setActiveTab('hospital-trials')}>
                  🏥 Find &amp; claim a trial at my hospital
                </button>
                <button className="btn" onClick={() => setActiveTab('add-trial')}>
                  ➕ Add a new trial
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab Navigation */}
        <div className="portal-tabs">
          <button
            className={`portal-tab ${activeTab === 'my-trials' ? 'active' : ''}`}
            onClick={() => setActiveTab('my-trials')}
          >
            ⭐ {isDoctor ? 'My Trials' : myPis.length > 1 ? 'My PIs\' Trials' : 'My PI\'s Trials'} ({trialsLoading ? '…' : myTrials.trials.length})
          </button>
          <button
            className={`portal-tab ${activeTab === 'hospital-trials' ? 'active' : ''}`}
            onClick={() => setActiveTab('hospital-trials')}
          >
            🏥 Hospital Clinical Trials ({hospitalTrials.length})
          </button>
          <button
            className={`portal-tab ${activeTab === 'claimed-trials' ? 'active' : ''}`}
            onClick={() => setActiveTab('claimed-trials')}
          >
            🛡️ Claimed Trials — You & Team ({myClaimsByNct.size})
          </button>
          <button
            className={`portal-tab ${activeTab === 'closed-trials' ? 'active' : ''}`}
            onClick={() => setActiveTab('closed-trials')}
          >
            🗄 Closed Trials ({myClosedTrials.length})
          </button>
          {isDoctor && (
            <button
              className={`portal-tab ${activeTab === 'coordinators' ? 'active' : ''}`}
              onClick={() => setActiveTab('coordinators')}
            >
              👥 Trial Team & Approvals
              {pendingCoordinators.length > 0 && (
                <span className="tab-pending-badge">{pendingCoordinators.length}</span>
              )}
            </button>
          )}
          {isDoctor && (
            <button
              className={`portal-tab ${activeTab === 'hospital-pis' ? 'active' : ''}`}
              onClick={() => setActiveTab('hospital-pis')}
            >
              🩺 Hospital PIs
              {pendingHospitalPis > 0 && <span className="tab-pending-badge">{pendingHospitalPis}</span>}
            </button>
          )}
          <button
            className={`portal-tab ${activeTab === 'add-trial' ? 'active' : ''}`}
            onClick={() => setActiveTab('add-trial')}
          >
            ➕ Add New Trial
          </button>
        </div>

        {/* MY TRIALS — the PI's own trials, shown first on login */}
        {/* In admin "View as", every button / form inside the tabs is inert (filters and search
            still work) — admin rules would otherwise let those clicks change this user's data. */}
        <div onClickCapture={readOnly ? blockAction : undefined} onSubmitCapture={readOnly ? blockAction : undefined}>
        {activeTab === 'my-trials' && (
          <div className="tab-section">
            <div className="sechead2" style={{ marginTop: 0 }}>
              <h2>{isDoctor ? 'Your trials already on TrialWiz' : `${teamPiLabel}'s trials already on TrialWiz`}</h2>
              <span className="sup">
                Trials where the registry lists {isDoctor ? 'you' : teamPiLabel} as site investigator
                {isDoctor && profile.name ? ` ("${profile.name}")` : ''}, plus trials your team has claimed or submitted. Missing one?
                Find it under Hospital Clinical Trials and claim it.
              </span>
            </div>
            {trialsLoading ? (
              <div className="card full">
                <div className="sup">Syncing clinical trials from ClinicalTrials.gov…</div>
              </div>
            ) : myTrials.trials.length === 0 ? (
              <div className="card full" style={{ textAlign: 'center', padding: '36px 20px' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>🔍</div>
                <b>No actively recruiting trials found under {isDoctor ? 'you' : teamPiLabel} yet.</b>
              </div>
            ) : (
              <div className="trials-listing">
                {myTrials.trials.map((trial) => renderTrialCard(trial, [...(myTrials.why.get(trial.nctId) ?? [])].join(' · ')))}
              </div>
            )}
          </div>
        )}

        {/* TAB 1: HOSPITAL CLINICAL TRIALS */}
        {activeTab === 'hospital-trials' && (
          <div className="tab-section">
            <div className="filter-controls-card">
              <div className="filter-header-row">
                <div>
                  <h2 style={{ fontSize: 16, margin: 0 }}>Active Clinical Trials for Your Hospital</h2>
                  <span className="sup">
                    Matched from ClinicalTrials.gov and investigator submissions in India
                  </span>
                </div>
                {hospitalQuery !== initialHospital && (
                  <button
                    className="btn"
                    onClick={() => setHospitalQuery(initialHospital)}
                    style={{ fontSize: 12, padding: '4px 10px' }}
                  >
                    Reset to "{initialHospital}"
                  </button>
                )}
              </div>

              <div className="filter-inputs-grid">
                <div>
                  <label htmlFor="hosp-filter-input">Filtered Hospital Name:</label>
                  <input
                    id="hosp-filter-input"
                    value={hospitalQuery}
                    onChange={(e) => setHospitalQuery(e.target.value)}
                    placeholder="e.g. Tata Memorial, Apollo, AIIMS..."
                    className="claim-input"
                  />
                </div>
                <div>
                  <label htmlFor="cancer-filter-select">Cancer Type:</label>
                  <select
                    id="cancer-filter-select"
                    value={cancerFilter}
                    onChange={(e) => setCancerFilter(e.target.value)}
                    className="claim-select"
                  >
                    <option value="all">All Cancer Types ({hospitalTrials.length})</option>
                    {CANCERS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="search-trials-input">Search Studies / NCT ID / Investigator:</label>
                  <input
                    id="search-trials-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by title, drug, NCT id, doctor name..."
                    className="claim-input"
                  />
                </div>
                <div>
                  <label htmlFor="claim-filter-select">Claim Status:</label>
                  <select
                    id="claim-filter-select"
                    value={claimFilter}
                    onChange={(e) => setClaimFilter(e.target.value as ClaimFilter)}
                    className="claim-select"
                  >
                    <option value="all">All trials</option>
                    <option value="unclaimed">Has an unclaimed location</option>
                    <option value="team">{isDoctor ? 'Claimed by me or my team' : 'Claimed by my PI or team'}</option>
                    <option value="mine">Claimed by me</option>
                  </select>
                </div>
              </div>
            </div>

            {trialsLoading ? (
              <div className="card full">
                <div className="sup">Syncing clinical trials from ClinicalTrials.gov…</div>
              </div>
            ) : visibleTrials.length === 0 ? (
              <div className="card full" style={{ textAlign: 'center', padding: '40px 20px' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>🔍</div>
                <b>No clinical trials found matching these filters.</b>
                <p className="sup" style={{ margin: '8px auto', maxWidth: 500 }}>
                  Try adjusting the hospital name above to match the exact center name in ClinicalTrials.gov
                  (for example, "Tata Memorial" or "Apollo"), or clear the cancer type filter.
                </p>
                <div style={{ marginTop: 14 }}>
                  <button className="btn" onClick={() => setHospitalQuery('')}>
                    View All Indian Trials ({groupsById.size})
                  </button>
                </div>
              </div>
            ) : (
              <div className="trials-listing">
                {visibleTrials.map((trial) => renderTrialCard(trial))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: MY CLAIMED TRIALS */}
        {activeTab === 'claimed-trials' && (
          <div className="tab-section">
            <div className="sechead2" style={{ marginTop: 0 }}>
              <h2>Trials Claimed by You, Your Trial Team & Your Center</h2>
              <span className="sup">
                {isDoctor
                  ? 'Includes trials claimed by your coordinators and trial team doctors — no need to claim them twice.'
                  : 'Includes every trial your Principal Investigator and teammates have claimed — no need to claim them again.'}
              </span>
            </div>

            {myClaimsByNct.size === 0 ? (
              <div className="card full" style={{ textAlign: 'center', padding: '36px 20px' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>🛡️</div>
                <b>No claimed trials for you or your team yet.</b>
                <p className="sup" style={{ margin: '8px auto', maxWidth: 440 }}>
                  Switch to the "Hospital Clinical Trials" tab to browse recruiting studies at your hospital
                  and claim them to add your direct contact info.
                </p>
                <button
                  className="btn primary"
                  style={{ marginTop: 12 }}
                  onClick={() => setActiveTab('hospital-trials')}
                >
                  Browse Hospital Trials
                </button>
              </div>
            ) : (
              <div className="trials-listing">
                {[...myClaimsByNct.entries()].map(([nctId, nctClaims]) => {
                  const study = groupsById.get(nctId);
                  return (
                    <div key={nctId} className="pi-trial-card claimed">
                      <div className="pi-trial-top">
                        <div className="pi-trial-pills">
                          {study?.overallStatus && <span className="pill on">✓ {study.overallStatus}</span>}
                          <span className="pill" style={{ background: '#e3f7e9', color: '#16794b' }}>
                            ✓ Active Claim{nctClaims.length > 1 ? `s (${nctClaims.length} locations)` : ''}
                          </span>
                          {(study?.cancerType || nctClaims[0].cancerType) && (
                            <span className="pill" style={{ background: 'var(--wash)', color: 'var(--brand-d)' }}>
                              {study?.cancerType || nctClaims[0].cancerType}
                            </span>
                          )}
                        </div>
                        <span className="src">{nctId}</span>
                      </div>
                      <h3 className="pi-trial-title">{study?.briefTitle ?? nctClaims[0].briefTitle ?? nctId}</h3>

                      {nctClaims.map((claim) => (
                        <div key={claim.id}>
                          <ClaimDetails
                            claim={claim}
                            isMine={claim.claimedByUid === user.uid}
                            teamLabel={teamLabelFor(claim)}
                            privateContact={privateByClaim.get(claim.id)}
                          />
                          {renderClaimActions(claim, 'Manage Claim & Contact Info')}
                        </div>
                      ))}

                      <div className="pi-trial-actions">
                        <a
                          className="btn"
                          href={`https://clinicaltrials.gov/study/${nctId}`}
                          target="_blank"
                          rel="noopener"
                        >
                          Registry Record ↗
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* CLOSED TRIALS — the repository */}
        {activeTab === 'closed-trials' && (
          <div className="tab-section">
            <div className="sechead2" style={{ marginTop: 0 }}>
              <h2>Closed Trial Repository</h2>
              <span className="sup">
                {isDoctor
                  ? 'Trials closed at your center — no longer shown in active lists. Reopen one if it was closed by mistake.'
                  : 'Trials closed by you or your trial team — no longer shown in active lists. Anyone on the team can reopen one closed by mistake.'}
              </span>
            </div>
            {myClosedTrials.length === 0 ? (
              <div className="card full" style={{ textAlign: 'center', padding: '36px 20px' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>🗄</div>
                <b>No closed trials yet.</b>
                <p className="sup" style={{ margin: '8px auto', maxWidth: 440 }}>
                  When a trial finishes at your site, use "Close trial" on its claim to move it here — anyone on the trial
                  team can, including for trials claimed by a colleague who has since left.
                </p>
              </div>
            ) : (
              <div className="trials-listing">
                {myClosedTrials.map((c) => (
                  <div key={c.id} className="pi-trial-card">
                    <div className="pi-trial-top">
                      <div className="pi-trial-pills">
                        <span className="pill closed-pill">Closed</span>
                        {c.cancerType && (
                          <span className="pill" style={{ background: 'var(--wash)', color: 'var(--brand-d)' }}>
                            {c.cancerType}
                          </span>
                        )}
                      </div>
                      <span className="src">{c.nctId}</span>
                    </div>
                    <h3 className="pi-trial-title">{c.briefTitle || c.nctId}</h3>
                    <div className="claim-contact-details">
                      <span>
                        📍 <b>{[c.facility, c.city, c.state].filter(Boolean).join(', ')}</b>
                      </span>
                      <span>
                        Closed by <b>{c.closedByName}</b> · {formatTimestamp(c.closedAt)}
                      </span>
                    </div>
                    {c.reason && (
                      <div className="claim-notes-preview">
                        <b>Reason:</b> {c.reason}
                      </div>
                    )}
                    {canReopen(c) && (
                      <div className="pi-trial-actions">
                        <button className="btn" onClick={() => handleReopen(c)}>
                          Reopen trial
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: COORDINATOR APPROVALS (DOCTORS ONLY) */}
        {activeTab === 'hospital-pis' && isDoctor && (
          <div className="tab-section">
            <HospitalPisSection me={profile} hospitalPis={hospitalPis} />
          </div>
        )}

        {activeTab === 'coordinators' && isDoctor && (
          <div className="tab-section">
            <div className="sechead2" style={{ marginTop: 0 }}>
              <h2>Team Requests</h2>
              <span className="sup">Trial coordinators and Trial Team Doctors who asked to join your trial team</span>
            </div>
            <div className="card full">
              {pendingCoordinators.length === 0 ? (
                <div className="sup">No pending requests right now.</div>
              ) : (
                pendingCoordinators.map((c) => (
                  <RequestRow
                    key={c.uid}
                    coordinator={c}
                    onApprove={() => handleApprove(c)}
                    onReject={() => handleReject(c)}
                    busy={busyUid === c.uid}
                  />
                ))
              )}
            </div>

            <div className="sechead2">
              <h2>Your Trial Team</h2>
              <span className="sup">
                They can claim, edit and close your team's trials. Someone left or shouldn't have access any more? Revoke
                them — the trials they claimed stay with your team.
              </span>
            </div>
            <div className="card full">
              {approvedCoordinators.length === 0 ? (
                <div className="sup">
                  None approved yet — approve a request above to let them start submitting trials and managing claims.
                </div>
              ) : (
                approvedCoordinators.map((c) => (
                  <div className="reqrow" key={c.uid}>
                    <div className="reqinfo">
                      <b>
                        {c.name} <span className="pill">{accountLabel(c)}</span>
                      </b>
                      <span>
                        {c.email} · {[c.facility, c.city].filter(Boolean).join(', ')}
                      </span>
                    </div>
                    <span className="pill approved">Approved</span>
                    <button
                      className="btn"
                      style={{ color: 'var(--red)' }}
                      disabled={busyUid === c.uid}
                      onClick={() => handleRevoke(c)}
                      title="Remove their access to your team's trials"
                    >
                      Revoke access
                    </button>
                  </div>
                ))
              )}
            </div>

            {rejectedCoordinators.length > 0 && (
              <>
                <div className="sechead2">
                  <h2>Rejected / Revoked</h2>
                </div>
                <div className="card full">
                  {rejectedCoordinators.map((c) => (
                    <div className="reqrow" key={c.uid}>
                      <div className="reqinfo">
                        <b>
                          {c.name} <span className="pill">{accountLabel(c)}</span>
                        </b>
                        <span>{c.email}</span>
                      </div>
                      <button className="btn" disabled={busyUid === c.uid} onClick={() => handleApprove(c)}>
                        Approve instead
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="sechead2">
              <h2>Team approval log</h2>
              <span className="sup">Every approval and rejection on your team — who decided, and when</span>
            </div>
            <div className="card full">
              {sortedTeamLog.length === 0 ? (
                <div className="sup">No decisions recorded yet. Approvals made from now on are logged here.</div>
              ) : (
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Team member</th>
                        <th>Role</th>
                        <th>Decision</th>
                        <th>By</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedTeamLog.map((h) => (
                        <tr key={h.id}>
                          <td>{formatTimestamp(h.decidedAt)}</td>
                          <td>
                            <b>{h.memberName}</b>
                            <div className="sup">{h.memberEmail}</div>
                          </td>
                          <td>{ROLE_LABEL[h.memberRole] ?? h.memberRole}</td>
                          <td>
                            <span className={`pill ${h.decision === 'revoked' ? 'rejected' : h.decision}`}>
                              {h.decision === 'approved' ? 'Approved' : h.decision === 'revoked' ? 'Revoked' : 'Rejected'}
                            </span>
                          </td>
                          <td>
                            {h.decidedByRole === 'admin' ? 'TrialWiz admin' : h.decidedByName}
                            {h.decidedByUid === user.uid && <span className="sup"> (you)</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: ADD NEW TRIAL */}
        {activeTab === 'add-trial' && (
          <div className="tab-section">
            <AddTrialForm user={user} profile={profile} teamPis={myPis} />
            <MySubmittedTrials uid={user.uid} profile={profile} onFlash={flash} />
          </div>
        )}
        </div>
      </div>

      {/* Claim Trial Modal */}
      {claimTarget && (
        <ClaimTrialModal
          key={`${claimTarget.trial.nctId}__${claimTarget.claim?.id ?? 'new'}`}
          trial={claimTarget.trial}
          profile={profile}
          existingClaim={claimTarget.claim}
          allClaims={claims}
          defaultSiteKey={claimTarget.defaultSiteKey}
          savedPhones={savedPhones}
          defaultPhone={myPublicPhone}
          privateContact={claimTarget.claim ? privateByClaim.get(claimTarget.claim.id) : undefined}
          teamPis={myPis}
          isOpen
          onClose={() => setClaimTarget(null)}
        />
      )}

      {closeTarget && (
        <CloseTrialModal
          closeId={closeTarget.id}
          target={closeTarget}
          actor={{ uid: user.uid, name: profile.name, email: profile.email }}
          onClose={() => setCloseTarget(null)}
          onClosed={flash}
        />
      )}

      {siteEdit?.mode === 'add' && (
        <SiteFormModal
          badge="Add a Location"
          title="Add a trial location"
          subtitle={`${siteEdit.study.nctId} · ${siteEdit.study.briefTitle}`}
          initial={{
            facility: profile.facility ?? '',
            city: profile.city ?? '',
            state: profile.state ?? '',
            contactName: profile.name,
            contactPhone: myPublicPhone,
            contactEmail: profile.email,
          }}
          submitLabel="Add location"
          note="The location appears on the public Trial Finder straight away. You can then claim it to verify it as your site."
          onSubmit={async (f) => {
            await addSiteToTrial(siteEdit.study, f, profile);
            flash(`Added ${f.facility} to ${siteEdit.study.nctId}.`);
          }}
          onClose={() => setSiteEdit(null)}
        />
      )}
      {siteEdit?.mode === 'edit' && (
        <SiteFormModal
          badge="Edit Location"
          title="Edit trial location"
          subtitle={`${siteEdit.site.nctId} · added by ${siteEdit.site.addedByName}`}
          initial={{
            facility: siteEdit.site.facility,
            city: siteEdit.site.city,
            state: siteEdit.site.state,
            contactName: siteEdit.site.contactName,
            contactPhone: siteEdit.site.contactPhone,
            contactEmail: siteEdit.site.contactEmail,
          }}
          submitLabel="Save location"
          note={
            claims.some((c) => c.nctId === siteEdit.site.nctId && claimMatchesSite(c, c.nctId, siteEdit.site))
              ? 'This location is claimed. Renaming it detaches the claim — release the claim first, or just update the contact details.'
              : undefined
          }
          onSubmit={async (f) => {
            await updateAddedSite(siteEdit.site.id, f);
            flash(`Updated the location for ${siteEdit.site.nctId}.`);
          }}
          onClose={() => setSiteEdit(null)}
        />
      )}

      {pwOpen && (
        <ChangePasswordModal
          user={user}
          onClose={() => setPwOpen(false)}
          onChanged={(m) => {
            setPwReminderDismissed(true);
            flash(m);
          }}
        />
      )}

      {mergeOpen && <MergeRequestModal profile={profile} onClose={() => setMergeOpen(false)} onSent={flash} />}

      {managePisOpen && <ManagePisModal profile={profile} onClose={() => setManagePisOpen(false)} onSaved={flash} />}

      {editProfileOpen && (
        <EditAccountModal
          account={profile}
          mode="self"
          onClose={() => setEditProfileOpen(false)}
          onSaved={flash}
          onChangePassword={() => {
            setEditProfileOpen(false);
            setPwOpen(true);
          }}
        />
      )}
    </div>
  );
}
