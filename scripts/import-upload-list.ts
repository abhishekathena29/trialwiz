/**
 * Imports a "TrialWiz upload list" spreadsheet (sheet "Upload") into Firestore — ADD-ONLY.
 *
 *   npx tsx scripts/import-upload-list.ts "TrialWiz upload list Dec 2026 v2.xlsx"            # dry run
 *   GOOGLE_APPLICATION_CREDENTIALS=key.json npx tsx scripts/import-upload-list.ts "<file>.xlsx" --apply
 *
 * What it does per "Action":
 *   1 ADD NEW TRIAL           → one `submittedTrials` doc per trial no. (published, by the admin
 *                               account); a 2nd/3rd row with the same trial no. becomes an extra
 *                               location (`addedSites`) of that trial.
 *   2 ADD / FIX SITE          → an extra location (`addedSites`) on the existing registry listing.
 *                               The existing listing and its placeholder "Research Site" rows are
 *                               left exactly as they are.
 *   3 MARK CLOSED, 4 SYNC GAP → reported only; nothing is written.
 *
 * It never edits, closes or deletes an existing trial. Anything already on TrialWiz is skipped:
 * a trial whose CTRI/NCT number is already listed, a location the study already has, or a row a
 * previous run already imported (ids are deterministic, so re-running is safe).
 *
 * Rows whose note says to confirm "before publishing" are held back unless --include-held.
 * Options: --as <admin email> (whose name goes on the uploads; default: first admin),
 *          --skip 1,7 (trial nos. to leave out).
 * A JSON report of what was (or would be) written goes to private/ (gitignored).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { CANCERS } from '../src/data/cancerTaxonomy';
import { CITIES, matchCity } from '../src/data/cities';
import { CITY_ALIASES, CITY_INFO } from '../src/data/indiaPlaces';
import type { CancerCategory, LineOfTherapy, RegistryTrialDoc, SubmittedTrial, TrialSite } from '../src/types';
import { expandRegistryTrial, trialDocId } from '../src/utils/registryDocs';
import { sameSite } from '../src/utils/siteNormalize';

const PROJECT_ID = 'thetrialwiz';
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const includeHeld = args.includes('--include-held');
const argAfter = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const asEmail = argAfter('--as')?.toLowerCase();
const skipNos = new Set((argAfter('--skip') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const file = args.find((a) => a.endsWith('.xlsx')) ?? 'TrialWiz upload list Dec 2026 v2.xlsx';

type Row = Record<string, string>;

// ---------- spreadsheet ----------

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('hyperlink' in v) return String(v.hyperlink);
    return '';
  }
  return String(v).trim();
}

async function readUploadSheet(path: string): Promise<Row[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = wb.getWorksheet('Upload');
  if (!ws) throw new Error(`No "Upload" sheet in ${path}`);
  const header: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => (header[i] = cellText(c.value).replace(/\s*\*\s*$/, '').trim()));
  const rows: Row[] = [];
  ws.eachRow((r, n) => {
    if (n === 1) return;
    const row: Row = {};
    r.eachCell({ includeEmpty: true }, (c, i) => header[i] && (row[header[i]] = cellText(c.value).trim()));
    if (row['Trial title'] || row['Registry ID (CTRI / NCT)']) rows.push(row);
  });
  return rows;
}

// ---------- field mapping ----------

const CATEGORY: Record<string, CancerCategory> = { 'solid-organ': 'solid', 'blood / haematology': 'blood', pediatric: 'pediatric', paediatric: 'pediatric' };
const LINE: Record<string, LineOfTherapy> = {
  '1st line': 'first-line', '2nd line': 'second-line', '3rd line+': 'third-line-plus', adjuvant: 'adjuvant', neoadjuvant: 'neoadjuvant',
};
const list = (s?: string) => (s ?? '').split(';').map((x) => x.trim()).filter(Boolean);

function phases(s: string): string[] {
  return list(s.replace(/\//g, ';').replace(/phase\s*/gi, ''))
    .filter((p) => /^\d$/.test(p))
    .map((p) => `PHASE${p}`);
}

function status(s: string): string {
  return /not yet/i.test(s) ? 'NOT_YET_RECRUITING' : 'RECRUITING';
}

