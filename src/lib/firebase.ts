import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import { assertFrontendApiReady, resolveApiUrl } from './api.ts';
import { assertFrontendFirebaseAllowed } from '../shared/frontendEnv.ts';

interface RuntimeFirebaseConfigResponse {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

interface InitializedFirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore | null;
}

let initPromise: Promise<InitializedFirebaseServices> | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

async function fetchRuntimeFirebaseOptions(): Promise<{
  options: FirebaseOptions;
  firestoreDatabaseId?: string;
}> {
  const frontendCfg = assertFrontendApiReady();
  let res: Response;
  try {
    res = await fetch(resolveApiUrl('/api/firebase-config'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
  } catch (err) {
    throw new Error(
      `Could not reach /api/firebase-config to load Firebase settings (${err instanceof Error ? err.message : 'network error'}).`
    );
  }

  if (!res.ok) {
    throw new Error(`Failed to load /api/firebase-config (HTTP ${res.status}).`);
  }

  const remote = (await res.json().catch(() => null)) as RuntimeFirebaseConfigResponse | null;
  const apiKey = (remote?.apiKey || '').trim();
  const authDomain = (remote?.authDomain || '').trim();
  const projectId = (remote?.projectId || '').trim();
  const appId = (remote?.appId || '').trim();
  const storageBucket = (remote?.storageBucket || '').trim();
  const messagingSenderId = (remote?.messagingSenderId || '').trim();
  const firestoreDatabaseId = (remote?.firestoreDatabaseId || '').trim() || undefined;

  if (!apiKey || !authDomain || !projectId) {
    throw new Error(
      'Firebase configuration is missing from /api/firebase-config. Set FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, and FIREBASE_PROJECT_ID in Cloudflare Worker variables.'
    );
  }

  assertFrontendFirebaseAllowed(projectId, frontendCfg);

  return {
    options: {
      apiKey,
      authDomain,
      projectId,
      ...(appId ? { appId } : {}),
      ...(storageBucket ? { storageBucket } : {}),
      ...(messagingSenderId ? { messagingSenderId } : {}),
    },
    firestoreDatabaseId,
  };
}

export async function ensureFirebaseInitialized(): Promise<InitializedFirebaseServices> {
  if (!initPromise) {
    initPromise = (async () => {
      const { options, firestoreDatabaseId } = await fetchRuntimeFirebaseOptions();
      const app: FirebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(options);
      const authInstance = getAuth(app);
      const firestoreSettings: FirestoreSettings = {
        experimentalForceLongPolling: true,
        ignoreUndefinedProperties: true,
      };
      let dbInstance: Firestore | null = null;
      try {
        dbInstance = firestoreDatabaseId
          ? initializeFirestore(app, firestoreSettings, firestoreDatabaseId)
          : initializeFirestore(app, firestoreSettings);
      } catch {
        try {
          dbInstance = firestoreDatabaseId
            ? getFirestore(app, firestoreDatabaseId)
            : getFirestore(app);
        } catch {
          dbInstance = null;
        }
      }
      cachedAuth = authInstance;
      cachedDb = dbInstance;
      return { app, auth: authInstance, db: dbInstance };
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function preloadFirebase(): Promise<void> {
  return ensureFirebaseInitialized()
    .then(() => undefined)
    .catch(() => undefined);
}

if (typeof window !== 'undefined') {
  void preloadFirebase();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = cachedAuth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    const { db } = await ensureFirebaseInitialized();
    if (!db) return;
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export interface FirebaseSignInResult {
  idToken: string;
  uid: string;
  email: string | null;
  phoneNumber: string | null;
  displayName: string | null;
  provider: 'google' | 'phone';
}

function extractFirebaseAuthCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
  return match ? match[1].toLowerCase() : '';
}

function formatFirebaseAuthError(err: unknown): Error {
  const code = extractFirebaseAuthCode(err);
  const host =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this domain';

  switch (code) {
    case 'auth/unauthorized-domain':
      return new Error(
        `Domain "${host}" is not authorized yet. Add "${host}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`
      );
    case 'auth/operation-not-allowed':
      return new Error(
        'Google sign-in is disabled in Firebase Console. Open Authentication -> Sign-in method and enable Google.'
      );
    case 'auth/popup-blocked':
      return new Error('Sign-in popup was blocked by your browser. Allow popups for this site and try again.');
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new Error('Google sign-in was cancelled before completion.');
    case 'auth/too-many-requests':
      return new Error('Too many attempts right now. Wait a few minutes before trying again.');
    default:
      return err instanceof Error ? err : new Error('Authentication failed. Please try again.');
  }
}

export async function signInWithGooglePopup(): Promise<FirebaseSignInResult> {
  const { auth } = await ensureFirebaseInitialized();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    const idToken = await cred.user.getIdToken();
    return {
      idToken,
      uid: cred.user.uid,
      email: cred.user.email,
      phoneNumber: cred.user.phoneNumber,
      displayName: cred.user.displayName,
      provider: 'google',
    };
  } catch (err) {
    throw formatFirebaseAuthError(err);
  }
}

export async function syncFirebaseUserDoc(params: {
  uid: string;
  username: string;
  role: 'consumer' | 'vendor' | 'admin';
  email?: string | null;
  phoneNumber?: string | null;
  authProvider: 'password' | 'google' | 'phone';
  msgVisible: boolean;
}): Promise<void> {
  const { auth, db } = await ensureFirebaseInitialized();
  if (!db) return;
  const current = auth.currentUser;
  if (!current || current.uid !== params.uid) return;
  const safeRole: 'consumer' | 'vendor' = params.role === 'vendor' ? 'vendor' : 'consumer';
  const cleanUsername = params.username.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 30) || 'Member';
  const publicPath = `users/${params.uid}/public/profile`;
  const publicRef = doc(db, 'users', params.uid, 'public', 'profile');
  const validUsername = cleanUsername.length >= 2 ? cleanUsername : 'Member';
  try {
    const existingPub = await getDoc(publicRef);
    if (existingPub.exists()) {
      await updateDoc(publicRef, {
        username: validUsername,
        role: safeRole,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(publicRef, {
        uid: params.uid,
        username: validUsername,
        role: safeRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, publicPath);
  }

  const privatePath = `users/${params.uid}/private/info`;
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');
  const privateUpdate: Record<string, unknown> = {
    authProvider: params.authProvider,
    msgVisible: Boolean(params.msgVisible),
    updatedAt: serverTimestamp(),
  };
  if (params.email) privateUpdate.email = params.email.slice(0, 254);
  if (params.phoneNumber) privateUpdate.phoneNumber = params.phoneNumber.slice(0, 24);
  try {
    const existingPriv = await getDoc(privateRef);
    if (existingPriv.exists()) {
      await updateDoc(privateRef, privateUpdate);
    } else {
      await setDoc(privateRef, {
        uid: params.uid,
        ...privateUpdate,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }
}

export async function firebaseSignOut(): Promise<void> {
  try {
    const authInstance = cachedAuth || (await ensureFirebaseInitialized()).auth;
    await signOut(authInstance);
  } catch {
    // ignore signout errors if Firebase was not initialized
  }
}

export { cachedDb as db };
