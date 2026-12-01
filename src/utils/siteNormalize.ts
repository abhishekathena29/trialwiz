/**
 * Cleans registry trial sites (ClinicalTrials.gov and CTRI) so each hospital appears once, under
 * one name, in its real city — and rows that aren't really a site (a CRO's or sponsor's office, a
 * "Local Institution - 0474" placeholder) and US call-centre phone numbers don't reach patients.
 *
 * Pure and dependency-free (runs in the browser and in `scripts/seed-registry.ts`), and
 * idempotent: normalising an already-normalised site changes nothing, so it is applied both when
 * seeding Firestore and again when rows are loaded in the browser.
 *
 * How a site is resolved, in order:
 *  1. Against the master list (`data/hospitals.ts`), comparing word sets that ignore case,
 *     punctuation, plurals, common misspellings ("Hosptial", "MEMEORIAL") and site-number
 *     suffixes. A match is only accepted when the site's location doesn't contradict the
 *     hospital's, so an unrelated branch of a chain is never pulled in. Names that only identify a
 *     multi-campus institution ("AIIMS", "Tata Memorial Centre") are placed on the campus in the
 *     site's city/state. A match takes the hospital's canonical name, city and state.
 *  2. Otherwise, sponsor-masked placeholders and CRO/sponsor names are flagged as non-sites.
 *  3. Otherwise the name is tidied and the city fixed from the strongest evidence available.
 *
 * Location evidence: CTRI's "City / state" column is frequently wrong in the city part (Tata
 * Memorial Hospital "Udupi, Maharashtra") while its state is reliable, and the PI address (only
 * available at seed time) carries the real PIN code. ClinicalTrials.gov cities are reliable,
 * its state field less so.
 */
import { HOSPITAL_GROUPS, HOSPITALS, type Hospital } from '../data/hospitals';
import { CITY_ALIASES, CITY_INFO, PIN_PREFIXES, STATE_ALIASES, STATES } from '../data/indiaPlaces';
import { isPlaceholderFacility, stripDiacritics } from './format';

export type SiteSource = 'ctgov' | 'ctri';

export interface SiteFields {
  facility: string;
  city: string;
  state?: string;
  lat?: number;
  lon?: number;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}

export interface SiteContext {
  source?: SiteSource;
  /** CTRI "PI address" — the most reliable location evidence for CTRI rows (seed time only). */
  address?: string;
  /** Study sponsor — CTRI rows whose institution cell is junk fall back to it. */
  sponsor?: string;
}

/** `hospital`: matched to the master list · `site`: a real but unlisted site · `placeholder`:
 * sponsor-masked name ("Research Site") · `sponsor`: a CRO/pharma company standing in for the site. */
export type SiteKind = 'hospital' | 'site' | 'placeholder' | 'sponsor';

export interface SiteResult<T> {
  site: T;
  kind: SiteKind;
  hospital?: Hospital;
  /** Set by `analyzeStudySites`: dropped because the study has real sites. */
  dropped?: 'non-site' | 'duplicate';
  phoneRemoved?: string;
}

/** Label for sites whose hospital isn't published — matches `isPlaceholderFacility`, so the UI
 * shows it as "Sponsor site — hospital name not published". */
export const UNPUBLISHED_SITE = 'Research Site';

// ───────────────────────────── text normalisation ─────────────────────────────

const STOPWORDS = new Set(['and', 'of', 'the', 'for', 'in', 'at', 'a', 'an', 'to', 'dr', 'unit', 'by', 'india', 'ltd', 'pvt', 'limited', 'private']);

/** Whole-token spelling fixes seen in registry data, and spellings folded to one form. */
const TOKEN_FIX: Record<string, string> = {
  center: 'centre', centra: 'centre', cente: 'centre', centr: 'centre',
  hosptial: 'hospital', hopspital: 'hospital', hsopital: 'hospital', hopsital: 'hospital', hospial: 'hospital',
  memeorial: 'memorial', momorial: 'memorial', memorialhospital: 'memorial hospital',
  insitute: 'institute', institutre: 'institute', instiute: 'institute', inst: 'institute', instituteof: 'institute of',
  univesity: 'university', meical: 'medical', malviya: 'malaviya', madanmohan: 'madan mohan',
  superspeciality: 'super speciality', superspecialty: 'super speciality', specialty: 'speciality', specialities: 'speciality',
  neurosciences: 'neuro sciences', bhubaneshwar: 'bhubaneswar', bbsr: 'bhubaneswar', ludhianana: 'ludhiana',
  hrudayala: 'hrudayalaya', vaisahli: 'vaishali', tamilnadu: 'tamil nadu', newdelhi: 'new delhi',
  bangalore: 'bengaluru', gurgaon: 'gurugram', mysore: 'mysuru', mangalore: 'mangaluru', belgaum: 'belagavi',
  pondicherry: 'puducherry', trivandrum: 'thiruvananthapuram', calcutta: 'kolkata', bombay: 'mumbai',
  vizag: 'visakhapatnam', vishkhapatnam: 'visakhapatnam', vishakhapatnam: 'visakhapatnam', varanas: 'varanasi',
  postgraduate: 'post graduate', govt: 'government', majumdar: 'mazumdar', st: 'saint', sri: 'shri', sree: 'shri',
};

