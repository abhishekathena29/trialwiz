import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import type { UserProfile } from '../types';
import { USERS_COLLECTION } from './profiles';

let cache: Promise<UserProfile[]> | null = null;

/** Every verified PI / Trial Team Doctor (doctor profiles are publicly readable), loaded once per
 * page view. */
export function loadVerifiedPis(): Promise<UserProfile[]> {
  const firestore = db;
  if (!firestore) return Promise.resolve([]);
  cache ??= getDocs(query(collection(firestore, USERS_COLLECTION), where('role', '==', 'doctor')))
    .then((snap) =>
      snap.docs
        .map((d) => d.data() as UserProfile)
        .filter((p) => p.status === 'approved')
        .sort((a, b) => a.name.localeCompare(b.name)),
    )
    .catch((e) => {
      cache = null;
      throw e;
    });
  return cache;
}

