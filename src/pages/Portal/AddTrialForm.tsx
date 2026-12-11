import type { User } from 'firebase/auth';
import { useState } from 'react';
import { CANCERS, groupOf } from '../../data/cancerTaxonomy';
import { CITIES, matchCity } from '../../data/cities';
import { teamPiUidOf } from '../../services/addedSites';
import { generateSubmittedTrialId, submitTrial } from '../../services/trialSubmissions';
import type { CancerCategory, LineOfTherapy, UserProfile } from '../../types';
import { HospitalInput } from '../../components/HospitalInput';
import './Portal.css';

const STATUS_OPTIONS = ['RECRUITING', 'NOT_YET_RECRUITING', 'ACTIVE_NOT_RECRUITING', 'ENROLLING_BY_INVITATION'];
const PHASE_OPTIONS = ['NA', 'PHASE1', 'PHASE2', 'PHASE3', 'PHASE4'];
const PHASE_LABELS: Record<string, string> = {
  NA: 'N/A',
  PHASE1: 'Phase 1',
  PHASE2: 'Phase 2',
  PHASE3: 'Phase 3',
  PHASE4: 'Phase 4',
};
const METASTATIC_OPTIONS: Array<{ value: 'mentioned' | 'early-stage' | 'unspecified'; label: string }> = [
  { value: 'unspecified', label: 'Unspecified' },
  { value: 'early-stage', label: 'Early-stage' },
  { value: 'mentioned', label: 'Advanced / metastatic' },
];
const CATEGORY_OPTIONS: Array<{ value: CancerCategory; label: string; first: string }> = [
  { value: 'solid', label: 'Medical Oncology/Solid Organs', first: 'Lung cancer' },
  { value: 'blood', label: 'Blood / Haematology', first: 'Leukaemia' },
  { value: 'pediatric', label: 'Pediatric', first: 'Pediatric cancer' },
];

/** CTRI/2024/01/012345 or NCT01234567 — the formats the public registries use. */
function normalizeRegistryNumber(v: string): { value: string; ok: boolean; url?: string } {
  const t = v.trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return { value: '', ok: true };
  if (/^NCT\d{8}$/.test(t)) return { value: t, ok: true, url: `https://clinicaltrials.gov/study/${t}` };
  if (/^CTRI\/\d{4}\/\d{2,3}\/\d{4,7}$/.test(t)) return { value: t, ok: true };
  return { value: v.trim(), ok: false };
}

const LINE_OPTIONS: Array<{ value: LineOfTherapy; label: string }> = [
  { value: 'unspecified', label: 'Unspecified' },
  { value: 'neoadjuvant', label: 'Neoadjuvant' },
  { value: 'adjuvant', label: 'Adjuvant' },
  { value: 'first-line', label: '1st line' },
  { value: 'second-line', label: '2nd line' },
  { value: 'third-line-plus', label: '3rd line+' },
];

