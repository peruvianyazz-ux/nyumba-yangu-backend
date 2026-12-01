import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app: FirebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth: Auth = getAuth(app);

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
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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

export async function signInWithGooglePopup(): Promise<FirebaseSignInResult> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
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
}

let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

export function clearPhoneRecaptcha(): void {
  if (activeRecaptchaVerifier) {
    try {
      activeRecaptchaVerifier.clear();
    } catch {
      // ignore cleanup error
    }
    activeRecaptchaVerifier = null;
  }
}

export async function startPhoneSignIn(
  phoneNumberRaw: string,
  containerId = 'maze-phone-recaptcha'
): Promise<ConfirmationResult> {
  const trimmed = phoneNumberRaw.trim();
  const normalized = trimmed.startsWith('+')
    ? trimmed
    : trimmed.startsWith('0') && trimmed.length === 10
      ? `+254${trimmed.slice(1)}`
      : trimmed.startsWith('254')
        ? `+${trimmed}`
        : `+${trimmed.replace(/\D+/g, '')}`;
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error('Enter a valid phone number in international format (e.g. +254712345678 or 0712345678)');
  }
  clearPhoneRecaptcha();
  activeRecaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
    size: 'invisible',
  });
  return signInWithPhoneNumber(auth, normalized, activeRecaptchaVerifier);
}

export async function confirmPhoneOtp(
  confirmation: ConfirmationResult,
  code: string
): Promise<FirebaseSignInResult> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Enter the 6-digit SMS verification code');
  }
  const cred = await confirmation.confirm(cleanCode);
  const idToken = await cred.user.getIdToken();
  clearPhoneRecaptcha();
  return {
    idToken,
    uid: cred.user.uid,
    email: cred.user.email,
    phoneNumber: cred.user.phoneNumber,
    displayName: cred.user.displayName,
    provider: 'phone',
  };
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
  const current = auth.currentUser;
  if (!current || current.uid !== params.uid) return;
  const safeRole: 'consumer' | 'vendor' = params.role === 'vendor' ? 'vendor' : 'consumer';
  const cleanUsername = params.username.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 30) || 'MazeUser';
  const publicPath = `users/${params.uid}/public/profile`;
  const publicRef = doc(db, 'users', params.uid, 'public', 'profile');
  const validUsername = cleanUsername.length >= 2 ? cleanUsername : 'MazeUser';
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
  clearPhoneRecaptcha();
  await signOut(auth).catch(() => undefined);
}