/** Singular form, so "Hospitals"/"Hospital", "Nizam's"/"Nizams"/"Nizam", "Science(s)" compare equal. */
function singular(t: string): string {
  return t.length >= 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t;
}

/** Normalised word list: lower case, no diacritics/punctuation/digits, initials joined ("P. D." →
 * "pd", "W.I.A" → "wia"), spellings folded, plurals dropped. Stopwords are kept (callers filter). */
function normWords(s: string): string[] {
  const raw = stripDiacritics(s)
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => t && !/\d/.test(t));
  const joined: string[] = [];
  let run = false;
  for (const t of raw) {
    if (t.length === 1 && run) joined[joined.length - 1] += t;
    else joined.push(t);
    run = t.length === 1;
  }
  const out: string[] = [];
  for (const t of joined) {
    if (t === 's') continue; // "John s" — an apostrophe CTRI already mangled
    for (const f of (TOKEN_FIX[t] ?? t).split(' ')) out.push(singular(TOKEN_FIX[f] ?? f));
  }
  return out;
}

/** Edit distance, capped: returns `max + 1` as soon as it's exceeded. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// ───────────────────────────── places ─────────────────────────────

const STATE_BY_LOWER = new Map<string, string>(STATES.map((s) => [s.toLowerCase(), s]));
const CITY_BY_LOWER = new Map(Object.keys(CITY_INFO).map((c) => [c.toLowerCase(), c]));
const lowerPlain = (s: string) => stripDiacritics(s).toLowerCase().replace(/\s+/g, ' ').trim();

function canonState(raw: string | undefined): string {
  const k = lowerPlain(raw ?? '').replace(/[.,]+$/, '');
  if (!k) return '';
  const hit = STATE_ALIASES[k] ?? STATE_BY_LOWER.get(k);
  if (hit) return hit;
  if (k.length >= 6) {
    for (const s of STATES) if (editDistance(k, s.toLowerCase(), 2) <= 2) return s;
  }
  return '';
}

/** Canonical city for a registry city cell, or '' when it's junk. `known` = in `CITY_INFO`. */
function canonCity(raw: string | undefined, state: string): { city: string; known: boolean } {
  const k = lowerPlain(raw ?? '').replace(/[.,]+$/, '');
  if (!k) return { city: '', known: false };
  const alias = CITY_ALIASES[`${k}|${state}`] ?? CITY_ALIASES[k];
  const name = alias ?? CITY_BY_LOWER.get(k);
  if (name) return { city: name, known: true };
  // A state in the city cell ("Kerala", "Haryāna") says nothing about the city.
  const asState = canonState(k);
  if (asState && editDistance(k, asState.toLowerCase(), 2) <= 2) return { city: '', known: false };
  // Junk ("India L-05", "Sushrut Hospital and Research", "Nehru Nagar Belagavi Karnataka 590010"):
  // keep a known city named inside it, otherwise drop it.
  if (/\d|^india\b|hospital|department|building|floor|road|marg\b|colony/.test(k) || k.split(' ').length > 3) {
    const inside = citiesIn(raw ?? '');
    return inside.length ? { city: inside[inside.length - 1], known: true } : { city: '', known: false };
  }
  // Unknown but plausible place name: keep it as written (diacritics dropped).
  return { city: titleCase(stripDiacritics(raw ?? '').trim()), known: false };
}

const cityState = (city: string): string | undefined => CITY_INFO[city]?.[0];
const sameCity = (a: string, b: string) => a === b || (/^(new )?delhi$/i.test(a) && /^(new )?delhi$/i.test(b));