export function AddTrialForm({
  user,
  profile,
  teamPis = [],
  onSubmitted,
}: {
  user: User;
  profile: UserProfile;
  /** Coordinators under several PIs choose which PI's trial this is. */
  teamPis?: UserProfile[];
  onSubmitted?: () => void;
}) {
  const [briefTitle, setBriefTitle] = useState('');
  const [registryNumber, setRegistryNumber] = useState('');
  // A trial can recruit across categories (e.g. paediatric + haematology + solid tumours).
  const [categories, setCategories] = useState<CancerCategory[]>(['solid']);
  const [cancerTypes, setCancerTypes] = useState<string[]>(['Lung cancer']);
  const [teamPiChoice, setTeamPiChoice] = useState(teamPis[0]?.uid ?? '');
  const [conditions, setConditions] = useState('');
  const [overallStatus, setOverallStatus] = useState('RECRUITING');
  const [phases, setPhases] = useState<string[]>([]);
  const [facility, setFacility] = useState(profile.facility ?? '');
  const [city, setCity] = useState(profile.city ?? '');
  const [state, setState] = useState(profile.state ?? '');
  const [contactName, setContactName] = useState(profile.name ?? '');
  const [contactPhone, setContactPhone] = useState('');
  const [piPhone, setPiPhone] = useState('');
  const [contactEmail, setContactEmail] = useState(profile.email ?? '');
  const [eligibilityCriteria, setEligibilityCriteria] = useState('');
  const [briefSummary, setBriefSummary] = useState('');
  const [enrollmentCount, setEnrollmentCount] = useState('');
  const [startDate, setStartDate] = useState('');
  const [metastatic, setMetastatic] = useState<'mentioned' | 'early-stage' | 'unspecified'>('unspecified');
  const [lineOfTherapy, setLineOfTherapy] = useState<LineOfTherapy>('unspecified');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  function toggleCategory(cat: CancerCategory) {
    if (categories.includes(cat)) {
      if (categories.length === 1) return; // at least one
      const next = categories.filter((c) => c !== cat);
      setCategories(next);
      // Drop cancer types that only belonged to the removed category.
      const keep = cancerTypes.filter((t) => t === 'Other cancer' || next.includes(groupOf(t)));
      setCancerTypes(keep.length ? keep : [CATEGORY_OPTIONS.find((o) => o.value === next[0])!.first]);
    } else {
      setCategories([...categories, cat]);
      const first = CATEGORY_OPTIONS.find((o) => o.value === cat)!.first;
      if (!cancerTypes.some((t) => groupOf(t) === cat)) setCancerTypes([...cancerTypes, first]);
    }
  }

  const filteredCancers = CANCERS.filter((c) => categories.includes(groupOf(c)) || c === 'Other cancer');
  const reg = normalizeRegistryNumber(registryNumber);

  function togglePhase(p: string) {
    setPhases((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  }

  const canSubmit = briefTitle.trim() && facility.trim() && city.trim() && cancerTypes.length > 0 && reg.ok && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const resolvedDoctorUid = profile.role === 'doctor' ? user.uid : teamPiUidOf(profile, teamPiChoice) ?? null;
    if (!canSubmit || !resolvedDoctorUid) return;
    setBusy(true);
    setErr('');
    try {
      const id = generateSubmittedTrialId();
      const matchedCity = matchCity(city.trim());
      const coords = CITIES[matchedCity];
      await submitTrial({
        key: `${id}__0`,
        nctId: id,
        briefTitle: briefTitle.trim(),
        conditions: conditions
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
        cancerType: cancerTypes[0],
        cancerCategory: categories.includes(groupOf(cancerTypes[0])) ? groupOf(cancerTypes[0]) : categories[0],
        ...(cancerTypes.length > 1 ? { cancerTypes } : {}),
        ...(categories.length > 1 ? { cancerCategories: categories } : {}),
        ...(reg.value ? { registryNumber: reg.value } : {}),
        ...(reg.url ? { registryUrl: reg.url } : {}),
        overallStatus,
        phases,
        facility: facility.trim(),
        city: city.trim(),
        state: state.trim() || undefined,
        lat: coords?.[0],
        lon: coords?.[1],
        contactName: contactName.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        principalInvestigatorPhone: piPhone.trim() || undefined,
        lastUpdatePostDate: new Date().toISOString().slice(0, 10),
        metastatic,
        lineOfTherapy,
        eligibilityCriteria: eligibilityCriteria.trim() || undefined,
        briefSummary: briefSummary.trim() || undefined,
        studyType: 'INTERVENTIONAL',
        enrollmentCount: enrollmentCount ? Number(enrollmentCount) : undefined,
        startDate: startDate || undefined,
        submittedBy: user.uid,
        submittedByName: profile.name,
        doctorUid: resolvedDoctorUid,
        teamPiUid: resolvedDoctorUid,
      });
      setDone(true);
      setBriefTitle('');
      setRegistryNumber('');
      setCategories(['solid']);
      setCancerTypes(['Lung cancer']);
      setConditions('');
      setEligibilityCriteria('');
      setBriefSummary('');
      setEnrollmentCount('');
      setStartDate('');
      setPhases([]);
      setContactPhone('');
      setPiPhone('');
      onSubmitted?.();
    } catch (e) {
      console.error('[TrialWiz] trial submission failed:', e);
      setErr(e instanceof Error ? e.message : 'Could not submit the trial — please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card full">
      <h2>Add a clinical trial</h2>
      {done && <div className="note">Trial submitted — it's now live in the public Trial Finder.</div>}
      {err && <div className="login-err">{err}</div>}
      <span className="req-legend">
        Fields marked <span className="req">*</span> are required. Pick the hospital from the suggestions so it’s saved under its
        standard name.
      </span>
      <form onSubmit={submit}>
        <div className="form-grid">
          <div className="span2">
            <label htmlFor="title">Trial title <span className="req">*</span></label>
            <input id="title" value={briefTitle} onChange={(e) => setBriefTitle(e.target.value)} required />
          </div>
          <div className="span2">
            <label htmlFor="registryNumber">CTRI / NCT number</label>
            <input
              id="registryNumber"
              value={registryNumber}
              onChange={(e) => setRegistryNumber(e.target.value)}
              placeholder="e.g. CTRI/2024/03/064512 or NCT05123456 — leave blank if not registered yet"
            />
            {!reg.ok ? (
              <div className="login-err">
                That doesn’t look like a CTRI number (CTRI/YYYY/MM/NNNNNN) or an NCT number (NCT + 8 digits).
              </div>
            ) : (
              <span className="field-hint">
                Already on ClinicalTrials.gov or CTRI? It may already be listed — search for it under Hospital Clinical Trials
                and claim it instead of adding it twice.
              </span>
            )}
          </div>
          {profile.role === 'coordinator' && teamPis.length > 1 && (
            <div className="span2">
              <label htmlFor="teamPi">Principal Investigator <span className="req">*</span></label>
              <select id="teamPi" value={teamPiChoice} onChange={(e) => setTeamPiChoice(e.target.value)}>
                {teamPis.map((p) => (
                  <option key={p.uid} value={p.uid}>
                    {p.name}
                    {p.facility ? ` — ${p.facility}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="span2">
            <label>
              Cancer category <span className="req">*</span> <span className="sup">(choose all that apply)</span>
            </label>
            <div className="roletoggle">
              {CATEGORY_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={categories.includes(o.value)}
                  className={categories.includes(o.value) ? 'on' : ''}
                  onClick={() => toggleCategory(o.value)}
                >
                  {categories.includes(o.value) ? '✓ ' : ''}
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="span2">
            <label htmlFor="cancerType">
              Cancer type(s) <span className="req">*</span>
            </label>
            {cancerTypes.length > 0 && (
              <div className="pi-chips" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {cancerTypes.map((t) => (
                  <span className="pi-chip" key={t}>
                    <b>{t}</b>
                    <button
                      type="button"
                      aria-label={`Remove ${t}`}
                      onClick={() => setCancerTypes(cancerTypes.filter((x) => x !== t))}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
            <select
              id="cancerType"
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v && !cancerTypes.includes(v)) setCancerTypes([...cancerTypes, v]);
              }}
            >
              <option value="">{cancerTypes.length ? 'Add another cancer type…' : 'Choose a cancer type…'}</option>
              {filteredCancers
                .filter((c) => !cancerTypes.includes(c))
                .map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label htmlFor="status">Recruitment status <span className="req">*</span></label>
            <select id="status" value={overallStatus} onChange={(e) => setOverallStatus(e.target.value)}>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <div className="span2">
            <label htmlFor="conditions">Conditions (comma-separated)</label>
            <input id="conditions" value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="e.g. Non-small cell lung cancer, Stage IV" />
          </div>
          <div className="span2">
            <label>Phase(s)</label>
            <div className="roletoggle">
              {PHASE_OPTIONS.map((p) => (
                <button type="button" key={p} className={phases.includes(p) ? 'on' : ''} onClick={() => togglePhase(p)}>
                  {PHASE_LABELS[p]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="facility">Facility / hospital <span className="req">*</span></label>
            <HospitalInput
              id="facility"
              value={facility}
              onChange={setFacility}
              onPick={(h) => {
                setCity(h.city);
                setState(h.state);
              }}
              required
            />
          </div>
          <div>
            <label htmlFor="city">City <span className="req">*</span></label>
            <input id="city" value={city} onChange={(e) => setCity(e.target.value)} required />
          </div>
          <div>
            <label htmlFor="state">State</label>
            <input id="state" value={state} onChange={(e) => setState(e.target.value)} />
          </div>
          <div>
            <label htmlFor="enrollment">Enrollment target</label>
            <input id="enrollment" type="number" min="0" value={enrollmentCount} onChange={(e) => setEnrollmentCount(e.target.value)} />
          </div>
          <div>
            <label htmlFor="contactName">Contact name</label>
            <input id="contactName" value={contactName} onChange={(e) => setContactName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="contactPhone">Coordinator / site phone</label>
            <input id="contactPhone" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="e.g. 022-24177000" />
          </div>
          <div>
            <label htmlFor="piPhone">Principal Investigator phone</label>
            <input id="piPhone" type="tel" value={piPhone} onChange={(e) => setPiPhone(e.target.value)} placeholder="e.g. +91 98765 43210" />
          </div>
          <div className="span2">
            <label htmlFor="contactEmail">Contact email</label>
            <input id="contactEmail" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="metastatic">Disease stage</label>
            <select id="metastatic" value={metastatic} onChange={(e) => setMetastatic(e.target.value as typeof metastatic)}>
              {METASTATIC_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="line">Line of therapy</label>
            <select id="line" value={lineOfTherapy} onChange={(e) => setLineOfTherapy(e.target.value as LineOfTherapy)}>
              {LINE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="startDate">Start date</label>
            <input id="startDate" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="span2">
            <label htmlFor="summary">Brief summary</label>
            <textarea id="summary" value={briefSummary} onChange={(e) => setBriefSummary(e.target.value)} />
          </div>
          <div className="span2">
            <label htmlFor="eligibility">Eligibility criteria</label>
            <textarea id="eligibility" value={eligibilityCriteria} onChange={(e) => setEligibilityCriteria(e.target.value)} />
          </div>
        </div>
        <div className="actions" style={{ marginTop: 16 }}>
          <button className="btn primary" type="submit" disabled={!canSubmit}>
            {busy ? 'Submitting…' : 'Submit trial'}
          </button>
        </div>
      </form>
    </div>
  );
}
