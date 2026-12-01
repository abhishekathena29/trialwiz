export interface ParsedEligibility {
  inclusion: string[];
  exclusion: string[];
}

const BULLET_PREFIX = /^\s*(?:[-*•]|\(?\d{1,2}[.)])\s*/;

function extractItems(section: string): string[] {
  return section
    .split(/\n+/)
    .map((line) => line.replace(BULLET_PREFIX, '').trim())
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * ClinicalTrials.gov `eligibilityCriteria` is free text, almost always shaped as
 * "Inclusion Criteria:\n...\n\nExclusion Criteria:\n..." with numbered or bulleted lines.
 * This is a best-effort split — registries don't guarantee the format.
 */
export function parseEligibility(text: string | undefined): ParsedEligibility {
  if (!text) return { inclusion: [], exclusion: [] };

  const incMatch = /inclusion criteria/i.exec(text);
  const excMatch = /exclusion criteria/i.exec(text);

  let incSection = '';
  let excSection = '';

  if (incMatch && excMatch && excMatch.index > incMatch.index) {
    incSection = text.slice(incMatch.index, excMatch.index);
    excSection = text.slice(excMatch.index);
  } else if (incMatch) {
    incSection = text.slice(incMatch.index);
  } else if (excMatch) {
    excSection = text.slice(excMatch.index);
  } else {
    incSection = text;
  }

  const stripHeader = (s: string, label: RegExp) => s.replace(label, '').replace(/^[\s:-]+/, '');

  return {
    inclusion: extractItems(stripHeader(incSection, /inclusion criteria:?/i)),
    exclusion: extractItems(stripHeader(excSection, /exclusion criteria:?/i)),
  };
}

/**
 * The inclusion part of a registry's eligibility text — everything before "Exclusion Criteria".
 * Text with no headings at all is treated as inclusion (it's what the trial asks for).
 */
export function inclusionText(text: string | undefined): string {
  if (!text) return '';
  const exc = /exclusion criteria|key exclusion|\bexclusions?\s*:/i.exec(text);
  return exc ? text.slice(0, exc.index) : text;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** An inclusion line that rules the biomarker *out* rather than asking for it: "Has no known
 * alterations in NTRK…", "EGFR wild-type", "Patients with known ALK fusions are not eligible". */
const NEGATION =
  /\b(no known|not known to have|no (documented|evidence|history)|without|absence of|absent|negative( test| testing)?( results?| status)? (for|of)|lack of|wild[- ]?type|not (eligible|allowed|permitted)|are excluded|is excluded|must not|should not|must be negative|excluding|other than|except)\b|\bno\b[^.;]{0,60}$/i;

/**
 * Does the trial ask for this biomarker? Matched against what the trial *requires* — title,
 * summary, conditions and the inclusion criteria — never the exclusion criteria, where e.g. "NTRK
 * fusion" means patients with it are turned away; inclusion lines that negate it ("no known NTRK
 * alteration", "EGFR wild-type") don't count either. The term must start a word ("ALK" matches
 * "ALK-positive" and "ALK+", not "alkaline phosphatase"; "NTRK" matches "NTRK1/2/3").
 */
export function matchesBiomarker(
  r: { briefTitle: string; briefSummary?: string; conditions?: string[]; eligibilityCriteria?: string },
  term: string,
): boolean {
  const t = term.trim();
  if (!t) return true;
  const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(t.toLowerCase())}`, 'i');
  // "eGFR" is kidney function (estimated glomerular filtration rate), not the EGFR gene.
  const clean = (text: string) => text.replace(/\beGFR\b/g, 'estimated-GFR');
  if ([r.briefTitle, r.briefSummary ?? '', (r.conditions ?? []).join(' ')].some((f) => re.test(clean(f)))) return true;
  // Inclusion criteria, one line / sentence at a time; the text before the term decides negation.
  const lines = clean(inclusionText(r.eligibilityCriteria))
    .split(/\n+|(?<=[.;])\s+/)
    .map((line) => ({ line, m: re.exec(line) }))
    .filter((x) => x.m);
  const negated = ({ line, m }: { line: string; m: RegExpExecArray | null }) =>
    NEGATION.test(line.slice(0, m!.index + m![1].length)) ||
    /\b(are|is|will be) (not eligible|ineligible|excluded)\b|\bnot (allowed|permitted)\b/i.test(line.slice(m!.index));
  // A trial that rules the biomarker out anywhere in its inclusion criteria isn't recruiting for it.
  return lines.length > 0 && !lines.some(negated);
}