/** City phrases (normalised words) recognisable inside free text — canonical names plus the
 * unscoped aliases. "Manipal" is left out: it's also a hospital chain's brand. */
const CITY_PHRASES: Array<[string[], string]> = [
  ...Object.keys(CITY_INFO).map((c) => [normWords(c), c] as [string[], string]),
  ...Object.entries(CITY_ALIASES)
    .filter(([k]) => !k.includes('|'))
    .map(([k, c]) => [normWords(k), c] as [string[], string]),
]
  .filter(([w, c]) => w.length > 0 && c !== 'Manipal')
  .sort((a, b) => b[0].length - a[0].length);

/** Known cities named in free text, in order of appearance. */
function citiesIn(text: string): string[] {
  const w = normWords(text);
  const found: Array<[number, string]> = [];
  const used = new Set<number>();
  for (const [phrase, city] of CITY_PHRASES) {
    for (let i = 0; i + phrase.length <= w.length; i++) {
      if (phrase.every((p, j) => w[i + j] === p && !used.has(i + j))) {
        found.push([i, city]);
        for (let j = 0; j < phrase.length; j++) used.add(i + j);
      }
    }
  }
  return found.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

/** The city a CTRI PI address points to: its PIN code, else the last city it names (ignoring the
 * "…, <pin>, <city cell>, <STATE>, India" tail CTRI appends from the unreliable city column). */
function addressCity(address: string | undefined, rawCity: string): string | undefined {
  if (!address) return undefined;
  const pin = /\b([1-8]\d{2})\s?(\d{3})\b/.exec(address);
  if (pin) {
    const code = pin[1] + pin[2];
    for (const len of [5, 4, 3]) {
      const hit = PIN_PREFIXES[code.slice(0, len)];
      if (hit) return hit;
    }
  }
  let text = address;
  const tail = rawCity ? text.toLowerCase().lastIndexOf(rawCity.toLowerCase()) : -1;
  if (tail > 0 && text.length - tail < 60) text = text.slice(0, tail);
  // Without a PIN code, only trust an address that names exactly one city ("Dr. Vasantha Kalyani,
  // … AIIMS Rishikesh" names two).
  const found = new Set(citiesIn(text));
  return found.size === 1 ? [...found][0] : undefined;
}

interface Location {
  source?: SiteSource;
  city: string;
  cityKnown: boolean;
  state: string;
  /** A city we trust: any ClinicalTrials.gov city, or a CTRI city that agrees with its state. */
  strongCity?: string;
  addrCity?: string;
  nameCities: string[];
}

function siteLocation(site: SiteFields, ctx: SiteContext): Location {
  let state = canonState(site.state);
  const raw = canonCity(site.city, state);
  const known = raw.known ? cityState(raw.city) : undefined;
  // ClinicalTrials.gov cities are right and its state field often isn't ("Kerala" for JIPMER,
  // "Mumbai", an address line); pre-2014 records file Hyderabad under Andhra Pradesh.
  if (known && (ctx.source !== 'ctri' || !state || (state === 'Andhra Pradesh' && known === 'Telangana'))) state = known;
  if (!state && raw.city && known) state = known;
  const consistent = raw.city !== '' && (!known || !state || known === state);
  const strongCity = raw.city && (ctx.source !== 'ctri' || (raw.known && consistent)) ? raw.city : undefined;
  return {
    source: ctx.source,
    city: raw.city,
    cityKnown: raw.known,
    state,
    strongCity,
    addrCity: addressCity(ctx.address, site.city),
    nameCities: citiesIn(site.facility),
  };
}

// ───────────────────────────── master-list matching ─────────────────────────────

/** Words that describe a kind of place, not which one — a pattern needs at least one other word. */
const GENERIC = new Set(
  ['hospital', 'centre', 'institute', 'medical', 'college', 'science', 'research', 'cancer', 'national', 'regional',
    'government', 'university', 'super', 'speciality', 'multi', 'general', 'memorial', 'foundation', 'trust', 'health',
    'care', 'clinic', 'post', 'graduate', 'education', 'oncology', 'shri', 'saint'].map(singular),
);

interface Pattern {
  words: string[];
  weight: number;
  hospital?: Hospital;
  group?: string;
  /** Derived from the part of a name before its comma: only accepted with supporting location. */
  derived?: boolean;
  /** Usable against free-text addresses (2+ words, or an upper-case acronym of 4+ letters). */
  addressSafe: boolean;
}

const contentWords = (s: string) => normWords(s).filter((w) => !STOPWORDS.has(w));

function buildPatterns(): Pattern[] {
  const out: Pattern[] = [];
  const add = (text: string, extra: Omit<Pattern, 'words' | 'weight' | 'addressSafe'>) => {
    const words = [...new Set(contentWords(text))];
    if (!words.length) return;
    const addressSafe = words.length >= 2 || (/^[A-Z]{4,}$/.test(text.trim()) && !GENERIC.has(words[0]));
    out.push({ words, weight: words.join(' ').length, addressSafe, ...extra });
  };
  const preComma = new Map<string, Hospital[]>();
  for (const h of HOSPITALS) {
    add(h.name, { hospital: h });
    const noParen = h.name.replace(/\([^)]*\)/g, ' ');
    if (noParen !== h.name) add(noParen, { hospital: h });
    for (const a of h.aliases ?? []) add(a, { hospital: h });
    if (h.name.includes(',')) {
      const key = contentWords(h.name.split(',')[0]).join(' ');
      preComma.set(key, [...(preComma.get(key) ?? []), h]);
    }
  }
  // "Kasturba Medical College and Hospital" for "…, Manipal": only when no other entry shares it
  // and it says more than "Regional Cancer Centre".
  for (const [key, hs] of preComma) {
    if (hs.length === 1 && key.split(' ').some((w) => !GENERIC.has(w))) add(key, { hospital: hs[0], derived: true });
  }
  for (const [group, g] of Object.entries(HOSPITAL_GROUPS)) for (const p of g.patterns) add(p, { group });
  return out.sort((a, b) => b.weight - a.weight);
}

