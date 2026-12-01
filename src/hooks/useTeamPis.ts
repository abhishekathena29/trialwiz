import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../firebase';
import { USERS_COLLECTION } from '../services/profiles';
import type { UserProfile } from '../types';
import { approvedPiUids } from '../utils/team';

/** Profiles of the PIs a coordinator (or linked Trial Team Doctor) currently works under — PI
 * profiles are publicly readable. Empty for a PI's own account. */
export function useTeamPis(profile: UserProfile): UserProfile[] {
  const uids = useMemo(() => approvedPiUids(profile).filter((u) => u !== profile.uid).sort(), [profile]);
  const key = uids.join(',');
  const [pis, setPis] = useState<UserProfile[]>([]);
  useEffect(() => {
    let cancelled = false;
    const firestore = db;
    const list = key ? key.split(',') : [];
    if (!firestore || list.length === 0) {
      void Promise.resolve().then(() => !cancelled && setPis([]));
      return () => {
        cancelled = true;
      };
    }
    Promise.all(list.map((uid) => getDoc(doc(firestore, USERS_COLLECTION, uid)).catch(() => null)))
      .then((snaps) => {
        if (cancelled) return;
        setPis(snaps.filter((s) => s?.exists()).map((s) => s!.data() as UserProfile));
      })
      .catch(() => !cancelled && setPis([]));
    return () => {
      cancelled = true;
    };
  }, [key]);
  return pis;
}
