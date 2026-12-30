import {
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './config';
import {
  DEFAULT_USER_PROFILE,
  sanitizeUserProfile,
  type GraphicsSettings,
  type UserProfile,
} from '../types/game';

function userDocRef(uid: string) {
  return doc(db, 'users', uid);
}

/**
 * Ensures `users/{uid}` exists with all required game, upgrade, and graphics fields.
 * Creates the document automatically on first login or heals missing fields.
 */
export async function ensureUserProfile(uid: string): Promise<UserProfile> {
  const ref = userDocRef(uid);
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    const initial: UserProfile = {
      ...DEFAULT_USER_PROFILE,
      graphicsSettings: { ...DEFAULT_USER_PROFILE.graphicsSettings },
    };
    await setDoc(ref, initial);
    return initial;
  }

  const raw = snap.data();
  const sanitized = sanitizeUserProfile(raw);

  const requiredKeys: Array<keyof UserProfile> = [
    'cash',
    'reputation',
    'towedCount',
    'truckLevel',
    'winchLevel',
    'payoutLevel',
    'graphicsSettings',
  ];
  const needsBackfill = requiredKeys.some((key) => !(key in raw));
  if (needsBackfill) {
    await setDoc(ref, sanitized, { merge: true });
  }

  return sanitized;
}

export function subscribeToUserProfile(
  uid: string,
  onProfile: (profile: UserProfile) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    userDocRef(uid),
    (snap) => {
      if (snap.exists()) {
        onProfile(sanitizeUserProfile(snap.data()));
      }
    },
    (err) => {
      onError(err);
    },
  );
}

export async function saveGraphicsSettings(
  uid: string,
  graphicsSettings: GraphicsSettings,
): Promise<void> {
  await setDoc(userDocRef(uid), { graphicsSettings }, { merge: true });
}

/**
 * Persists the complete sanitized player progression & settings snapshot to `users/{uid}`.
 * Used for impound deposits, Service Window encounter payouts, and phone upgrades
 * so cash, reputation, towedCount, truckLevel, winchLevel, payoutLevel, and graphicsSettings
 * stay 100% consistent and never dip below zero.
 */
export async function saveFullUserProfile(uid: string, profile: UserProfile): Promise<void> {
  const clean = sanitizeUserProfile(profile);
  await setDoc(userDocRef(uid), clean, { merge: true });
}