let patterns: Pattern[] | undefined;
let vocab: Set<string> | undefined;
const getPatterns = () => (patterns ??= buildPatterns());
const getVocab = () => (vocab ??= new Set(getPatterns().flatMap((p) => p.words)));

/** Facility words with near-miss spellings of master-list words corrected ("malviya" → "malaviya"). */
function facilityWords(text: string): Set<string> {
  const v = getVocab();
  return new Set(
    contentWords(text).map((w) => {
      if (w.length < 6 || v.has(w)) return w;
      const max = w.length >= 9 ? 2 : 1;
      let best: string | undefined;
      let bestD = max + 1;
      let tie = false;
      for (const c of v) {
        if (c.length < 6) continue;
        const d = editDistance(w, c, max);
        if (d < bestD) [best, bestD, tie] = [c, d, false];
        else if (d === bestD) tie = true;
      }
      return best && !tie ? best : w;
    }),
  );
}

const placesOf = (h: Hospital): string[] => [h.city, ...(h.areas ?? []).map((a) => canonCity(a, h.state).city || a)];
const inPlaces = (h: Hospital, city: string | undefined) => !!city && placesOf(h).some((p) => sameCity(p, city));

/** Does the site's location allow this hospital? `null` = no location evidence at all. */
function placeOk(h: Hospital, loc: Location): boolean | null {
  const nameCities = loc.nameCities.filter((c) => c !== 'Manipal');
  if (nameCities.length) return nameCities.some((c) => inPlaces(h, c));
  if (loc.addrCity) return inPlaces(h, loc.addrCity);
  if (loc.strongCity) {
    if (inPlaces(h, loc.strongCity)) return true;
    // An unlisted locality in the hospital's own state ("Gorimedu") is fine; a known other city isn't.
    return !loc.cityKnown && loc.state === h.state;
  }
  if (loc.state) return loc.state === h.state;
  return null;
}

/** Group member for a name that only identifies the group ("AIIMS", "Tata Memorial Centre"). */
function resolveGroup(group: string, words: Set<string>, loc: Location): Hospital | undefined {
  const members = HOSPITALS.filter((h) => h.group === group);
  const fallback = HOSPITAL_GROUPS[group]?.fallback;
  const pick = (cands: Hospital[]) => {
    if (cands.length <= 1) return cands[0];
    const overlap = (h: Hospital) => contentWords([h.name, ...(h.aliases ?? [])].join(' ')).filter((w) => words.has(w)).length;
    const best = Math.max(...cands.map(overlap));
    const top = cands.filter((h) => overlap(h) === best);
    return top.find((h) => h.name === fallback) ?? top[0];
  };
  const levels: Array<(h: Hospital) => boolean> = [];
  if (loc.nameCities.length) levels.push((h) => loc.nameCities.some((c) => inPlaces(h, c)));
  if (loc.addrCity) levels.push((h) => inPlaces(h, loc.addrCity));
  if (loc.strongCity) levels.push((h) => inPlaces(h, loc.strongCity));
  if (loc.state) levels.push((h) => h.state === loc.state);
  for (const test of levels) {
    const hit = members.filter(test);
    if (hit.length) return pick(hit);
  }
  if (levels.length) return undefined; // located somewhere no member is
  return members.find((h) => h.name === fallback);
}

