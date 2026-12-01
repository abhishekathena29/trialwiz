import { useEffect, useId, useMemo, useState } from 'react';
import { loadVerifiedPis } from '../services/verifiedPis';
import type { UserProfile } from '../types';

/**
 * Choose one or more verified Principal Investigators by typing part of their name, email or
 * hospital. A coordinator can work under several consultants — each approves them separately.
 */
export function PiPicker({
  id,
  value,
  onChange,
  exclude = [],
  single = false,
  placeholder = 'Type your PI’s name, email or hospital…',
  autoFocus,
}: {
  id: string;
  value: UserProfile[];
  onChange: (pis: UserProfile[]) => void;
  /** uids that can't be picked (e.g. the account itself). */
  exclude?: string[];
  single?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const [all, setAll] = useState<UserProfile[] | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    let cancelled = false;
    loadVerifiedPis()
      .then((pis) => !cancelled && setAll(pis))
      .catch(() => !cancelled && setErr('Couldn’t load the list of Principal Investigators — check your connection.'));
    return () => {
      cancelled = true;
    };
  }, []);

  const chosen = useMemo(() => new Set(value.map((p) => p.uid)), [value]);
  const matches = useMemo(() => {
    const q = text.trim();
    if (!all || q.length < 2) return [];
    return all
      .filter((p) => !chosen.has(p.uid) && !exclude.includes(p.uid))
      .filter((p) => {
        // Every word typed must appear somewhere: "ashish tata" finds Dr Ashish at Tata Memorial.
        const hay = [p.name, p.email, p.facility, p.city].join(' ').toLowerCase();
        return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w.replace(/^dr\.?$/, '')));
      })
      .slice(0, 8);
  }, [all, text, chosen, exclude]);
  const show = open && text.trim().length >= 2;

  function pick(p: UserProfile) {
    onChange(single ? [p] : [...value, p]);
    setText('');
    setActive(-1);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!show || matches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? matches.length - 1 : i - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  const canAddMore = !single || value.length === 0;

  return (
    <div className="pi-picker">
      {value.length > 0 && (
        <div className="pi-chips">
          {value.map((p) => (
            <span className="pi-chip" key={p.uid}>
              <span>
                <b>{p.name}</b>
                <span className="sup">
                  {' '}
                  · {[p.facility, p.city].filter(Boolean).join(', ') || p.email}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => onChange(value.filter((x) => x.uid !== p.uid))}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {canAddMore && (
        <div className="hosp-combo">
          <input
            id={id}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            placeholder={value.length ? 'Add another Principal Investigator…' : placeholder}
            autoComplete="off"
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={show}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
          />
          {show && (
            <ul className="hosp-list" id={listId} role="listbox">
              {matches.map((p, i) => (
                <li
                  key={p.uid}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(p);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span className="hosp-name">{p.name}</span>
                  <span className="hosp-where">
                    {[p.facility, p.city].filter(Boolean).join(', ')}
                    {p.specialization ? ` · ${p.specialization}` : ''}
                  </span>
                </li>
              ))}
              <li className="hosp-foot" role="presentation">
                {all === null
                  ? 'Loading Principal Investigators…'
                  : matches.length === 0
                    ? 'No verified Principal Investigator matches — they need a verified TrialWiz account first.'
                    : 'Only verified Principal Investigators are listed.'}
              </li>
            </ul>
          )}
        </div>
      )}
      {err && <div className="login-err">{err}</div>}
    </div>
  );
}