function coords(city: string): { lat?: number; lon?: number; state?: string } {
  const c = city.trim();
  const canon = CITY_ALIASES[c.toLowerCase()] ?? c;
  const info = CITY_INFO[canon];
  if (info) return { state: info[0], lat: info[1], lon: info[2] };
  const k = CITIES[matchCity(c)];
  return k ? { lat: k[0], lon: k[1] } : {};
}

function registryNumber(id: string): string | undefined {
  const v = id.trim().toUpperCase();
  return /^CTRI\/\d{4}\/\d{2,3}\/\d+$/.test(v) || /^NCT\d{8}$/.test(v) ? v : undefined;
}

function hashKey(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36).toUpperCase();
}
const norm = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Stable id per trial, so a re-run finds what it already imported instead of duplicating it. */
function submittedId(r: Row): string {
  return `TW-U${hashKey(registryNumber(r['Registry ID (CTRI / NCT)']) ?? norm(r['Trial title']))}`;
}
function addedSiteId(nctId: string, facility: string, city: string): string {
  return `upl_${hashKey(`${nctId}|${norm(facility)}|${norm(city)}`)}`;
}

function siteFields(r: Row) {
  const c = coords(r['City']);
  return {
    facility: r['Facility / hospital'],
    city: r['City'],
    state: r['State'] || c.state,
    lat: c.lat,
    lon: c.lon,
    contactName: r['Contact name'] || undefined,
    contactPhone: r['Coordinator / site phone'] || undefined,
    contactEmail: r['Contact email'] || undefined,
  };
}

function studyFields(r: Row, warn: (m: string) => void) {
  const types = list(r['Cancer type(s)']).map((t) => {
    if (CANCERS.includes(t)) return t;
    warn(`unknown cancer type "${t}" → Other cancer`);
    return 'Other cancer';
  });
  const cats = list(r['Cancer category']).map((c) => CATEGORY[c.toLowerCase()]).filter(Boolean);
  const stage = norm(r['Disease stage']);
  const eligibility = [
    r['Key inclusion criteria'] && `Key inclusion criteria:\n${r['Key inclusion criteria']}`,
    r['Key exclusion criteria'] && `Key exclusion criteria:\n${r['Key exclusion criteria']}`,
  ].filter(Boolean).join('\n\n');
  const summary = [r['Brief summary'] || r['Conditions'], r['Sponsor'] && `Sponsor: ${r['Sponsor']}`].filter(Boolean).join('\n\n');
  const reg = registryNumber(r['Registry ID (CTRI / NCT)']);
  const enrollment = Number.parseInt(r['Enrollment target'], 10);
  return {
    briefTitle: r['Trial title'],
    conditions: r['Conditions'] ? [r['Conditions']] : types,
    cancerType: types[0] ?? 'Other cancer',
    ...(types.length > 1 && { cancerTypes: types }),
    cancerCategory: cats[0] ?? 'solid',
    ...(cats.length > 1 && { cancerCategories: cats }),
    ...(reg && { registryNumber: reg }),
    ...(r['Registry link'] && { registryUrl: r['Registry link'] }),
    overallStatus: status(r['Recruitment status']),
    phases: phases(r['Phase(s)']),
    metastatic: (stage.startsWith('advanced') ? 'mentioned' : stage.startsWith('early') ? 'early-stage' : 'unspecified') as TrialSite['metastatic'],
    lineOfTherapy: LINE[norm(r['Line of therapy'])] ?? 'unspecified',
    ...(eligibility && { eligibilityCriteria: eligibility }),
    ...(summary && { briefSummary: summary }),
    studyType: /observational/i.test(r['Note for Abhishek'] ?? '') ? 'OBSERVATIONAL' : 'INTERVENTIONAL',
    ...(Number.isFinite(enrollment) && { enrollmentCount: enrollment }),
    ...(r['Start date'] && { startDate: r['Start date'].slice(0, 10) }),
    lastUpdatePostDate: new Date().toISOString().slice(0, 10),
  };
}

function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
}

// ---------- Firestore lookups (read-only) ----------

interface Admin {
  uid: string;
  name: string;
  email: string;
}

async function pickAdmin(db: Firestore): Promise<Admin> {
  for (const a of (await db.collection('admins').get()).docs) {
    const u = (await db.doc(`users/${a.id}`).get()).data();
    const email = String(u?.email ?? '').toLowerCase();
    if (!asEmail || email === asEmail) return { uid: a.id, name: String(u?.name || 'TrialWiz admin'), email };
  }
  throw new Error(asEmail ? `${asEmail} is not on the admins allowlist` : 'No admin account found');
}