/** The master-list hospital a facility name refers to, given where the site is. */
function matchHospital(text: string, loc: Location, opts: { addressText?: boolean } = {}): Hospital | undefined {
  const words = facilityWords(text);
  const hits = getPatterns().filter((p) => (!opts.addressText || p.addressSafe) && p.words.every((w) => words.has(w)));
  // Prefer a hospital in the city the site is (trustworthily) in: "Tata Memorial Hospital (TMH)
  // Parel, and … (ACTREC), Kharghar" listed in Mumbai is TMH.
  const where = loc.addrCity ?? loc.strongCity;
  const named = hits.filter((p) => p.hospital);
  const ordered = where ? [...named.filter((p) => inPlaces(p.hospital!, where)), ...named.filter((p) => !inPlaces(p.hospital!, where))] : named;
  let chosen: Hospital | undefined;
  for (const p of ordered) {
    const ok = placeOk(p.hospital!, loc);
    if (ok || (ok === null && !p.derived)) {
      chosen = p.hospital;
      break;
    }
  }
  if (!chosen) {
    for (const p of hits) {
      if (!p.group) continue;
      chosen = resolveGroup(p.group, words, loc);
      if (chosen) break;
    }
  }
  // A campus registries file under its parent's name: "AIIMS, New Delhi" at Jhajjar is AIIMS's
  // National Cancer Institute there.
  if (chosen && where && !inPlaces(chosen, where)) {
    const parent = chosen;
    const campus = HOSPITALS.find((h) => h.campusOf === parent.name && inPlaces(h, where));
    if (campus) chosen = campus;
  }
  return chosen;
}

const BY_NAME = new Map<string, Hospital>();
/** The master-list entry whose canonical `name` this is exactly (a normalised site's facility). */
export function canonicalHospital(facility: string | undefined): Hospital | undefined {
  if (!BY_NAME.size) for (const h of HOSPITALS) BY_NAME.set(h.name, h);
  return facility ? BY_NAME.get(facility) : undefined;
}

/** Master-list hospital for a bare name (no location), e.g. a profile's hospital. Names that only
 * identify a multi-campus group ("AIIMS") return undefined. */
export function hospitalForName(name: string): Hospital | undefined {
  const loc: Location = { city: '', cityKnown: false, state: '', nameCities: citiesIn(name) };
  const words = facilityWords(name);
  const hit = getPatterns().find((p) => p.hospital && !p.derived && p.words.every((w) => words.has(w)) && placeOk(p.hospital, loc) !== false);
  return hit?.hospital;
}

// ───────────────────────────── non-sites ─────────────────────────────

const CRO =
  /\b(iqvia|quintiles|parexel|syneos|ppd|icon (plc|clinical)|psi cro|covance|labcorp|medpace|pra health|veeda|lambda therapeutic|cliantha|azidus|cbcc global|raptim|ardent clinical|jss medical research|klinera|clinsync|maya clinicals|navitas|fenix research|clians labs|lotus labs|bioclinica|novotech|accutest|siro clinpharm|ecron|acunova|clinsys|tigermed|pharmaron|axis clinicals)\b/i;
