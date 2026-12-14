import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const createDriveProvider = (): GoogleAuthProvider => {
  const driveProvider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    driveProvider.addScope(scope);
  }
  driveProvider.setCustomParameters({
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
  });
  return driveProvider;
};

let isSigningIn = false;
// Access token is strictly kept in memory only (never persisted in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

async function verifyDriveScopeGranted(accessToken: string): Promise<void> {
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) return;
    const info = (await res.json()) as { scope?: string };
    const granted = (info.scope ?? '').split(/\s+/).filter(Boolean);
    const hasRequiredScope = SCOPES.every((required) => granted.includes(required));
    if (!hasRequiredScope) {
      throw new Error(
        'Google Drive permission was not granted during sign-in. Please sign in again and check the Google Drive permission box on the Google consent screen.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Google Drive permission was not granted')) {
      throw err;
    }
    // Ignore transient network errors from tokeninfo check; Drive API calls will still validate.
  }
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const driveProvider = createDriveProvider();
    const result = await signInWithPopup(auth, driveProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access permission. Please try signing in again.');
    }
    await verifyDriveScopeGranted(credential.accessToken);
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    cachedAccessToken = null;
    const code = (err as { code?: string })?.code;
    if (code === 'auth/popup-blocked') {
      throw new Error('Sign-in popup was blocked by your browser. Please allow popups for this site and try again.');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled before completing.');
    }
    throw err instanceof Error ? err : new Error('Failed to sign in with Google.');
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const clearCachedToken = () => {
  cachedAccessToken = null;
};

export const logout = async (): Promise<void> => {
  cachedAccessToken = null;
  await auth.signOut();
};
