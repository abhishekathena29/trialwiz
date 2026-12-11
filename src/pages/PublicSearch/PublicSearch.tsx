import { useMemo, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { Link } from 'react-router-dom';
import { auth } from '../../firebase';
import { logDemand } from '../../analytics/demandLog';
import { logUsage } from '../../analytics/usageLog';
import { ChangePasswordModal } from '../../components/ChangePasswordModal';
import { Logo } from '../../components/Logo';
import { CITIES, matchCity } from '../../data/cities';
import { REGIONS, normalizeState } from '../../data/regions';
import { useAuthUser } from '../../hooks/useAuthUser';
import { useUserProfile } from '../../hooks/useUserProfile';
import { useFavorites } from '../../hooks/useFavorites';
import { useTrialCatalogue } from '../../hooks/useTrialCatalogue';
import { cancerTypesOf, type TrialSite } from '../../types';
import { centreKey } from '../../utils/format';
import { matchesBiomarker } from '../../utils/eligibility';
import { haversineKm } from '../../utils/geo';
import { groupByNctId, type GroupedTrial } from '../../utils/groupTrials';
import './PublicSearch.css';
import { BrowseByCancer } from './BrowseByCancer';
import { BrowseByCentre } from './BrowseByCentre';
import { CancerTypeIcon, CentreIcon, HeartIcon, SearchIcon } from './icons';
import { LocationBar } from './LocationBar';
import { SavedTrials } from './SavedTrials';
import { SearchPanel, type SearchFilters } from './SearchPanel';
import { TrialDetail } from './TrialDetail';
import { TrialListView } from './TrialListView';
import { ViewerContext } from './viewerContext';

type Seg = 'cancer' | 'centre' | 'search' | 'saved';
type LocMode = 'none' | 'gps' | 'city' | 'region';
type ActiveList = { kind: 'cancer'; value: string } | { kind: 'centre'; facility: string; city: string } | null;

export function PublicSearch() {
  const { rows, loading, error, fetchedAt, refetch } = useTrialCatalogue();
  const { user, loading: authLoading } = useAuthUser();
  const { profile } = useUserProfile(user);
  const { favorites, isFavorite, toggleFavorite } = useFavorites(user);

  const [locMode, setLocMode] = useState<LocMode>('none');
  const [coords, setCoords] = useState<[number, number] | null>(null);
  const [cityInput, setCityInput] = useState('');
  const [allIndia, setAllIndia] = useState(false);
  const [radius, setRadius] = useState(300);
  const [locMsg, setLocMsg] = useState('');
  const [locating, setLocating] = useState(false);
  const [region, setRegion] = useState<string | null>(null);
  const [regionState, setRegionState] = useState<string | null>(null);

  // `/?tab=search` (e.g. from the portal header) opens straight on that tab.
  const [seg, setSeg] = useState<Seg>(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return tab === 'centre' || tab === 'search' || tab === 'saved' ? tab : 'cancer';
  });
  const [group, setGroup] = useState<'solid' | 'blood' | 'pediatric'>('solid');
  const [system, setSystem] = useState('All');
  const [activeList, setActiveList] = useState<ActiveList>(null);
  const [searchResults, setSearchResults] = useState<TrialSite[] | null>(null);
  const [detailTrial, setDetailTrial] = useState<GroupedTrial | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const [pwOpen, setPwOpen] = useState(false);

  function scrollToResults() {
    resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openDetail(trial: GroupedTrial) {
    setDetailTrial(trial);
  }

  function handleToggleFavorite(trial: GroupedTrial) {
    if (!user) {
      setDetailTrial(null);
      setSeg('saved');
      return;
    }
    const wasFavorite = isFavorite(trial);
    toggleFavorite(trial);
    logUsage('favorite', wasFavorite ? 'remove' : 'add', trial.nctId);
  }

  function requestLocation() {
    if (!navigator.geolocation) {
      setLocMode('none');
      setCoords(null);
      setLocMsg("This device can't share location — type a city instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocMode('gps');
        setCoords([p.coords.latitude, p.coords.longitude]);
        setCityInput('');
        setAllIndia(false);
        setRegion(null);
        setRegionState(null);
        setLocMsg('');
        setLocating(false);
        logUsage('location', 'GPS — my location');
      },
      () => {
        setLocating(false);
        setLocMode('none');
        setCoords(null);
        setLocMsg('Location permission not given — tap Allow, or type a city.');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 },
    );
  }

  function onCityChange(v: string) {
    setCityInput(v);
    if (v.trim()) {
      setLocMode('city');
      setAllIndia(false);
      setRegion(null);
      setRegionState(null);
      setLocMsg('');
    } else if (locMode === 'city') {
      setLocMode('none');
    }
  }

  function onAllIndiaChange(v: boolean) {
    setAllIndia(v);
    if (v) {
      setRegion(null);
      setRegionState(null);
      logUsage('location', 'All India');
    }
  }

  function selectRegion(name: string) {
    setLocMode('region');
    setRegion(name);
    setRegionState(null);
    setAllIndia(false);
    setCityInput('');
    setLocMsg('');
    logUsage('location', name);
    setTimeout(scrollToResults, 0);
  }

  function selectRegionState(state: string | null) {
    setRegionState(state);
    if (state) logUsage('location', state, region ?? undefined);
  }

  function clearRegion() {
    setRegion(null);
    setRegionState(null);
    if (locMode === 'region') setLocMode('none');
  }

  const activeCoords = useMemo<[number, number] | null>(() => {
    if (allIndia) return null;
    if (locMode === 'gps') return coords;
    if (locMode === 'city') {
      const c = matchCity(cityInput.trim());
      return CITIES[c] ?? null;
    }
    return null;
  }, [allIndia, locMode, coords, cityInput]);

  const radiusEnabled = !allIndia && locMode !== 'region' && activeCoords != null;

  // Region-agnostic scope (radius/city/All India, ignoring any region already picked) — used to
  // grey out region buttons that have no trials "in play" for the current slider/city search.
  const radiusScopedRows = useMemo<TrialSite[]>(() => {
    if (allIndia || !activeCoords) return rows;
    return rows.filter(
      (r) => r.lat != null && r.lon != null && haversineKm(activeCoords[0], activeCoords[1], r.lat, r.lon) <= radius,
    );
  }, [rows, allIndia, activeCoords, radius]);
  const radiusOfLabel =
    locMode === 'gps' ? 'your current location' : locMode === 'city' ? matchCity(cityInput.trim()) || cityInput : 'your current location';

  const whereLabel = useMemo(() => {
    if (locMode === 'region' && region) return regionState ? `${regionState}, ${region}` : `Across ${region}`;
    if (allIndia) return 'Across India';
    if (locMode === 'gps' && activeCoords) return `Within ${radius} km of your current location`;
    if (locMode === 'city' && activeCoords) return `Within ${radius} km of ${matchCity(cityInput.trim())}`;
    if (locMode === 'city' && !activeCoords) return `Across India — "${cityInput.trim()}" not recognised`;
    return 'Across India — set a location to search nearby';
  }, [allIndia, locMode, activeCoords, radius, cityInput, region, regionState]);

  const heroChip = useMemo(() => {
    if (locMode === 'region' && region) return regionState ? `${regionState}` : region;
    if (allIndia) return 'All India';
    if (locMode === 'gps' && activeCoords) return `${radius} km · your location`;
    if (locMode === 'city' && activeCoords) return `${radius} km · ${matchCity(cityInput.trim())}`;
    return null;
  }, [allIndia, locMode, activeCoords, radius, cityInput, region, regionState]);

  const locLabelForLog =
    locMode === 'region' && region
      ? regionState
        ? `${regionState} (${region})`
        : region
      : allIndia
        ? 'All India'
        : locMode === 'gps'
          ? 'My location'
          : locMode === 'city'
            ? matchCity(cityInput.trim())
            : '—';

  const scopedRows = useMemo<TrialSite[]>(() => {
    if (locMode === 'region' && region) {
      const allowed = regionState ? [regionState] : REGIONS[region];
      return rows.filter((r) => allowed.includes(normalizeState(r.state))).map((r) => ({ ...r, distanceKm: null }));
    }
    if (allIndia || !activeCoords) return rows.map((r) => ({ ...r, distanceKm: null }));
    return rows
      .filter((r) => r.lat != null && r.lon != null)
      .map((r) => ({ ...r, distanceKm: haversineKm(activeCoords[0], activeCoords[1], r.lat as number, r.lon as number) }))
      .filter((r) => (r.distanceKm as number) <= radius);
  }, [rows, allIndia, activeCoords, radius, locMode, region, regionState]);

  function openCancer(cancerType: string) {
    setActiveList({ kind: 'cancer', value: cancerType });
    const matches = scopedRows.filter((r) => cancerTypesOf(r).includes(cancerType)).sort((a, b) => (a.distanceKm ?? 9e9) - (b.distanceKm ?? 9e9));
    logDemand({ cond: cancerType, where: locLabelForLog, line: 'any', met: 'any', bio: '', resultCount: matches.length });
    logUsage('browse', cancerType, locLabelForLog);
  }

  function openCentre(facility: string, city: string) {
    setActiveList({ kind: 'centre', facility, city });
    const key = centreKey(facility, city);
    const matches = scopedRows
      .filter((r) => centreKey(r.facility, r.city) === key)
      .sort((a, b) => (a.distanceKm ?? 9e9) - (b.distanceKm ?? 9e9));
    logDemand({
      cond: matches[0]?.cancerType ?? '(browse)',
      where: `${facility}, ${city}`,
      line: 'any',
      met: 'any',
      bio: '',
      resultCount: matches.length,
    });
    logUsage('browse', `${facility}, ${city}`);
  }

  function runSearch(filters: SearchFilters) {
    const cond = filters.cond;
    let recs = scopedRows;
    if (cond) {
      const lc = cond.toLowerCase();
      recs = recs.filter((r) => cancerTypesOf(r).some((t) => t.toLowerCase().includes(lc)) || r.conditions.some((c) => c.toLowerCase().includes(lc)));
    }
    recs = recs.filter((r) => {
      // Inclusion criteria only — a biomarker listed under exclusion means the trial turns those
      // patients away (e.g. "NTRK" in NSCLC trials that exclude NTRK fusions).
      if (filters.bio && !matchesBiomarker(r, filters.bio)) return false;
      if (filters.met !== 'any' && r.metastatic !== filters.met) return false;
      if (filters.line !== 'any' && r.lineOfTherapy !== filters.line) return false;
      if (filters.other) {
        const lc = filters.other.toLowerCase();
        // contactName = the site's investigator, so a trial can be found by its doctor's name.
        const hay = `${r.briefTitle} ${r.briefSummary ?? ''} ${r.conditions.join(' ')} ${r.cancerType} ${r.facility} ${r.city} ${r.contactName ?? ''} ${r.nctId}`.toLowerCase();
        if (!hay.includes(lc)) return false;
      }
      return true;
    });
    recs = [...recs].sort((a, b) => (a.distanceKm ?? 9e9) - (b.distanceKm ?? 9e9));
    setSearchResults(recs);
    logDemand({ cond: cond || '(any cancer)', where: locLabelForLog, line: filters.line, met: filters.met, bio: filters.bio, resultCount: recs.length });
    logUsage('search', cond || '(any cancer)', filters.other ? `other:${filters.other}` : undefined);
  }

  /** Logo / brand-name click: back to the initial landing view, even when already on "/". */
  function goHome() {
    setSeg('cancer');
    setActiveList(null);
    setDetailTrial(null);
    setSearchResults(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function changeSeg(s: Seg) {
    setSeg(s);
    setActiveList(null);
    setDetailTrial(null);
  }

  const activeListRows = useMemo<GroupedTrial[]>(() => {
    if (!activeList) return [];
    const filtered = scopedRows.filter((r) =>
      activeList.kind === 'cancer' ? cancerTypesOf(r).includes(activeList.value) : centreKey(r.facility, r.city) === centreKey(activeList.facility, activeList.city),
    );
    return groupByNctId(filtered);
  }, [activeList, scopedRows]);

  const groupedScopedRows = useMemo(() => groupByNctId(scopedRows), [scopedRows]);
  const n = groupedScopedRows.length;
  const syncLabel = fetchedAt
    ? `🗂 Trial data synced ${new Date(fetchedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · live from ClinicalTrials.gov`
    : '🗂 Syncing with ClinicalTrials.gov…';

  // Approved PIs, Trial Team Doctors and coordinators get a "Claim" button on every trial.
  const viewer = useMemo(
    () => ({ canClaim: (profile?.role === 'doctor' || profile?.role === 'coordinator') && profile.status === 'approved' }),
    [profile?.role, profile?.status],
  );

  return (
    <ViewerContext.Provider value={viewer}>
    <div className="tw-public">
      <header className="top">
        <div className="top-inner">
          <Logo onClick={goHome} />
          <div className="brand">
            <h1>
              <Link to="/" className="homelink" onClick={goHome}>
                TrialWiz&nbsp;·&nbsp;Trial Finder
              </Link>
            </h1>
            <p className="byline">by Dr. Veenoo Agarwal &amp; Yashika Agarwal</p>
            <p>Recruiting cancer trials in India — plain language, near your patient</p>
          </div>
          <div className="headnav">
            {/* One login for every account type (individual, doctor, PI, coordinator, admin). Signed-in
                users never see it: providers get their dashboard, everyone else their account. */}
            {!user && !authLoading && (
              <>
                <Link className="headbtn primary" to="/login?mode=signup">
                  Sign up
                </Link>
                <Link className="headbtn" to="/login">
                  Log in
                </Link>
              </>
            )}
            {(profile?.role === 'doctor' || profile?.role === 'coordinator') && (
              <Link className="navlink" to="/portal">
                Dashboard
              </Link>
            )}
            {profile?.role === 'admin' && (
              <Link className="navlink" to="/admin">
                Admin
              </Link>
            )}
            {user && (
              <button className="accountpill" onClick={() => changeSeg('saved')} title="Your saved trials">
                {user.email}
              </button>
            )}
            {user && (
              <button className="headbtn" onClick={() => auth && signOut(auth)} title="Sign out of TrialWiz">
                Sign out
              </button>
            )}
            <span className="modebadge on">live API</span>
          </div>
        </div>
      </header>

      <div className="wrap">
        <div className="hero">
          <div className="bigrow">
            <div
              className={`big${n > 0 ? ' clickable' : ''}`}
              onClick={n > 0 ? scrollToResults : undefined}
              title={n > 0 ? 'Jump to the trial list' : undefined}
            >
              {loading && rows.length === 0 ? '—' : n}
            </div>
            {activeList && (
              <div className="heroFiltered">
                <span className="arrow">↳</span>
                <span className="fnum">{activeListRows.length}</span>
                <span className="flabel">{activeList.kind === 'cancer' ? activeList.value : activeList.facility}</span>
                <button className="heroBack" onClick={() => setActiveList(null)}>
                  ‹ all trials
                </button>
              </div>
            )}
          </div>
          <div className="sub">
            {loading && rows.length === 0
              ? 'Loading recruiting cancer trials from ClinicalTrials.gov…'
              : n === 0
                ? 'No recruiting trials in this area — try a wider radius or All India.'
                : 'recruiting cancer trials, ready to browse and share.'}
          </div>
          <div className="whereline">📍 {whereLabel}</div>
          <div className="herochips">
            <span className="herochip">📍 {heroChip ?? 'Across India'}</span>
          </div>
          <div className="synced">
            {syncLabel}
            <button onClick={() => refetch()} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh now'}
            </button>
          </div>
        </div>

        <div className="seg">
          <button className={seg === 'cancer' ? 'on' : ''} onClick={() => changeSeg('cancer')}>
            <CancerTypeIcon />
            <span>By cancer type</span>
          </button>
          <button className={seg === 'centre' ? 'on' : ''} onClick={() => changeSeg('centre')}>
            <CentreIcon />
            <span>By centre</span>
          </button>
          <button className={seg === 'search' ? 'on' : ''} onClick={() => changeSeg('search')}>
            <SearchIcon />
            <span>Search</span>
          </button>
          <button className={seg === 'saved' ? 'on' : ''} onClick={() => changeSeg('saved')}>
            <HeartIcon filled={seg === 'saved'} />
            <span>Saved</span>
          </button>
        </div>

        <div className={`locbarwrap${seg === 'cancer' ? '' : ' hide-on-mobile'}`}>
          <LocationBar
            locating={locating}
            locActive={locMode === 'gps'}
            locButtonLabel={locMode === 'gps' ? 'Using your location' : 'Use my location'}
            cityInput={cityInput}
            allIndia={allIndia}
            radiusEnabled={radiusEnabled}
            radiusOfLabel={radiusOfLabel}
            radius={radius}
            locMsg={locMsg}
            rows={radiusScopedRows}
            region={region}
            regionState={regionState}
            onRequestLocation={requestLocation}
            onCityChange={onCityChange}
            onAllIndiaChange={onAllIndiaChange}
            onRadiusChange={setRadius}
            onSelectRegion={selectRegion}
            onSelectRegionState={selectRegionState}
            onClearRegion={clearRegion}
          />
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div ref={resultsRef}>
        {detailTrial ? (
          <TrialDetail
            trial={detailTrial}
            onBack={() => setDetailTrial(null)}
            isFavorite={isFavorite(detailTrial)}
            onToggleFavorite={() => handleToggleFavorite(detailTrial)}
          />
        ) : activeList ? (
          <TrialListView
            title={activeList.kind === 'cancer' ? activeList.value : activeList.facility}
            subtitle={activeList.kind === 'cancer' ? whereLabel.replace('Across India', 'across India') : activeList.city}
            rows={activeListRows}
            onBack={() => setActiveList(null)}
            onOpenDetail={openDetail}
            isFavorite={isFavorite}
            onToggleFavorite={handleToggleFavorite}
          />
        ) : seg === 'cancer' ? (
          <BrowseByCancer
            rows={scopedRows}
            group={group}
            system={system}
            onGroupChange={setGroup}
            onSystemChange={setSystem}
            onOpenCancer={openCancer}
          />
        ) : seg === 'centre' ? (
          <BrowseByCentre rows={scopedRows} onOpenCentre={openCentre} />
        ) : seg === 'search' ? (
          <SearchPanel
            scopedCount={groupedScopedRows.length}
            scopeWhereLabel={whereLabel.replace('Across India', 'across India')}
            results={searchResults}
            onSearch={runSearch}
            onOpenDetail={openDetail}
            isFavorite={isFavorite}
            onToggleFavorite={handleToggleFavorite}
          />
        ) : (
          <SavedTrials
            user={user}
            authLoading={authLoading}
            favorites={favorites}
            rows={rows}
            onOpenDetail={openDetail}
            onToggleFavorite={handleToggleFavorite}
            onChangePassword={() => setPwOpen(true)}
          />
        )}
        </div>
      </div>

      {pwOpen && user && <ChangePasswordModal user={user} onClose={() => setPwOpen(false)} onChanged={(m) => window.alert(m)} />}

      <footer className="disc">
        <b>An information directory of publicly registered clinical trials.</b> It does not determine eligibility or
        give medical advice, and is not a substitute for the treating doctor. Only the trial investigator at the
        site can determine eligibility. <a href="/privacy">Privacy policy</a>
      </footer>
    </div>
    </ViewerContext.Provider>
  );
}