const PHARMA =
  /\b(astra ?zeneca|pfizer|glaxo|gsk|novartis|roche|bayer|boehringer|bristol[- ]?myers|squibb|msd|merck|lilly|janssen|johnson (and|&) johnson|takeda|astellas|servier|sanofi|abbvie|amgen|teva|cipla|sun pharma|glenmark|intas|alkem|cadila|dr\.? ?reddy'?s?|aurigene|biocon|hetero|natco|shilpa medicare|shantha biotech|gennova|lupin|dabur|himalaya drug|bharat biotech|immuneel|strand life|ascentage|ichnos|beigene|daiichi|eisai|ipsen|incyte|seagen|gilead|regeneron|exelixis|bio-?thera|prestige biopharma|geron|mylan|viatris)\b/i;
const BUSINESS = /\b(pharma\w*|laborator\w*|labs?|biotech\w*|therapeutics|bio ?sciences?|life ?sciences?|biologics|biopharma\w*|organics|phytochem|technologies|solutions|codon|crispr|genomics?|drug company)\b/i;
const COMPANY = /\b(pv+t|private|ltd|limited|inc|llp|llc|gmbh|corporation|corp|plc|company)\b/i;
const HOSPITALISH = /\b(hospitals?|clinic|college|institute|university|cancer|nursing|medicare|research cent(re|er)|sansthan|vidyapeeth|academy|school|aiims|medical cent(re|er))\b/i;

function isSponsorName(f: string): boolean {
  if (CRO.test(f)) return true;
  if (/^representing\b/i.test(f)) return true;
  if (HOSPITALISH.test(f)) return false;
  return PHARMA.test(f) || BUSINESS.test(f) || COMPANY.test(f);
}

/** CTRI form labels and degrees that landed in the institution column. */
const JUNK_FACILITY = /^(contact type\b|key inclusion|investigator initiat|.*inclusion\s*&?\s*exclusion|(ms|md|mch|dm|mbbs|dnb)([\s,]+(ms|md|mch|dm|mbbs|dnb))*$|state private university$|mnc$|study site$)/i;
const PERSON = /^dr\.?\s*[a-z]+(\s+[a-z.]+){0,3}$/i;

// ───────────────────────────── display tidy-up ─────────────────────────────

const SMALL = new Set(['and', 'of', 'the', 'for', 'in', 'at', 'a', 'an', 'to', 'by', 'on']);
function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');
}

