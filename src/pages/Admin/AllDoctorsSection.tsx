import { useMemo, useState, type ReactNode } from 'react';
import type { AdminContactMark } from '../../services/adminContacts';
import { accountLabel, type UserProfile } from '../../types';
import { ContactedCell } from './ContactedCell';
import { matchesSearch } from '../../utils/search';
import { formatTimestamp, timestampMs } from '../../utils/timestamps';

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'doctor' | 'trialDoctor' | 'pi';
type TypeFilter = 'all' | 'pi' | 'trialDoctor' | 'doctor';

/** PIs and Trial Team Doctors (role 'doctor') need admin / same-hospital PI verification;
 * referring doctors (public accounts with userType 'doctor') need none. */
function statusOf(d: UserProfile): { label: string; cls: string; key: StatusFilter } {
  if (d.role !== 'doctor') return { label: 'No verification needed', cls: '', key: 'doctor' };
  if (d.status === 'approved') return { label: 'Verified', cls: 'approved', key: 'approved' };
  if (d.status === 'rejected') return { label: 'Rejected', cls: 'rejected', key: 'rejected' };
  return { label: 'Pending', cls: 'pending', key: 'pending' };
}

function typeOf(d: UserProfile): TypeFilter {
  if (d.role !== 'doctor') return 'doctor';
  return d.piTitle === 'trialDoctor' ? 'trialDoctor' : 'pi';
}

function authorizedBy(d: UserProfile): string {
  if (d.role !== 'doctor' || d.status !== 'approved') return '—';
  if (d.importedFrom === 'ctri' && d.authorizedByRole === 'admin') return 'Admin · bulk import from CTRI';
  if (!d.authorizedByRole) return 'Admin (before history was kept)';
  const who = d.authorizedByRole === 'admin' ? 'Admin' : `PI · ${d.authorizedByName ?? ''}`;
  return d.authorizedAt ? `${who} · ${formatTimestamp(d.authorizedAt)}` : who;
}

interface Props {
  /** Every PI / Trial Team Doctor profile and referring-doctor account. */
  doctors: UserProfile[];
  phoneOf: (uid: string) => ReactNode;
  onEdit?: (account: UserProfile) => void;
  /** Admin outreach tracker — who has been contacted. */
  contactMarks: Map<string, AdminContactMark>;
  adminEmail: string;
}

/** Admin: every doctor who has an account — PIs (pending, verified, rejected), trial team doctors
 * and referring doctors. */
export function AllDoctorsSection({ doctors, phoneOf, onEdit, contactMarks, adminEmail }: Props) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  const [contacted, setContacted] = useState<'all' | 'yes' | 'no'>('all');

  const rows = useMemo(
    () =>
      doctors
        .filter((d) => status === 'all' || statusOf(d).key === status)
        .filter((d) => type === 'all' || typeOf(d) === type)
        .filter((d) => contacted === 'all' || Boolean(contactMarks.get(d.uid)?.contacted) === (contacted === 'yes'))
        .filter((d) => matchesSearch(search, [d.name, d.email, d.facility, d.specialization, d.city, d.requestedDoctorName]))
        .sort((a, b) => (timestampMs(b.createdAt) ?? 0) - (timestampMs(a.createdAt) ?? 0)),
    [doctors, search, status, type, contacted, contactMarks],
  );

  return (
    <>
      <div className="sechead2">
        <h2>All Registered Doctors ({doctors.length})</h2>
        <span className="sup">
          Every doctor with an account — Principal Investigators and Trial Team Doctors (pending, verified or rejected)
          and referring doctors
        </span>
      </div>
      <div className="card full">
        <div className="admin-search-row">
          <input
            type="search"
            className="claim-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, hospital or specialization…"
            aria-label="Search registered doctors"
          />
          <select
            className="claim-select"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="pending">Pending verification</option>
            <option value="approved">Verified</option>
            <option value="rejected">Rejected</option>
          </select>
          <select
            className="claim-select"
            value={type}
            onChange={(e) => setType(e.target.value as TypeFilter)}
            aria-label="Filter by account type"
          >
            <option value="all">All types</option>
            <option value="pi">Principal Investigators</option>
            <option value="trialDoctor">Trial Team Doctors</option>
            <option value="doctor">Referring doctors</option>
          </select>
          <select
            className="claim-select"
            value={contacted}
            onChange={(e) => setContacted(e.target.value as 'all' | 'yes' | 'no')}
            aria-label="Filter by whether you contacted them"
          >
            <option value="all">Contacted or not</option>
            <option value="no">Not contacted yet ({doctors.filter((d) => !contactMarks.get(d.uid)?.contacted).length})</option>
            <option value="yes">Contacted ({doctors.filter((d) => contactMarks.get(d.uid)?.contacted).length})</option>
          </select>
        </div>
        {rows.length === 0 ? (
          <div className="sup">{doctors.length === 0 ? 'No doctor accounts yet.' : 'No doctors match this search.'}</div>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  {onEdit && <th className="sticky-col" />}
                  <th>Contacted</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Hospital</th>
                  <th>Specialization</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Registered</th>
                  <th>Status</th>
                  <th>Authorized by</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const st = statusOf(d);
                  return (
                    <tr key={d.uid} className={contactMarks.get(d.uid)?.contacted ? 'row-contacted' : undefined}>
                      {onEdit && (
                        <td className="sticky-col">
                          <button className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onEdit(d)}>
                            Edit
                          </button>
                        </td>
                      )}
                      <td>
                        <ContactedCell uid={d.uid} mark={contactMarks.get(d.uid)} adminEmail={adminEmail} />
                      </td>
                      <td>
                        <b>{d.name}</b>
                      </td>
                      <td>{accountLabel(d)}</td>
                      <td>{d.facility || '—'}</td>
                      <td>{d.specialization || '—'}</td>
                      <td>
                        <a href={`mailto:${d.email}`}>{d.email}</a>
                        {(d.mergedEmails ?? []).map((e) => (
                          <div className="sup" key={e} title="Secondary email — merged in from another account">
                            also: {e}
                          </div>
                        ))}
                      </td>
                      <td>{phoneOf(d.uid)}</td>
                      <td>{formatTimestamp(d.createdAt)}</td>
                      <td>{st.cls ? <span className={`pill ${st.cls}`}>{st.label}</span> : <span className="sup">{st.label}</span>}</td>
                      <td>{authorizedBy(d)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