/** The study a registry id refers to, as catalogue rows: a registry doc (by id, or a CT.gov twin
 * carrying it as `ctriNumber`) or a submitted trial carrying it as `registryNumber`. */
async function findStudy(db: Firestore, id: string): Promise<TrialSite[] | null> {
  const direct = await db.doc(`registryTrials/${trialDocId(id)}`).get();
  if (direct.exists) return expandRegistryTrial(direct.data() as RegistryTrialDoc);
  const twin = await db.collection('registryTrials').where('ctriNumber', '==', id).limit(1).get();
  if (!twin.empty) return expandRegistryTrial(twin.docs[0].data() as RegistryTrialDoc);
  const sub = await db.collection('submittedTrials').where('registryNumber', '==', id).limit(1).get();
  if (!sub.empty) return [sub.docs[0].data() as SubmittedTrial];
  return null;
}

async function addedSitesOf(db: Firestore, nctId: string): Promise<TrialSite[]> {
  return (await db.collection('addedSites').where('nctId', '==', nctId).get()).docs.map((d) => d.data() as TrialSite);
}

// ---------- main ----------

interface Planned {
  collection: 'submittedTrials' | 'addedSites';
  id: string;
  trialNo: string;
  data: Record<string, unknown>;
}

async function main() {
  const rows = await readUploadSheet(file);
  console.log(`Read ${rows.length} rows from ${file}`);

  initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
  const db = getFirestore();
  const admin = await pickAdmin(db);
  console.log(`Uploading as ${admin.name} <${admin.email}>${apply ? '' : ' — DRY RUN, nothing is written'}\n`);

  const planned: Planned[] = [];
  const skipped: Array<{ trialNo: string; title: string; site?: string; why: string }> = [];
  const warnings: string[] = [];
  const skip = (r: Row, why: string, withSite = true) =>
    skipped.push({ trialNo: r['Trial no.'], title: r['Trial title'], ...(withSite && { site: `${r['Facility / hospital']}, ${r['City']}` }), why });

  const byAction = (n: string) => rows.filter((r) => r['Action'].trim().startsWith(n));

  // ---- 1: new trials ----
  const groups = new Map<string, Row[]>();
  for (const r of byAction('1')) groups.set(r['Trial no.'], [...(groups.get(r['Trial no.']) ?? []), r]);
  for (const [no, group] of groups) {
    const first = group[0];
    const warn = (m: string) => warnings.push(`#${no}: ${m}`);
    if (skipNos.has(no)) {
      skip(first, 'left out with --skip', false);
      continue;
    }
    if (!includeHeld && /before publishing/i.test(first['Note for Abhishek'] ?? '')) {
      skip(first, `held: "${first['Note for Abhishek']}" (use --include-held to upload)`, false);
      continue;
    }
    const reg = registryNumber(first['Registry ID (CTRI / NCT)']);
    if (reg && (await findStudy(db, reg))) {
      skip(first, `${reg} is already on TrialWiz — left unchanged`, false);
      continue;
    }
    const id = submittedId(first);
    if ((await db.doc(`submittedTrials/${id}`).get()).exists) {
      skip(first, `already imported as ${id}`, false);
      continue;
    }
    if (/same .* study as/i.test(first['Note for Abhishek'] ?? '')) warn(`note says it may duplicate another row: "${first['Note for Abhishek']}"`);
    const study = studyFields(first, warn);
    planned.push({
      collection: 'submittedTrials',
      id,
      trialNo: no,
      data: compact({
        key: `${id}__0`,
        nctId: id,
        ...study,
        ...siteFields(first),
        submittedBy: admin.uid,
        submittedByName: admin.name,
        doctorUid: admin.uid,
        listingStatus: 'published',
        importedFrom: file,
      }),
    });
    for (const r of group.slice(1)) {
      const sid = addedSiteId(id, r['Facility / hospital'], r['City']);
      planned.push({ collection: 'addedSites', id: sid, trialNo: no, data: addedSiteDoc(sid, id, study, r, admin) });
    }
  }

  // ---- 2: extra locations on existing listings ----
  for (const r of byAction('2')) {
    const no = r['Trial no.'];
    if (skipNos.has(no)) {
      skip(r, 'left out with --skip');
      continue;
    }
    const reg = registryNumber(r['Registry ID (CTRI / NCT)']);
    const study = reg ? await findStudy(db, reg) : null;
    if (!study?.length) {
      skip(r, `listing ${r['Registry ID (CTRI / NCT)']} not found on TrialWiz`);
      continue;
    }
    const nctId = study[0].nctId;
    const site = { facility: r['Facility / hospital'], city: r['City'] };
    const existing = [...study, ...(await addedSitesOf(db, nctId)), ...planned.filter((p) => p.data.nctId === nctId).map((p) => p.data as unknown as TrialSite)];
    const dup = existing.find((s) => !/^research site$/i.test(s.facility.trim()) && sameSite(s, site));
    if (dup) {
      skip(r, `${nctId} already lists this site ("${dup.facility}, ${dup.city}")`);
      continue;
    }
    const sid = addedSiteId(nctId, site.facility, site.city);
    if ((await db.doc(`addedSites/${sid}`).get()).exists) {
      skip(r, `already imported as addedSites/${sid}`);
      continue;
    }
    const s = study[0];
    planned.push({
      collection: 'addedSites',
      id: sid,
      trialNo: no,
      data: addedSiteDoc(sid, nctId, {
        briefTitle: s.briefTitle, conditions: s.conditions ?? [], cancerType: s.cancerType, overallStatus: s.overallStatus,
        phases: s.phases ?? [], metastatic: s.metastatic, lineOfTherapy: s.lineOfTherapy, studyType: s.studyType,
        enrollmentCount: s.enrollmentCount, startDate: s.startDate, eligibilityCriteria: s.eligibilityCriteria,
        briefSummary: s.briefSummary, registry: s.registry, registryUrl: s.registryUrl,
        lastUpdatePostDate: new Date().toISOString().slice(0, 10),
      }, r, admin),
    });
  }

  // ---- 3 & 4: report only ----
  for (const r of byAction('3')) skip(r, 'MARK CLOSED — not done: existing trials are left unchanged', false);
  for (const r of byAction('4')) skip(r, 'SYNC GAP — not added by hand; appears after the next registry sync if CT.gov lists an Indian site');

  // ---- report ----
  const newTrials = planned.filter((p) => p.collection === 'submittedTrials');
  const newSites = planned.filter((p) => p.collection === 'addedSites');
  console.log(`New trials:     ${newTrials.length}`);
  for (const p of newTrials) console.log(`  #${p.trialNo.padEnd(3)} ${p.id}  ${String(p.data.briefTitle).slice(0, 70)} — ${p.data.facility}, ${p.data.city}`);
  console.log(`New locations:  ${newSites.length}`);
  for (const p of newSites) console.log(`  #${p.trialNo.padEnd(3)} ${String(p.data.nctId).padEnd(20)} + ${p.data.facility}, ${p.data.city}`);
  console.log(`Skipped:        ${skipped.length}`);
  for (const s of skipped) console.log(`  #${s.trialNo.padEnd(3)} ${s.why}${s.site ? ` [${s.site}]` : ''}`);
  if (warnings.length) console.log(`Check:\n${warnings.map((w) => `  ${w}`).join('\n')}`);

  mkdirSync('private', { recursive: true });
  const out = `private/upload-import-${apply ? 'applied' : 'preview'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(out, JSON.stringify({ file, admin: admin.email, planned, skipped, warnings }, null, 2));
  console.log(`\nReport: ${out}`);

  if (!apply) {
    console.log('Dry run — add --apply to write.');
    return;
  }
  const batch = db.batch();
  for (const p of planned) {
    batch.create(db.collection(p.collection).doc(p.id), {
      ...p.data,
      createdAt: FieldValue.serverTimestamp(),
      ...(p.collection === 'addedSites' && { updatedAt: FieldValue.serverTimestamp() }),
    });
  }
  await batch.commit();
  console.log(`Wrote ${newTrials.length} trials and ${newSites.length} locations.`);
}

function addedSiteDoc(id: string, nctId: string, study: Record<string, unknown>, r: Row, admin: Admin): Record<string, unknown> {
  return compact({
    ...study,
    id,
    key: `${nctId}__added__${id}`,
    nctId,
    locationStatus: status(r['Recruitment status']),
    ...siteFields(r),
    addedByUid: admin.uid,
    addedByName: admin.name,
    addedByRole: 'admin',
    importedFrom: file,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