/** "Foo Hospital ( Site 2051)" / "… /ID# 268357" / "… - 300148268" / ALL CAPS → a readable name. */
export function tidyFacility(f: string): string {
  let s = f
    .replace(/\s*\(\s*site\s*(#|no\.?|number)?\s*[\w-]*\s*\)/gi, '')
    .replace(/\s*\/?\s*ID#\s*\d+/gi, '')
    .replace(/\s*-\s*\d{6,}\s*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/^[\s,.;:'-]+|[\s,.;:'-]+$/g, '')
    .trim();
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length > 4 && (letters === letters.toUpperCase() || letters === letters.toLowerCase())) {
    // All-caps words without vowels are acronyms ("SRM", "JSS", "CSMSSS") — keep them as they were.
    const wasUpper = letters === letters.toUpperCase();
    s = s
      .split(' ')
      .map((w) => {
        const bare = w.replace(/[^A-Za-z]/g, '');
        if (wasUpper && bare.length > 1 && !/[aeiou]/i.test(bare.slice(1))) return w;
        return /^dr\.?$/i.test(w) ? 'Dr.' : titleCase(w);
      })
      .join(' ')
      .replace(/\b(And|Of|The|For|In|At)\b/g, (m, _g, i) => (i === 0 ? m : m.toLowerCase()));
  }
  return s || f.trim();
}

// ───────────────────────────── contacts ─────────────────────────────

const TOLL_FREE = /^(800|888|877|866|855|844|833)$/;
/** US/Canada and other non-Indian numbers: "+1-877…", "(+)1-888…", "1-800…", "844-434-4210",
 * "(315) 555-0100", "+60 5-249…", "… (U.S. Only)". Indian numbers (+91, 0-prefixed STD, 10-digit
 * mobiles) are kept. */
export function isForeignPhone(phone: string): boolean {
  const p = phone.trim();
  if (!p) return false;
  if (/\bu\.?s\.?\b|toll[- ]?free|usa\b|canada/i.test(p)) return true;
  const intl = /^\(?\+\)?\s*\(?\s*(\d)/.exec(p);
  if (intl) return !/^\(?\+\)?\s*\(?\s*0?91/.test(p);
  if (/^1[\s.-]?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(p)) return true;
  const nanp = /^\(?(\d{3})\)?[\s.-](\d{3})[\s.-](\d{4})\b/.exec(p);
  if (nanp) return TOLL_FREE.test(nanp[1]) || /^\(\d{3}\)/.test(p) || /^\d{3}-\d{3}-\d{4}\b/.test(p);
  return false;
}

/** Contact names that are a sponsor's call centre or a role, not a person at the site. */
const CALL_CENTRE =
  /call cent|contact cent|information cent|study contact|toll free|trial transparency|transparency|reference study id|site public contact|clinical trials? (contact|information|administrator)|contact for trial|clinical operations|disclosure|global development|^principal investigator$|^(\w+ )?contact$|pharmaceuticals$|^novartis|^takeda/i;

function cleanContact<T extends SiteFields>(site: T): { site: T; removed?: string } {
  if (!site.contactPhone || !isForeignPhone(site.contactPhone)) return { site };
  const next = { ...site };
  const removed = next.contactPhone;
  delete next.contactPhone;
  if (next.contactName && CALL_CENTRE.test(next.contactName)) delete next.contactName;
  return { site: next, removed };
}

// ───────────────────────────── per-site normalisation ─────────────────────────────

function withPlace<T extends SiteFields>(site: T, facility: string, city: string, state: string, origCity: string): T {
  const next: T = { ...site, facility, city };
  if (state) next.state = state;
  else delete next.state;
  const info = CITY_INFO[city];
  // Keep a registry geo-point only while the city is unchanged; otherwise use the city centre.
  if (!(sameCity(city, origCity) && site.lat !== undefined && site.lon !== undefined)) {
    if (info) [next.lat, next.lon] = [info[1], info[2]];
    else {
      delete next.lat;
      delete next.lon;
    }
  }
  return next;
}

/** Cleans one site in isolation. Use `normalizeStudySites` for a study's sites so non-site rows
 * are dropped (or relabelled) consistently. */
export function normalizeSite<T extends SiteFields>(input: T, ctx: SiteContext = {}): SiteResult<T> {
  const { site, removed } = cleanContact(input);
  const facility = (site.facility ?? '').trim();
  const loc = siteLocation(site, ctx);
  const origCity = loc.city;
  const res = (kind: SiteKind, s: T, hospital?: Hospital): SiteResult<T> => ({ site: s, kind, hospital, ...(removed && { phoneRemoved: removed }) });
  const asHospital = (h: Hospital) => res('hospital', withPlace(site, h.name, h.city, h.state, origCity), h);

  const placeholder = isPlaceholderFacility(facility);
  const sponsor = !placeholder && isSponsorName(facility);
  const junk = !facility || JUNK_FACILITY.test(facility) || (ctx.source === 'ctri' && PERSON.test(facility));

  // Sponsor-looking names are tried too: "Health Care Global Enterprises Ltd" is HCG's cancer centre.
  if (!placeholder && !junk) {
    const h = matchHospital(facility, loc);
    if (h) return asHospital(h);
  }
  // CTRI rows whose institution cell is a company, a form label or a person: the PI address (or
  // the sponsor, when it's an institution) usually names the real hospital.
  if (ctx.source === 'ctri' && (sponsor || junk)) {
    const fromAddress = ctx.address ? matchHospital(ctx.address, { ...loc, nameCities: [] }, { addressText: true }) : undefined;
    if (fromAddress) return asHospital(fromAddress);
    if (junk && ctx.sponsor && !isSponsorName(ctx.sponsor) && !JUNK_FACILITY.test(ctx.sponsor) && !PERSON.test(ctx.sponsor)) {
      return normalizeSite({ ...site, facility: ctx.sponsor }, { ...ctx, sponsor: undefined });
    }
  }

  const city = bestCity(loc, ctx);
  const state = loc.state || (city ? cityState(city) ?? '' : '');
  if (placeholder || sponsor || junk) {
    // A sponsor's or CRO's own office says nothing about where patients are seen.
    const keepPlace = placeholder && ctx.source !== 'ctri';
    return res(placeholder ? 'placeholder' : 'sponsor', withPlace(site, UNPUBLISHED_SITE, keepPlace ? city : '', keepPlace ? state : '', origCity));
  }
  return res('site', withPlace(site, tidyFacility(facility), city, state, origCity));
}

/** City for a site that isn't on the master list. */
function bestCity(loc: Location, ctx: SiteContext): string {
  if (ctx.source !== 'ctri') return loc.city;
  const fits = (c: string) => !loc.state || !cityState(c) || cityState(c) === loc.state;
  // A city in the site's own name first: it survives into Firestore, so the browser re-run (which
  // has no address) reaches the same answer.
  const named = loc.nameCities.find(fits);
  if (named) return named;
  if (loc.addrCity && fits(loc.addrCity)) return loc.addrCity;
  if (loc.city && fits(loc.city)) return loc.city;
  return '';
}

/**
 * Normalises every site of one study and decides which to keep:
 *  - CRO/sponsor rows are dropped when the study has at least one real site; placeholder rows
 *    ("Local Institution - 0474") too, unless they're the study's only site in their city (one
 *    is then kept per city). With no real site at all they are kept (a study is never left
 *    without sites) under `UNPUBLISHED_SITE`;
 *  - two rows that end up as the same hospital in the same city are merged (first kept).
 */
export function analyzeStudySites<T extends SiteFields>(sites: T[], ctx: SiteContext | ((s: T) => SiteContext) = {}): SiteResult<T>[] {
  const results = sites.map((s) => normalizeSite(s, typeof ctx === 'function' ? ctx(s) : ctx));
  const hasReal = results.some((r) => r.kind === 'hospital' || r.kind === 'site');
  const seen = new Set<string>();
  // Cities where the study has a named site — a placeholder row anywhere else is the study's only
  // presence in that city, so it stays (as "Research Site") or patients there would lose the trial.
  const realCities = new Set(
    results.filter((r) => r.kind === 'hospital' || r.kind === 'site').map((r) => r.site.city.trim().toLowerCase()),
  );
  const placeholderCities = new Set<string>();
  for (const r of results) {
    if (hasReal && (r.kind === 'placeholder' || r.kind === 'sponsor')) {
      const city = r.site.city.trim().toLowerCase();
      if (r.kind === 'sponsor' || !city || realCities.has(city) || placeholderCities.has(city)) {
        r.dropped = 'non-site';
        continue;
      }
      placeholderCities.add(city);
      continue;
    }
    if (r.kind === 'placeholder' || r.kind === 'sponsor') continue; // several unnamed sites stay several
    const key = `${r.site.facility.toLowerCase()}__${r.site.city.toLowerCase()}`;
    if (seen.has(key)) r.dropped = 'duplicate';
    seen.add(key);
  }
  return results;
}

export function normalizeStudySites<T extends SiteFields>(sites: T[], ctx: SiteContext | ((s: T) => SiteContext) = {}): T[] {
  return analyzeStudySites(sites, ctx)
    .filter((r) => !r.dropped)
    .map((r) => r.site);
}

/** Normalises flattened rows (one per site, as the ClinicalTrials.gov mapper emits them), study
 * by study, keeping the input order. */
export function normalizeTrialRows<T extends SiteFields & { nctId: string; registry?: SiteSource }>(rows: T[]): T[] {
  const byStudy = new Map<string, T[]>();
  for (const r of rows) byStudy.set(r.nctId, [...(byStudy.get(r.nctId) ?? []), r]);
  return [...byStudy.values()].flatMap((study) => normalizeStudySites(study, (s) => ({ source: s.registry ?? 'ctgov' })));
}

const IDENTITY_CACHE = new Map<string, string[]>();
/**
 * A site's identities after clean-up — canonical hospital name + corrected city, lower-cased — read
 * both as a ClinicalTrials.gov and as a CTRI row (a claim doesn't record which registry its site
 * came from). Claims and closed-trial records store the facility/city as they were when made;
 * comparing identities keeps them attached to the site after its name or city was cleaned
 * ("Tata Medical Center,Kolkata" in "Bangalore" and "Tata Medical Center" in "Kolkata" are the same).
 */
export function siteIdentities(facility: string, city?: string, state?: string): string[] {
  const k = `${facility}\u0000${city ?? ''}\u0000${state ?? ''}`;
  let ids = IDENTITY_CACHE.get(k);
  if (!ids) {
    ids = [...new Set((['ctgov', 'ctri'] as const).map((source) => {
      const r = normalizeSite({ facility, city: city ?? '', state }, { source });
      return `${r.site.facility.trim().toLowerCase()}__${(r.site.city ?? '').trim().toLowerCase()}`;
    }))];
    if (IDENTITY_CACHE.size > 20000) IDENTITY_CACHE.clear();
    IDENTITY_CACHE.set(k, ids);
  }
  return ids;
}

/** Same site, by raw name or by cleaned identity (cities only compared when both are known). */
export function sameSite(
  a: { facility: string; city?: string; state?: string },
  b: { facility: string; city?: string; state?: string },
): boolean {
  const n = (v?: string) => (v ?? '').trim().toLowerCase();
  if (n(a.facility) === n(b.facility) && (!a.city || !b.city || n(a.city) === n(b.city))) return true;
  const bs = siteIdentities(b.facility, b.city, b.state).map((id) => id.split('__'));
  return siteIdentities(a.facility, a.city, a.state).some((id) => {
    const [fa, ca] = id.split('__');
    return bs.some(([fb, cb]) => fa === fb && (!ca || !cb || ca === cb));
  });
}
