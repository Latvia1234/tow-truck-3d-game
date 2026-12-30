import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

function readEnvOrThrow(key: keyof ImportMetaEnv): string {
  const value = import.meta.env[key];
  if (!value || typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Missing required Firebase environment variable "${key}". Check your root .env file against .env.example.`,
    );
  }
  return value.trim();
}

const firebaseConfig: FirebaseOptions = {
  apiKey: readEnvOrThrow('VITE_FIREBASE_API_KEY'),
  authDomain: readEnvOrThrow('VITE_FIREBASE_AUTH_DOMAIN'),
  projectId: readEnvOrThrow('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: readEnvOrThrow('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: readEnvOrThrow('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: readEnvOrThrow('VITE_FIREBASE_APP_ID'),
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
