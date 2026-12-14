import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  memoryLruGarbageCollector,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const FIRESTORE_QUOTA_UPGRADE_URL = `https://console.firebase.google.com/project/${encodeURIComponent(firebaseConfig.projectId)}/firestore/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)')}/data?openUpgradeDialog=true`;

const MEMORY_CACHE_SIZE_BYTES = 20 * 1024 * 1024;

function initDb(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          ignoreUndefinedProperties: true,
          localCache: memoryLocalCache({
            garbageCollector: memoryLruGarbageCollector({
              cacheSizeBytes: MEMORY_CACHE_SIZE_BYTES,
            }),
          }),
        },
        firebaseConfig.firestoreDatabaseId,
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = initDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

export function isFirestoreQuotaError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('free daily')
  );
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('could not reach cloud firestore backend')
  );
}

export function isFirestoreTransientError(error: unknown): boolean {
  return isFirestoreQuotaError(error) || isFirestoreOfflineError(error);
}

type FirestoreStatusListener = (message: string | null) => void;
const statusListeners = new Set<FirestoreStatusListener>();
let lastStatusMessage: string | null = null;

export function subscribeToFirestoreStatus(listener: FirestoreStatusListener): () => void {
  statusListeners.add(listener);
  if (lastStatusMessage) {
    listener(lastStatusMessage);
  }
  return () => {
    statusListeners.delete(listener);
  };
}

function emitFirestoreStatus(message: string | null): void {
  if (message === lastStatusMessage) return;
  lastStatusMessage = message;
  for (const listener of statusListeners) {
    listener(message);
  }
}

export function clearFirestoreStatus(): void {
  emitFirestoreStatus(null);
}

function buildErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): FirestoreErrorInfo {
  return {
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
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  if (isFirestoreQuotaError(error)) {
    const quotaNotice =
      'Daily free-tier Firebase Firestore read quota has been reached. Quota resets daily at midnight Pacific time.';
    emitFirestoreStatus(quotaNotice);
    throw new Error(quotaNotice);
  }
  if (isFirestoreOfflineError(error)) {
    const offlineNotice =
      'Unable to reach Firebase Firestore right now (database offline or daily quota limit reached). Showing cached data where available.';
    emitFirestoreStatus(offlineNotice);
    throw new Error(offlineNotice);
  }
  const errInfo = buildErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function handleFirestoreSubscriptionError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): void {
  if (isFirestoreQuotaError(error)) {
    emitFirestoreStatus(
      'Daily free-tier Firebase Firestore read quota has been reached. Showing cached data where available; quota resets daily at midnight Pacific time.',
    );
    return;
  }
  if (isFirestoreOfflineError(error)) {
    emitFirestoreStatus(
      'Unable to reach Firebase Firestore right now (offline or daily quota limit reached). Showing cached data where available.',
    );
    return;
  }
  const errInfo = buildErrorInfo(error, operationType, path);
  console.warn('Firestore subscription notice:', JSON.stringify(errInfo));
}

