import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  clearFirestoreStatus,
  db,
  handleFirestoreError,
  handleFirestoreSubscriptionError,
  isFirestoreTransientError,
  OperationType,
} from '../lib/firebase';
import {
  getPrimaryProductImage,
  parseProductImages,
  sanitizeString,
  serializeProductImages,
} from '../lib/assets';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  FIELD_LIMITS,
  type CartItemRecord,
  type Order,
  type OrderItem,
  type OrderShipment,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type Product,
  type ProductCategory,
  type ProductReview,
  type ProductStatus,
  type SellerPrivateInfo,
  type SellerStatus,
  type SellerStore,
  type ShippingAddress,
  type ShippingStatus,
  type UserAccount,
  type UserPrivateProfile,
  type UserRole,
  type WishlistItemRecord,
} from '../types/marketplace';

export interface PaginatedResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromCache?: boolean;
  hadTransientError?: boolean;
}

const DEFAULT_STOREFRONT_PAGE_SIZE = 24;
const DEFAULT_REVIEWS_PAGE_SIZE = 10;
const DEFAULT_ORDERS_PAGE_SIZE = 25;
const DEFAULT_SELLER_PRODUCTS_PAGE_SIZE = 20;
const DEFAULT_ADMIN_PAGE_SIZE = 25;

const PRODUCTS_CACHE_TTL_MS = 30 * 60 * 1000;
const SELLERS_CACHE_TTL_MS = 30 * 60 * 1000;
const USER_SESSION_CACHE_TTL_MS = 30 * 60 * 1000;
const CART_WISHLIST_CACHE_TTL_MS = 15 * 60 * 1000;
const PORTAL_DATA_CACHE_TTL_MS = 5 * 60 * 1000;

const PUBLIC_PRODUCTS_CACHE_KEY = 'ssc_cache_products_v2';
const LEGACY_PRODUCTS_CACHE_KEY = 'ssc_cache_products_v1';
const PUBLIC_SELLERS_CACHE_KEY = 'ssc_cache_sellers_v2';
const LEGACY_SELLERS_CACHE_KEY = 'ssc_cache_sellers_v1';

interface TimedCacheEntry<T> {
  data: T;
  cachedAt: number;
}

const memoryCache = new Map<string, TimedCacheEntry<unknown>>();
const productByIdCache = new Map<string, TimedCacheEntry<Product | null>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const bootstrappedUids = new Set<string>();

type StateListener<T> = (val: T) => void;
const cartListeners = new Map<string, Set<StateListener<CartItemRecord[]>>>();
const wishlistListeners = new Map<string, Set<StateListener<WishlistItemRecord[]>>>();
const userAccountListeners = new Map<string, Set<StateListener<UserAccount | null>>>();
const userPrivateListeners = new Map<string, Set<StateListener<UserPrivateProfile | null>>>();
const sellerStoreListeners = new Map<string, Set<StateListener<SellerStore | null>>>();

export type CatalogMutationEvent =
  | { type: 'upsertProduct'; product: Product }
  | { type: 'patchProduct'; productId: string; patch: Partial<Product> }
  | { type: 'removeProduct'; productId: string }
  | { type: 'decrementStock'; items: { productId: string; quantity: number }[] }
  | { type: 'refreshProducts' }
  | { type: 'refreshSellers' };

const catalogListeners = new Set<(event: CatalogMutationEvent) => void>();

function emitCatalogMutation(event: CatalogMutationEvent): void {
  for (const listener of catalogListeners) {
    listener(event);
  }
}

export function onCatalogMutation(listener: (event: CatalogMutationEvent) => void): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

function createSafeId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  // Reverse-timestamp IDs sort before legacy `prod_`/`ord_` IDs and keep newest records first without composite indexes
  if (prefix === 'prod' || prefix === 'ord') {
    const invTs = Math.max(0, 9999999999999 - Date.now())
      .toString()
      .padStart(13, '0');
    return `${prefix}-${invTs}-${raw}`.slice(0, FIELD_LIMITS.idMax);
  }
  return `${prefix}_${raw}`.slice(0, FIELD_LIMITS.idMax);
}

function getTimestampMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts === 'object') {
    const obj = ts as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      return obj.toMillis();
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1e6);
    }
  }
  return 0;
}

function sortByCreatedDesc<T extends { createdAt?: unknown }>(list: T[]): T[] {
  return [...list].sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
}

function normalizeProductRecord(raw: unknown): Product {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const resolvedImages = parseProductImages(
    typeof data.imageUrl === 'string' ? data.imageUrl : '',
    data.images ?? data.image ?? data.photoUrl ?? data.thumbnail,
  );
  const normalizedImageUrl =
    typeof data.imageUrl === 'string' && data.imageUrl.trim()
      ? data.imageUrl.trim()
      : serializeProductImages(resolvedImages);

  return {
    ...(data as unknown as Product),
    imageUrl: normalizedImageUrl,
    highlights: Array.isArray(data.highlights)
      ? data.highlights.filter((item): item is string => typeof item === 'string')
      : [],
    price: Number(data.price || 0),
    mrp: Number(data.mrp || data.price || 0),
    stock: Number(data.stock || 0),
    ratingAvg: Number(data.ratingAvg || 0),
    ratingCount: Number(data.ratingCount || 0),
  };
}

function readLocalStorageJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalStorageJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function readTimedCache<T>(
  key: string,
  ttlMs: number,
  allowStale = false,
): TimedCacheEntry<T> | null {
  const now = Date.now();
  const mem = memoryCache.get(key) as TimedCacheEntry<T> | undefined;
  if (mem) {
    if (allowStale || now - mem.cachedAt < ttlMs) {
      return mem;
    }
  }

  const stored = readLocalStorageJson<TimedCacheEntry<T>>(key);
  if (stored && typeof stored.cachedAt === 'number' && 'data' in stored) {
    memoryCache.set(key, stored);
    if (allowStale || now - stored.cachedAt < ttlMs) {
      return stored;
    }
  }
  return null;
}

function writeTimedCache<T>(key: string, data: T, persistToLocalStorage = true): void {
  const entry: TimedCacheEntry<T> = { data, cachedAt: Date.now() };
  memoryCache.set(key, entry);
  if (persistToLocalStorage) {
    writeLocalStorageJson(key, entry);
  }
}

function invalidateCacheByPrefix(prefix: string): void {
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
  if (typeof window !== 'undefined') {
    try {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

export function clearAdminCaches(): void {
  invalidateCacheByPrefix('admin_');
}

export function clearUserSessionCaches(): void {
  bootstrappedUids.clear();
  const privatePrefixes = [
    'ssc_user_session_',
    'ssc_seller_store_',
    'ssc_cart_cache_',
    'ssc_wishlist_cache_',
    'ssc_has_seller_',
    'ssc_bootstrapped_',
    'ssc_admin_bootstrapped_',
    'seller_private_info_',
    'seller_products_',
    'seller_orders_',
    'seller_shipment_',
    'buyer_orders_',
    'order_shipments_',
    'admin_',
  ];
  for (const prefix of privatePrefixes) {
    invalidateCacheByPrefix(prefix);
  }
}

export function invalidateOrderCachesForUser(uid: string): void {
  invalidateCacheByPrefix(`buyer_orders_${uid}`);
  invalidateCacheByPrefix('seller_orders_');
  invalidateCacheByPrefix('seller_shipment_');
  invalidateCacheByPrefix('order_shipments_');
  invalidateCacheByPrefix('admin_orders');
}

function runCoalesced<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

function emitToListeners<T>(map: Map<string, Set<StateListener<T>>>, key: string, value: T): void {
  const set = map.get(key);
  if (!set) return;
  for (const listener of set) {
    listener(value);
  }
}

function subscribeToMap<T>(
  map: Map<string, Set<StateListener<T>>>,
  key: string,
  listener: StateListener<T>,
): () => void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      map.delete(key);
    }
  };
}

async function getDocSmart<T = DocumentData>(
  ref: DocumentReference<DocumentData>,
  opType: OperationType,
  path: string,
): Promise<{ exists: boolean; data: T | null; fromCache: boolean }> {
  try {
    const snap = await getDoc(ref);
    if (!snap.metadata.fromCache) {
      clearFirestoreStatus();
    }
    return {
      exists: snap.exists(),
      data: snap.exists() ? (snap.data() as T) : null,
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    if (isFirestoreTransientError(error)) {
      handleFirestoreSubscriptionError(error, opType, path);
      try {
        const cachedSnap = await getDocFromCache(ref);
        return {
          exists: cachedSnap.exists(),
          data: cachedSnap.exists() ? (cachedSnap.data() as T) : null,
          fromCache: true,
        };
      } catch {
        return { exists: false, data: null, fromCache: true };
      }
    }
    throw error;
  }
}

async function getDocsSmart<T>(
  q: Query<DocumentData>,
  path: string,
): Promise<{
  items: T[];
  docs: QueryDocumentSnapshot<DocumentData>[];
  fromCache: boolean;
  hadTransientError: boolean;
}> {
  try {
    const snap = await getDocs(q);
    if (!snap.metadata.fromCache) {
      clearFirestoreStatus();
    }
    return {
      items: snap.docs.map((d) => d.data() as T),
      docs: snap.docs,
      fromCache: snap.metadata.fromCache,
      hadTransientError: false,
    };
  } catch (error) {
    if (isFirestoreTransientError(error)) {
      handleFirestoreSubscriptionError(error, OperationType.LIST, path);
      try {
        const cachedSnap = await getDocsFromCache(q);
        return {
          items: cachedSnap.docs.map((d) => d.data() as T),
          docs: cachedSnap.docs,
          fromCache: true,
          hadTransientError: true,
        };
      } catch {
        return {
          items: [],
          docs: [],
          fromCache: true,
          hadTransientError: true,
        };
      }
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// --- Local Reactive State Listeners (Zero Firestore Snapshot Reads) ---

export function onCartChanged(
  uid: string,
  listener: StateListener<CartItemRecord[]>,
): () => void {
  return subscribeToMap(cartListeners, uid, listener);
}

export function onWishlistChanged(
  uid: string,
  listener: StateListener<WishlistItemRecord[]>,
): () => void {
  return subscribeToMap(wishlistListeners, uid, listener);
}

export function onUserAccountChanged(
  uid: string,
  listener: StateListener<UserAccount | null>,
): () => void {
  return subscribeToMap(userAccountListeners, uid, listener);
}

export function onUserPrivateProfileChanged(
  uid: string,
  listener: StateListener<UserPrivateProfile | null>,
): () => void {
  return subscribeToMap(userPrivateListeners, uid, listener);
}

export function onSellerStoreChanged(
  uid: string,
  listener: StateListener<SellerStore | null>,
): () => void {
  return subscribeToMap(sellerStoreListeners, uid, listener);
}

// --- User Account & Bootstrapping (Consolidated Single-Read + Persistent Cache) ---

export interface UserSessionBootstrapData {
  account: UserAccount | null;
  privateProfile: UserPrivateProfile | null;
  sellerStore: SellerStore | null;
}

function getUserCacheKey(uid: string): string {
  return `ssc_user_session_v1_${uid}`;
}

function getSellerCacheKey(uid: string): string {
  return `ssc_seller_store_v1_${uid}`;
}

function getHasSellerFlagKey(uid: string): string {
  return `ssc_has_seller_${uid}`;
}

function getBootstrappedStorageKey(uid: string): string {
  return `ssc_bootstrapped_v2_${uid}`;
}

function getAdminBootstrappedStorageKey(uid: string): string {
  return `ssc_admin_bootstrapped_v1_${uid}`;
}

export async function ensureAndLoadUserSessionData(
  firebaseUser: FirebaseUser,
  forceRefresh = false,
): Promise<UserSessionBootstrapData> {
  const uid = firebaseUser.uid;
  return runCoalesced(`userSession:${uid}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    const userCacheKey = getUserCacheKey(uid);
    const sellerCacheKey = getSellerCacheKey(uid);
    const bootstrapKey = getBootstrappedStorageKey(uid);

    const isAlreadyBootstrapped =
      bootstrappedUids.has(uid) ||
      (typeof window !== 'undefined' && window.localStorage.getItem(bootstrapKey) === '1');

    if (!forceRefresh && isAlreadyBootstrapped) {
      const cachedUser = readTimedCache<{
        account: UserAccount | null;
        privateProfile: UserPrivateProfile | null;
      }>(userCacheKey, USER_SESSION_CACHE_TTL_MS, false);
      if (cachedUser && cachedUser.data.account) {
        const cachedSeller = readTimedCache<SellerStore | null>(
          sellerCacheKey,
          USER_SESSION_CACHE_TTL_MS,
          false,
        );
        return {
          account: cachedUser.data.account,
          privateProfile: cachedUser.data.privateProfile,
          sellerStore: cachedSeller ? cachedSeller.data : null,
        };
      }
    }

    const email = sanitizeString(firebaseUser.email || '', FIELD_LIMITS.emailMax);
    const isBootstrapAdmin =
      email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() && firebaseUser.emailVerified;

    // 1. Ensure bootstrap admin doc only if not already recorded in localStorage
    if (isBootstrapAdmin) {
      const adminDoneKey = getAdminBootstrappedStorageKey(uid);
      const adminAlreadyDone =
        typeof window !== 'undefined' && window.localStorage.getItem(adminDoneKey) === '1';
      if (!adminAlreadyDone) {
        const adminRef = doc(db, 'admins', uid);
        try {
          const adminRes = await getDocSmart(adminRef, OperationType.GET, `admins/${uid}`);
          if (!adminRes.exists && !adminRes.fromCache) {
            await setDoc(adminRef, {
              uid,
              email,
              grantedBy: 'system-bootstrap',
              createdAt: serverTimestamp(),
            });
          }
          if (typeof window !== 'undefined' && (adminRes.exists || !adminRes.fromCache)) {
            try {
              window.localStorage.setItem(adminDoneKey, '1');
            } catch {
              // Ignore storage quota
            }
          }
        } catch (error) {
          if (isFirestoreTransientError(error)) {
            handleFirestoreSubscriptionError(error, OperationType.WRITE, `admins/${uid}`);
          } else {
            handleFirestoreError(error, OperationType.WRITE, `admins/${uid}`);
          }
        }
      }
    }

    // 2. Load (and create if missing) users/{uid} in ONE read instead of getDoc + onSnapshot
    const userRef = doc(db, 'users', uid);
    let account: UserAccount | null = null;
    try {
      const userRes = await getDocSmart<UserAccount>(userRef, OperationType.GET, `users/${uid}`);
      const fallbackName = email.includes('@') ? email.split('@')[0] : 'SSC Member';
      const displayName = sanitizeString(
        firebaseUser.displayName || fallbackName,
        FIELD_LIMITS.displayNameMax,
      );

      if (!userRes.exists && !userRes.fromCache) {
        const nowTs = Timestamp.now();
        const accountPayload: Record<string, unknown> = {
          uid,
          displayName,
          role: isBootstrapAdmin ? 'admin' : 'buyer',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (firebaseUser.photoURL) {
          accountPayload.photoURL = sanitizeString(firebaseUser.photoURL, FIELD_LIMITS.photoUrlMax);
        }
        await setDoc(userRef, accountPayload);
        account = {
          uid,
          displayName,
          photoURL: firebaseUser.photoURL
            ? sanitizeString(firebaseUser.photoURL, FIELD_LIMITS.photoUrlMax)
            : undefined,
          role: isBootstrapAdmin ? 'admin' : 'buyer',
          createdAt: nowTs,
          updatedAt: nowTs,
        };
      } else if (userRes.data) {
        account = userRes.data;
        if (isBootstrapAdmin && account.role !== 'admin' && !userRes.fromCache) {
          await updateDoc(userRef, {
            role: 'admin',
            updatedAt: serverTimestamp(),
          });
          account = { ...account, role: 'admin' };
        }
      }
    } catch (error) {
      if (isFirestoreTransientError(error)) {
        handleFirestoreSubscriptionError(error, OperationType.GET, `users/${uid}`);
      } else {
        handleFirestoreError(error, OperationType.GET, `users/${uid}`);
      }
    }

    // 3. Load (and create if missing) private profile in ONE read
    const privateRef = doc(db, 'users', uid, 'private', 'profile');
    let privateProfile: UserPrivateProfile | null = null;
    try {
      const privateRes = await getDocSmart<UserPrivateProfile>(
        privateRef,
        OperationType.GET,
        `users/${uid}/private/profile`,
      );
      if (!privateRes.exists && !privateRes.fromCache && email) {
        await setDoc(privateRef, {
          uid,
          email,
          updatedAt: serverTimestamp(),
        });
        privateProfile = {
          uid,
          email,
          updatedAt: Timestamp.now(),
        };
      } else if (privateRes.data) {
        privateProfile = privateRes.data;
      }
    } catch (error) {
      if (isFirestoreTransientError(error)) {
        handleFirestoreSubscriptionError(error, OperationType.GET, `users/${uid}/private/profile`);
      } else {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/private/profile`);
      }
    }

    // Fall back to stale cached profile if quota prevented reading
    if (!account || !privateProfile) {
      const staleUser = readTimedCache<{
        account: UserAccount | null;
        privateProfile: UserPrivateProfile | null;
      }>(userCacheKey, USER_SESSION_CACHE_TTL_MS, true);
      if (staleUser) {
        if (!account) account = staleUser.data.account;
        if (!privateProfile) privateProfile = staleUser.data.privateProfile;
      }
    }

    if (account) {
      writeTimedCache(userCacheKey, { account, privateProfile }, true);
      bootstrappedUids.add(uid);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(bootstrapKey, '1');
        } catch {
          // Ignore storage quota
        }
      }
    }

    // 4. Lazy Seller Store check: skip reading sellers/{uid} for pure buyers unless known seller
    const hasSellerFlag =
      typeof window !== 'undefined' &&
      window.localStorage.getItem(getHasSellerFlagKey(uid)) === '1';
    let sellerStore: SellerStore | null = null;

    if (account?.role === 'seller' || account?.role === 'admin' || hasSellerFlag) {
      sellerStore = await loadSellerStoreForUser(uid, forceRefresh);
    }

    return {
      account,
      privateProfile,
      sellerStore,
    };
  });
}

export async function loadSellerStoreForUser(
  uid: string,
  forceRefresh = false,
): Promise<SellerStore | null> {
  return runCoalesced(`sellerStore:${uid}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    const cacheKey = getSellerCacheKey(uid);
    if (!forceRefresh) {
      const cached = readTimedCache<SellerStore | null>(cacheKey, USER_SESSION_CACHE_TTL_MS, false);
      if (cached) {
        return cached.data;
      }
    }

    try {
      const res = await getDocSmart<SellerStore>(
        doc(db, 'sellers', uid),
        OperationType.GET,
        `sellers/${uid}`,
      );
      if (res.data) {
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(getHasSellerFlagKey(uid), '1');
          } catch {
            // Ignore storage quota
          }
        }
        writeTimedCache(cacheKey, res.data, true);
        emitToListeners(sellerStoreListeners, uid, res.data);
        return res.data;
      }
      if (!res.fromCache) {
        writeTimedCache(cacheKey, null, true);
        emitToListeners(sellerStoreListeners, uid, null);
        return null;
      }
    } catch (error) {
      if (!isFirestoreTransientError(error)) {
        handleFirestoreSubscriptionError(error, OperationType.GET, `sellers/${uid}`);
      }
    }

    const stale = readTimedCache<SellerStore | null>(cacheKey, USER_SESSION_CACHE_TTL_MS, true);
    return stale ? stale.data : null;
  });
}

export async function saveUserPrivateProfile(
  uid: string,
  email: string,
  fields: {
    displayName: string;
    phone: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  },
): Promise<void> {
  const batch = writeBatch(db);
  const cleanDisplayName = sanitizeString(
    fields.displayName || 'SSC Member',
    FIELD_LIMITS.displayNameMax,
  );
  const userRef = doc(db, 'users', uid);
  batch.update(userRef, {
    displayName: cleanDisplayName,
    updatedAt: serverTimestamp(),
  });

  const privateRef = doc(db, 'users', uid, 'private', 'profile');
  const cleanEmail = sanitizeString(email, FIELD_LIMITS.emailMax);
  const payload: Record<string, unknown> = {
    uid,
    email: cleanEmail,
    updatedAt: serverTimestamp(),
  };
  if (fields.phone.trim()) payload.phone = sanitizeString(fields.phone, FIELD_LIMITS.phoneMax);
  if (fields.addressLine1.trim()) {
    payload.addressLine1 = sanitizeString(fields.addressLine1, FIELD_LIMITS.addressLineMax);
  }
  if (fields.city.trim()) payload.city = sanitizeString(fields.city, FIELD_LIMITS.cityStateMax);
  if (fields.state.trim()) payload.state = sanitizeString(fields.state, FIELD_LIMITS.cityStateMax);
  if (fields.postalCode.trim()) {
    payload.postalCode = sanitizeString(fields.postalCode, FIELD_LIMITS.postalCodeMax);
  }
  if (fields.country.trim()) {
    payload.country = sanitizeString(fields.country, FIELD_LIMITS.countryMax);
  }
  batch.set(privateRef, payload, { merge: false });

  try {
    await batch.commit();

    // Update local cache & listeners immediately (0 extra reads)
    const userCacheKey = getUserCacheKey(uid);
    const existing = readTimedCache<{
      account: UserAccount | null;
      privateProfile: UserPrivateProfile | null;
    }>(userCacheKey, USER_SESSION_CACHE_TTL_MS, true);

    const nowTs = Timestamp.now();
    const updatedAccount: UserAccount | null = existing?.data.account
      ? { ...existing.data.account, displayName: cleanDisplayName, updatedAt: nowTs }
      : null;
    const updatedPrivate: UserPrivateProfile = {
      uid,
      email: cleanEmail,
      phone: payload.phone as string | undefined,
      addressLine1: payload.addressLine1 as string | undefined,
      city: payload.city as string | undefined,
      state: payload.state as string | undefined,
      postalCode: payload.postalCode as string | undefined,
      country: payload.country as string | undefined,
      updatedAt: nowTs,
    };

    writeTimedCache(
      userCacheKey,
      { account: updatedAccount, privateProfile: updatedPrivate },
      true,
    );
    if (updatedAccount) {
      emitToListeners(userAccountListeners, uid, updatedAccount);
    }
    emitToListeners(userPrivateListeners, uid, updatedPrivate);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/profile`);
  }
}

// --- Sellers ---

export async function fetchSellerPrivateInfo(
  uid: string,
  forceRefresh = false,
): Promise<SellerPrivateInfo | null> {
  return runCoalesced(`sellerPrivateInfo:${uid}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    const cacheKey = `seller_private_info_${uid}`;
    if (!forceRefresh) {
      const cached = readTimedCache<SellerPrivateInfo | null>(
        cacheKey,
        USER_SESSION_CACHE_TTL_MS,
        false,
      );
      if (cached) return cached.data;
    }

    try {
      const res = await getDocSmart<SellerPrivateInfo>(
        doc(db, 'sellers', uid, 'private', 'info'),
        OperationType.GET,
        `sellers/${uid}/private/info`,
      );
      if (res.data || !res.fromCache) {
        writeTimedCache(cacheKey, res.data, false);
        return res.data;
      }
    } catch (error) {
      if (!isFirestoreTransientError(error)) {
        handleFirestoreSubscriptionError(error, OperationType.GET, `sellers/${uid}/private/info`);
      }
    }

    const stale = readTimedCache<SellerPrivateInfo | null>(
      cacheKey,
      USER_SESSION_CACHE_TTL_MS,
      true,
    );
    return stale ? stale.data : null;
  });
}

export async function fetchApprovedSellers(forceRefresh = false): Promise<SellerStore[]> {
  return runCoalesced(`approvedSellers:${forceRefresh ? 'force' : 'cached'}`, async () => {
    if (!forceRefresh) {
      const cached = readTimedCache<SellerStore[]>(
        PUBLIC_SELLERS_CACHE_KEY,
        SELLERS_CACHE_TTL_MS,
        false,
      );
      if (cached) return cached.data;
    }

    const q = query(
      collection(db, 'sellers'),
      where('status', '==', 'approved'),
      limit(50),
    );
    const res = await getDocsSmart<SellerStore>(q, 'sellers');
    if (!res.hadTransientError && (res.items.length > 0 || !res.fromCache)) {
      const sorted = sortByCreatedDesc(res.items);
      writeTimedCache(PUBLIC_SELLERS_CACHE_KEY, sorted, true);
      return sorted;
    }

    const staleV2 = readTimedCache<SellerStore[]>(
      PUBLIC_SELLERS_CACHE_KEY,
      SELLERS_CACHE_TTL_MS,
      true,
    );
    if (staleV2 && staleV2.data.length > 0) return staleV2.data;
    const legacy = readLocalStorageJson<SellerStore[]>(LEGACY_SELLERS_CACHE_KEY);
    return legacy || sortByCreatedDesc(res.items);
  });
}

export async function registerOrUpdateSeller(
  uid: string,
  isAdminUser: boolean,
  existingStore: SellerStore | null,
  input: {
    storeName: string;
    tagline: string;
    categoryFocus: string;
    businessEmail: string;
    businessPhone: string;
    taxId?: string;
  },
): Promise<SellerStore> {
  const storeRef = doc(db, 'sellers', uid);
  const infoRef = doc(db, 'sellers', uid, 'private', 'info');

  const cleanStoreName = sanitizeString(input.storeName, FIELD_LIMITS.storeNameMax);
  const cleanTagline = sanitizeString(input.tagline, FIELD_LIMITS.taglineMax);
  const cleanCategoryFocus = sanitizeString(input.categoryFocus, FIELD_LIMITS.categoryFocusMax);
  const cleanBusinessEmail = sanitizeString(input.businessEmail, FIELD_LIMITS.emailMax);
  const cleanBusinessPhone = sanitizeString(input.businessPhone, FIELD_LIMITS.phoneMax);
  const cleanTaxId = input.taxId?.trim()
    ? sanitizeString(input.taxId, FIELD_LIMITS.taxIdMax)
    : undefined;

  try {
    if (!existingStore) {
      await setDoc(storeRef, {
        uid,
        storeName: cleanStoreName,
        tagline: cleanTagline,
        categoryFocus: cleanCategoryFocus,
        status: isAdminUser ? 'approved' : 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(storeRef, {
        storeName: cleanStoreName,
        tagline: cleanTagline,
        categoryFocus: cleanCategoryFocus,
        updatedAt: serverTimestamp(),
      });
    }

    const infoPayload: Record<string, unknown> = {
      uid,
      businessEmail: cleanBusinessEmail,
      businessPhone: cleanBusinessPhone,
      updatedAt: serverTimestamp(),
    };
    if (cleanTaxId) {
      infoPayload.taxId = cleanTaxId;
    }
    await setDoc(infoRef, infoPayload, { merge: false });

    const nowTs = Timestamp.now();
    const updatedStore: SellerStore = {
      uid,
      storeName: cleanStoreName,
      tagline: cleanTagline,
      categoryFocus: cleanCategoryFocus,
      status: existingStore ? existingStore.status : isAdminUser ? 'approved' : 'pending',
      createdAt: existingStore?.createdAt || nowTs,
      updatedAt: nowTs,
    };
    const updatedInfo: SellerPrivateInfo = {
      uid,
      businessEmail: cleanBusinessEmail,
      businessPhone: cleanBusinessPhone,
      taxId: cleanTaxId,
      updatedAt: nowTs,
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(getHasSellerFlagKey(uid), '1');
      } catch {
        // Ignore storage quota
      }
    }
    writeTimedCache(getSellerCacheKey(uid), updatedStore, true);
    writeTimedCache(`seller_private_info_${uid}`, updatedInfo, false);
    emitToListeners(sellerStoreListeners, uid, updatedStore);
    invalidateCacheByPrefix(PUBLIC_SELLERS_CACHE_KEY);
    invalidateCacheByPrefix('admin_sellers');
    if (updatedStore.status === 'approved') {
      emitCatalogMutation({ type: 'refreshSellers' });
    }
    return updatedStore;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sellers/${uid}`);
  }
}

// --- Products (Paginated + TTL Cached) ---

export async function fetchActiveProductsPage(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResult<Product>> {
  const pageSize = options?.pageSize ?? DEFAULT_STOREFRONT_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;

  if (!cursor) {
    return runCoalesced(
      `activeProducts:page1:${pageSize}:${forceRefresh ? 'force' : 'cached'}`,
      async () => {
        if (!forceRefresh) {
          const cached = readTimedCache<Product[]>(
            PUBLIC_PRODUCTS_CACHE_KEY,
            PRODUCTS_CACHE_TTL_MS,
            false,
          );
          if (cached && cached.data.length > 0) {
            for (const p of cached.data) {
              productByIdCache.set(p.id, { data: p, cachedAt: cached.cachedAt });
            }
            return {
              items: cached.data,
              lastDoc: null,
              hasMore: cached.data.length >= pageSize,
              fromCache: true,
            };
          }
        }

        const q = query(
          collection(db, 'products'),
          where('status', '==', 'active'),
          limit(pageSize),
        );
        const res = await getDocsSmart<Product>(q, 'products');
        const normalizedItems = res.items.map(normalizeProductRecord);
        if (!res.hadTransientError && (normalizedItems.length > 0 || !res.fromCache)) {
          const sorted = sortByCreatedDesc(normalizedItems);
          writeTimedCache(PUBLIC_PRODUCTS_CACHE_KEY, sorted, true);
          const now = Date.now();
          for (const p of sorted) {
            productByIdCache.set(p.id, { data: p, cachedAt: now });
          }
          return {
            items: sorted,
            lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
            hasMore: res.docs.length === pageSize,
            fromCache: res.fromCache,
          };
        }

        const staleV2 = readTimedCache<Product[]>(
          PUBLIC_PRODUCTS_CACHE_KEY,
          PRODUCTS_CACHE_TTL_MS,
          true,
        );
        if (staleV2 && staleV2.data.length > 0) {
          return {
            items: staleV2.data.map(normalizeProductRecord),
            lastDoc: null,
            hasMore: false,
            fromCache: true,
            hadTransientError: true,
          };
        }
        const legacy = readLocalStorageJson<Product[]>(LEGACY_PRODUCTS_CACHE_KEY);
        if (legacy && legacy.length > 0) {
          return {
            items: legacy.map(normalizeProductRecord),
            lastDoc: null,
            hasMore: false,
            fromCache: true,
            hadTransientError: true,
          };
        }
        const fallbackSorted = sortByCreatedDesc(normalizedItems);
        return {
          items: fallbackSorted,
          lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
          hasMore: res.docs.length === pageSize,
          fromCache: res.fromCache,
          hadTransientError: res.hadTransientError,
        };
      },
    );
  }

  // Subsequent page load (pagination via startAfter)
  const nextQuery = query(
    collection(db, 'products'),
    where('status', '==', 'active'),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<Product>(nextQuery, 'products');
  const sorted = sortByCreatedDesc(res.items.map(normalizeProductRecord));
  const now = Date.now();
  for (const p of sorted) {
    productByIdCache.set(p.id, { data: p, cachedAt: now });
  }
  return {
    items: sorted,
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

export async function getActiveProductById(productId: string): Promise<Product | null> {
  const path = `products/${productId}`;
  const now = Date.now();
  const cachedById = productByIdCache.get(productId);
  if (cachedById && now - cachedById.cachedAt < PRODUCTS_CACHE_TTL_MS) {
    return cachedById.data;
  }

  const cachedList = readTimedCache<Product[]>(
    PUBLIC_PRODUCTS_CACHE_KEY,
    PRODUCTS_CACHE_TTL_MS,
    true,
  );
  const foundInList = cachedList?.data.find((p) => p.id === productId && p.status === 'active');
  if (foundInList) {
    productByIdCache.set(productId, { data: foundInList, cachedAt: now });
    return foundInList;
  }

  return runCoalesced(`productById:${productId}`, async () => {
    try {
      const res = await getDocSmart<Product>(doc(db, 'products', productId), OperationType.GET, path);
      const activeProd =
        res.data && res.data.status === 'active' ? normalizeProductRecord(res.data) : null;
      if (activeProd || !res.fromCache) {
        productByIdCache.set(productId, { data: activeProd, cachedAt: Date.now() });
      }
      return activeProd;
    } catch (error) {
      if (isFirestoreTransientError(error)) {
        handleFirestoreSubscriptionError(error, OperationType.GET, path);
        const legacy = readLocalStorageJson<Product[]>(LEGACY_PRODUCTS_CACHE_KEY);
        return legacy?.find((p) => p.id === productId && p.status === 'active') || null;
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

export async function fetchSellerProductsPage(
  sellerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    forceRefresh?: boolean;
  },
): Promise<PaginatedResult<Product>> {
  const pageSize = options?.pageSize ?? DEFAULT_SELLER_PRODUCTS_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;
  const cacheKey = `seller_products_${sellerId}`;

  if (!cursor) {
    return runCoalesced(`sellerProducts:${sellerId}:${forceRefresh ? 'force' : 'cached'}`, async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<PaginatedResult<Product>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }

      const q = query(
        collection(db, 'products'),
        where('sellerId', '==', sellerId),
        limit(pageSize),
      );
      const res = await getDocsSmart<Product>(q, 'products');
      const result: PaginatedResult<Product> = {
        items: sortByCreatedDesc(res.items.map(normalizeProductRecord)),
        lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
        hasMore: res.docs.length === pageSize,
        fromCache: res.fromCache,
        hadTransientError: res.hadTransientError,
      };
      if (!res.hadTransientError) {
        writeTimedCache(cacheKey, result, false);
      } else {
        const stale = readTimedCache<PaginatedResult<Product>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          true,
        );
        if (stale) return { ...stale.data, fromCache: true, hadTransientError: true };
      }
      return result;
    });
  }

  const nextQuery = query(
    collection(db, 'products'),
    where('sellerId', '==', sellerId),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<Product>(nextQuery, 'products');
  return {
    items: sortByCreatedDesc(res.items.map(normalizeProductRecord)),
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

function invalidateProductCaches(productId?: string, sellerId?: string): void {
  if (productId) productByIdCache.delete(productId);
  invalidateCacheByPrefix(PUBLIC_PRODUCTS_CACHE_KEY);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PUBLIC_PRODUCTS_CACHE_KEY);
    } catch {
      // Ignore
    }
  }
  if (sellerId) {
    invalidateCacheByPrefix(`seller_products_${sellerId}`);
  } else {
    invalidateCacheByPrefix('seller_products_');
  }
  invalidateCacheByPrefix('admin_products');
}

export async function createProduct(input: {
  sellerId: string;
  sellerStoreName: string;
  title: string;
  brand: string;
  category: ProductCategory;
  description: string;
  price: number;
  mrp: number;
  stock: number;
  imageUrl: string;
  highlights: string[];
  status: ProductStatus;
}): Promise<Product> {
  const id = createSafeId('prod');
  const cleanHighlights = input.highlights
    .map((h) => sanitizeString(h, FIELD_LIMITS.highlightItemMax))
    .filter(Boolean)
    .slice(0, FIELD_LIMITS.highlightsMaxCount);

  const safePrice = Math.max(1, Math.min(10000000, Math.round(input.price)));
  const safeMrp = Math.max(safePrice, Math.min(10000000, Math.round(input.mrp)));
  const safeStock = Math.max(0, Math.min(100000, Math.floor(input.stock)));
  const cleanSellerStore = sanitizeString(input.sellerStoreName, FIELD_LIMITS.storeNameMax);
  const cleanTitle = sanitizeString(input.title, FIELD_LIMITS.productTitleMax);
  const cleanBrand = sanitizeString(input.brand, FIELD_LIMITS.brandMax);
  const cleanDescription = sanitizeString(input.description, FIELD_LIMITS.descriptionMax);
  const cleanImageUrl = sanitizeString(input.imageUrl, FIELD_LIMITS.imageUrlMax);

  try {
    await setDoc(doc(db, 'products', id), {
      id,
      sellerId: input.sellerId,
      sellerStoreName: cleanSellerStore,
      title: cleanTitle,
      brand: cleanBrand,
      category: input.category,
      description: cleanDescription,
      price: safePrice,
      mrp: safeMrp,
      stock: safeStock,
      imageUrl: cleanImageUrl,
      highlights: cleanHighlights,
      status: input.status,
      ratingAvg: 0,
      ratingCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowTs = Timestamp.now();
    const created: Product = {
      id,
      sellerId: input.sellerId,
      sellerStoreName: cleanSellerStore,
      title: cleanTitle,
      brand: cleanBrand,
      category: input.category,
      description: cleanDescription,
      price: safePrice,
      mrp: safeMrp,
      stock: safeStock,
      imageUrl: cleanImageUrl,
      highlights: cleanHighlights,
      status: input.status,
      ratingAvg: 0,
      ratingCount: 0,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    invalidateProductCaches(id, input.sellerId);
    if (created.status === 'active') {
      emitCatalogMutation({ type: 'upsertProduct', product: created });
    }
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `products/${id}`);
  }
}

export async function updateProduct(
  productId: string,
  input: {
    sellerStoreName: string;
    title: string;
    brand: string;
    category: ProductCategory;
    description: string;
    price: number;
    mrp: number;
    stock: number;
    imageUrl: string;
    highlights: string[];
    status: ProductStatus;
  },
): Promise<void> {
  const cleanHighlights = input.highlights
    .map((h) => sanitizeString(h, FIELD_LIMITS.highlightItemMax))
    .filter(Boolean)
    .slice(0, FIELD_LIMITS.highlightsMaxCount);

  const safePrice = Math.max(1, Math.min(10000000, Math.round(input.price)));
  const safeMrp = Math.max(safePrice, Math.min(10000000, Math.round(input.mrp)));
  const safeStock = Math.max(0, Math.min(100000, Math.floor(input.stock)));
  const cleanSellerStoreName = sanitizeString(input.sellerStoreName, FIELD_LIMITS.storeNameMax);
  const cleanTitle = sanitizeString(input.title, FIELD_LIMITS.productTitleMax);
  const cleanBrand = sanitizeString(input.brand, FIELD_LIMITS.brandMax);
  const cleanDescription = sanitizeString(input.description, FIELD_LIMITS.descriptionMax);
  const cleanImageUrl = sanitizeString(input.imageUrl, FIELD_LIMITS.imageUrlMax);

  try {
    await updateDoc(doc(db, 'products', productId), {
      sellerStoreName: cleanSellerStoreName,
      title: cleanTitle,
      brand: cleanBrand,
      category: input.category,
      description: cleanDescription,
      price: safePrice,
      mrp: safeMrp,
      stock: safeStock,
      imageUrl: cleanImageUrl,
      highlights: cleanHighlights,
      status: input.status,
      updatedAt: serverTimestamp(),
    });
    invalidateProductCaches(productId);
    if (input.status === 'active') {
      emitCatalogMutation({
        type: 'patchProduct',
        productId,
        patch: {
          sellerStoreName: cleanSellerStoreName,
          title: cleanTitle,
          brand: cleanBrand,
          category: input.category,
          description: cleanDescription,
          price: safePrice,
          mrp: safeMrp,
          stock: safeStock,
          imageUrl: cleanImageUrl,
          highlights: cleanHighlights,
          status: input.status,
          updatedAt: Timestamp.now(),
        },
      });
    } else {
      emitCatalogMutation({ type: 'removeProduct', productId });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function deleteProduct(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
    invalidateProductCaches(productId);
    emitCatalogMutation({ type: 'removeProduct', productId });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

// --- Reviews (Paginated + Skip When ratingCount === 0) ---

export async function fetchProductReviewsPage(
  productId: string,
  options?: {
    ratingCount?: number;
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    forceRefresh?: boolean;
  },
): Promise<PaginatedResult<ProductReview>> {
  const pageSize = options?.pageSize ?? DEFAULT_REVIEWS_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;
  const cacheKey = `reviews_${productId}`;

  if (!cursor) {
    if (!forceRefresh && options?.ratingCount === 0) {
      return { items: [], lastDoc: null, hasMore: false, fromCache: true };
    }

    return runCoalesced(`reviews:${productId}:${forceRefresh ? 'force' : 'cached'}`, async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<PaginatedResult<ProductReview>>(
          cacheKey,
          PRODUCTS_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }

      const q = query(
        collection(db, 'products', productId, 'reviews'),
        where('productId', '==', productId),
        limit(pageSize),
      );
      const res = await getDocsSmart<ProductReview>(q, `products/${productId}/reviews`);
      const result: PaginatedResult<ProductReview> = {
        items: sortByCreatedDesc(res.items),
        lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
        hasMore: res.docs.length === pageSize,
        fromCache: res.fromCache,
      };
      if (!res.hadTransientError) {
        writeTimedCache(cacheKey, result, false);
      }
      return result;
    });
  }

  const nextQuery = query(
    collection(db, 'products', productId, 'reviews'),
    where('productId', '==', productId),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<ProductReview>(nextQuery, `products/${productId}/reviews`);
  return {
    items: sortByCreatedDesc(res.items),
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

export async function submitProductReview(input: {
  product: Product;
  buyerId: string;
  buyerName: string;
  rating: number;
  title: string;
  comment: string;
}): Promise<ProductReview> {
  const { product, buyerId } = input;
  const reviewRef = doc(db, 'products', product.id, 'reviews', buyerId);
  const productRef = doc(db, 'products', product.id);

  const clampedRating = Math.max(1, Math.min(5, Math.round(input.rating)));
  const nextCount = product.ratingCount + 1;
  const nextAvg = Number(
    ((product.ratingAvg * product.ratingCount + clampedRating) / nextCount).toFixed(2),
  );
  const cleanBuyerName = sanitizeString(input.buyerName, FIELD_LIMITS.displayNameMax);
  const cleanTitle = sanitizeString(input.title, FIELD_LIMITS.reviewTitleMax);
  const cleanComment = sanitizeString(input.comment, FIELD_LIMITS.reviewCommentMax);

  const batch = writeBatch(db);
  batch.set(reviewRef, {
    id: buyerId,
    productId: product.id,
    buyerId,
    buyerName: cleanBuyerName,
    rating: clampedRating,
    title: cleanTitle,
    comment: cleanComment,
    createdAt: serverTimestamp(),
  });
  batch.update(productRef, {
    ratingAvg: nextAvg,
    ratingCount: nextCount,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    const createdReview: ProductReview = {
      id: buyerId,
      productId: product.id,
      buyerId,
      buyerName: cleanBuyerName,
      rating: clampedRating,
      title: cleanTitle,
      comment: cleanComment,
      createdAt: Timestamp.now(),
    };
    invalidateCacheByPrefix(`reviews_${product.id}`);
    invalidateProductCaches(product.id);
    emitCatalogMutation({
      type: 'patchProduct',
      productId: product.id,
      patch: { ratingAvg: nextAvg, ratingCount: nextCount },
    });
    return createdReview;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${product.id}/reviews/${buyerId}`);
  }
}

// --- Cart & Wishlist (Cached Reads + Reactive Local Sync) ---

function getCartCacheKey(uid: string): string {
  return `ssc_cart_cache_v1_${uid}`;
}

function getWishlistCacheKey(uid: string): string {
  return `ssc_wishlist_cache_v1_${uid}`;
}

export async function fetchCartItems(
  uid: string,
  forceRefresh = false,
): Promise<CartItemRecord[]> {
  return runCoalesced(`cart:${uid}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    const cacheKey = getCartCacheKey(uid);
    if (!forceRefresh) {
      const cached = readTimedCache<CartItemRecord[]>(
        cacheKey,
        CART_WISHLIST_CACHE_TTL_MS,
        false,
      );
      if (cached) return cached.data;
    }

    const q = query(collection(db, 'carts', uid, 'items'), limit(50));
    const res = await getDocsSmart<CartItemRecord>(q, `carts/${uid}/items`);
    if (!res.hadTransientError) {
      writeTimedCache(cacheKey, res.items, true);
      return res.items;
    }

    const stale = readTimedCache<CartItemRecord[]>(cacheKey, CART_WISHLIST_CACHE_TTL_MS, true);
    return stale ? stale.data : res.items;
  });
}

export async function setCartItemQuantity(
  uid: string,
  productId: string,
  quantity: number,
  existsInCart: boolean,
): Promise<void> {
  const itemRef = doc(db, 'carts', uid, 'items', productId);
  const path = `carts/${uid}/items/${productId}`;
  const cacheKey = getCartCacheKey(uid);
  const cached = readTimedCache<CartItemRecord[]>(cacheKey, CART_WISHLIST_CACHE_TTL_MS, true);
  const currentList = cached ? [...cached.data] : [];

  try {
    if (quantity <= 0) {
      await deleteDoc(itemRef);
      const nextList = currentList.filter((item) => item.productId !== productId);
      writeTimedCache(cacheKey, nextList, true);
      emitToListeners(cartListeners, uid, nextList);
      return;
    }
    const clamped = Math.max(1, Math.min(99, Math.floor(quantity)));
    if (existsInCart) {
      await updateDoc(itemRef, {
        quantity: clamped,
        addedAt: serverTimestamp(),
      });
    } else {
      await setDoc(itemRef, {
        productId,
        quantity: clamped,
        addedAt: serverTimestamp(),
      });
    }
    const nowTs = Timestamp.now();
    const idx = currentList.findIndex((item) => item.productId === productId);
    if (idx >= 0) {
      currentList[idx] = { productId, quantity: clamped, addedAt: nowTs };
    } else {
      currentList.push({ productId, quantity: clamped, addedAt: nowTs });
    }
    writeTimedCache(cacheKey, currentList, true);
    emitToListeners(cartListeners, uid, currentList);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchWishlistItems(
  uid: string,
  forceRefresh = false,
): Promise<WishlistItemRecord[]> {
  return runCoalesced(`wishlist:${uid}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    const cacheKey = getWishlistCacheKey(uid);
    if (!forceRefresh) {
      const cached = readTimedCache<WishlistItemRecord[]>(
        cacheKey,
        CART_WISHLIST_CACHE_TTL_MS,
        false,
      );
      if (cached) return cached.data;
    }

    const q = query(collection(db, 'wishlists', uid, 'items'), limit(50));
    const res = await getDocsSmart<WishlistItemRecord>(q, `wishlists/${uid}/items`);
    if (!res.hadTransientError) {
      writeTimedCache(cacheKey, res.items, true);
      return res.items;
    }

    const stale = readTimedCache<WishlistItemRecord[]>(
      cacheKey,
      CART_WISHLIST_CACHE_TTL_MS,
      true,
    );
    return stale ? stale.data : res.items;
  });
}

export async function toggleWishlistItem(
  uid: string,
  productId: string,
  currentlySaved: boolean,
): Promise<void> {
  const ref = doc(db, 'wishlists', uid, 'items', productId);
  const path = `wishlists/${uid}/items/${productId}`;
  const cacheKey = getWishlistCacheKey(uid);
  const cached = readTimedCache<WishlistItemRecord[]>(cacheKey, CART_WISHLIST_CACHE_TTL_MS, true);
  const currentList = cached ? [...cached.data] : [];

  try {
    if (currentlySaved) {
      await deleteDoc(ref);
      const nextList = currentList.filter((item) => item.productId !== productId);
      writeTimedCache(cacheKey, nextList, true);
      emitToListeners(wishlistListeners, uid, nextList);
    } else {
      await setDoc(ref, {
        productId,
        addedAt: serverTimestamp(),
      });
      const nextList = [
        ...currentList.filter((item) => item.productId !== productId),
        { productId, addedAt: Timestamp.now() },
      ];
      writeTimedCache(cacheKey, nextList, true);
      emitToListeners(wishlistListeners, uid, nextList);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function syncPostOrderClientCaches(
  uid: string,
  clearedProductIds?: string[],
  options?: { emitCatalogRefresh?: boolean },
): void {
  if (clearedProductIds && clearedProductIds.length > 0) {
    const cacheKey = getCartCacheKey(uid);
    const cached = readTimedCache<CartItemRecord[]>(cacheKey, CART_WISHLIST_CACHE_TTL_MS, true);
    const clearedSet = new Set(clearedProductIds);
    const nextList = (cached?.data || []).filter((item) => !clearedSet.has(item.productId));
    writeTimedCache(cacheKey, nextList, true);
    emitToListeners(cartListeners, uid, nextList);
  } else {
    invalidateCacheByPrefix(getCartCacheKey(uid));
    void fetchCartItems(uid, true).then((items) => {
      emitToListeners(cartListeners, uid, items);
    });
  }
  invalidateOrderCachesForUser(uid);
  invalidateProductCaches();
  if (options?.emitCatalogRefresh !== false) {
    emitCatalogMutation({ type: 'refreshProducts' });
  }
}

// --- Orders (Paginated + Cached) ---

export async function fetchBuyerOrdersPage(
  buyerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    forceRefresh?: boolean;
  },
): Promise<PaginatedResult<Order>> {
  const pageSize = options?.pageSize ?? DEFAULT_ORDERS_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;
  const cacheKey = `buyer_orders_${buyerId}`;

  if (!cursor) {
    return runCoalesced(`buyerOrders:${buyerId}:${forceRefresh ? 'force' : 'cached'}`, async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<PaginatedResult<Order>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }

      const q = query(
        collection(db, 'orders'),
        where('buyerId', '==', buyerId),
        limit(pageSize),
      );
      const res = await getDocsSmart<Order>(q, 'orders');
      const result: PaginatedResult<Order> = {
        items: sortByCreatedDesc(res.items),
        lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
        hasMore: res.docs.length === pageSize,
        fromCache: res.fromCache,
        hadTransientError: res.hadTransientError,
      };
      if (!res.hadTransientError) {
        writeTimedCache(cacheKey, result, false);
      } else {
        const stale = readTimedCache<PaginatedResult<Order>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          true,
        );
        if (stale) return { ...stale.data, fromCache: true, hadTransientError: true };
      }
      return result;
    });
  }

  const nextQuery = query(
    collection(db, 'orders'),
    where('buyerId', '==', buyerId),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<Order>(nextQuery, 'orders');
  return {
    items: sortByCreatedDesc(res.items),
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

export async function fetchSellerOrdersPage(
  sellerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    forceRefresh?: boolean;
  },
): Promise<PaginatedResult<Order>> {
  const pageSize = options?.pageSize ?? DEFAULT_ORDERS_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;
  const cacheKey = `seller_orders_${sellerId}`;

  if (!cursor) {
    return runCoalesced(`sellerOrders:${sellerId}:${forceRefresh ? 'force' : 'cached'}`, async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<PaginatedResult<Order>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }

      const q = query(
        collection(db, 'orders'),
        where('sellerIds', 'array-contains', sellerId),
        limit(pageSize),
      );
      const res = await getDocsSmart<Order>(q, 'orders');
      const result: PaginatedResult<Order> = {
        items: sortByCreatedDesc(res.items),
        lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
        hasMore: res.docs.length === pageSize,
        fromCache: res.fromCache,
        hadTransientError: res.hadTransientError,
      };
      if (!res.hadTransientError) {
        writeTimedCache(cacheKey, result, false);
      } else {
        const stale = readTimedCache<PaginatedResult<Order>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          true,
        );
        if (stale) return { ...stale.data, fromCache: true, hadTransientError: true };
      }
      return result;
    });
  }

  const nextQuery = query(
    collection(db, 'orders'),
    where('sellerIds', 'array-contains', sellerId),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<Order>(nextQuery, 'orders');
  return {
    items: sortByCreatedDesc(res.items),
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

function buildOrderRecordPayload(input: {
  orderId: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  cartEntries: { product: Product; quantity: number }[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
}) {
  const entries = input.cartEntries.slice(0, FIELD_LIMITS.orderMaxItems);
  if (entries.length === 0) {
    throw new Error('Cannot place an order with an empty cart.');
  }

  for (const entry of entries) {
    if (entry.quantity < 1 || entry.quantity > 99) {
      throw new Error(`Invalid quantity for ${entry.product.title}.`);
    }
    if (entry.product.stock < entry.quantity) {
      throw new Error(
        `Insufficient stock for ${entry.product.title}. Available: ${entry.product.stock}`,
      );
    }
  }

  const orderItems: OrderItem[] = entries.map(({ product, quantity }) => ({
    productId: product.id,
    sellerId: product.sellerId,
    sellerStoreName: product.sellerStoreName,
    title: product.title,
    imageUrl: getPrimaryProductImage(product.imageUrl),
    price: product.price,
    quantity,
  }));

  const sellerIds = Array.from(new Set(orderItems.map((i) => i.sellerId)));
  const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const shippingFee = subtotal >= 999 ? 0 : 79;
  const totalAmount = subtotal + shippingFee;

  const cleanAddress: ShippingAddress = {
    fullName: sanitizeString(input.shippingAddress.fullName, FIELD_LIMITS.displayNameMax),
    phone: sanitizeString(input.shippingAddress.phone, FIELD_LIMITS.phoneMax),
    line1: sanitizeString(input.shippingAddress.line1, FIELD_LIMITS.addressLineMax),
    city: sanitizeString(input.shippingAddress.city, FIELD_LIMITS.cityStateMax),
    state: sanitizeString(input.shippingAddress.state, FIELD_LIMITS.cityStateMax),
    postalCode: sanitizeString(input.shippingAddress.postalCode, FIELD_LIMITS.postalCodeMax),
  };

  return {
    entries,
    orderDoc: {
      id: input.orderId,
      orderNumber: input.orderNumber,
      buyerId: input.buyerId,
      buyerName: sanitizeString(input.buyerName, FIELD_LIMITS.displayNameMax),
      sellerIds,
      items: orderItems,
      shippingAddress: cleanAddress,
      paymentMethod: input.paymentMethod,
      paymentStatus: 'pending' as PaymentStatus,
      status: input.status,
      subtotal,
      shippingFee,
      totalAmount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
  };
}

function generateOrderIdentifiers(): { orderId: string; orderNumber: string } {
  const orderId = createSafeId('ord');
  const randomCode = Math.floor(1000 + Math.random() * 9000);
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const orderNumber = `SSC-${datePart}-${randomCode}`;
  return { orderId, orderNumber };
}

export async function placeOrder(input: {
  buyerId: string;
  buyerName: string;
  cartEntries: { product: Product; quantity: number }[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
}): Promise<{ orderId: string; orderNumber: string }> {
  if (input.paymentMethod !== 'COD') {
    throw new Error('Online payment methods must complete Cashfree verification before placement.');
  }

  const { orderId, orderNumber } = generateOrderIdentifiers();
  const { entries, orderDoc } = buildOrderRecordPayload({
    ...input,
    orderId,
    orderNumber,
    status: 'placed',
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'orders', orderId), orderDoc);

  for (const { product, quantity } of entries) {
    batch.update(doc(db, 'products', product.id), {
      stock: product.stock - quantity,
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'carts', input.buyerId, 'items', product.id));
  }

  try {
    await batch.commit();
    syncPostOrderClientCaches(
      input.buyerId,
      entries.map((e) => e.product.id),
      { emitCatalogRefresh: false },
    );
    emitCatalogMutation({
      type: 'decrementStock',
      items: entries.map((e) => ({ productId: e.product.id, quantity: e.quantity })),
    });
    return { orderId, orderNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }
}

export async function createPendingCashfreeOrder(input: {
  buyerId: string;
  buyerName: string;
  cartEntries: { product: Product; quantity: number }[];
  shippingAddress: ShippingAddress;
  paymentMethod: Extract<PaymentMethod, 'UPI' | 'CARD' | 'NETBANKING' | 'CASHFREE'>;
}): Promise<{ orderId: string; orderNumber: string }> {
  const { orderId, orderNumber } = generateOrderIdentifiers();
  const { orderDoc } = buildOrderRecordPayload({
    ...input,
    orderId,
    orderNumber,
    status: 'awaiting_payment',
  });

  try {
    await setDoc(doc(db, 'orders', orderId), orderDoc);
    invalidateOrderCachesForUser(input.buyerId);
    return { orderId, orderNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orders/${orderId}`);
  }
}

export async function cancelOrderByBuyer(orderId: string, buyerId?: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    if (buyerId) invalidateCacheByPrefix(`buyer_orders_${buyerId}`);
    else invalidateCacheByPrefix('buyer_orders_');
    invalidateCacheByPrefix('seller_orders_');
    invalidateCacheByPrefix('admin_orders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export function shouldHydrateOrderShipments(order: Order): boolean {
  if (
    order.status === 'awaiting_payment' ||
    order.status === 'payment_failed' ||
    order.status === 'placed'
  ) {
    return false;
  }
  if (order.status === 'cancelled' && !order.confirmedAt) {
    return false;
  }
  return true;
}

export async function fetchOrderShipments(
  orderId: string,
  forceRefresh = false,
): Promise<OrderShipment[]> {
  const cacheKey = `order_shipments_${orderId}`;
  return runCoalesced(`orderShipments:${orderId}:${forceRefresh ? 'force' : 'cached'}`, async () => {
    if (!forceRefresh) {
      const cached = readTimedCache<OrderShipment[]>(cacheKey, PORTAL_DATA_CACHE_TTL_MS, false);
      if (cached) return cached.data;
    }
    const q = query(collection(db, 'orders', orderId, 'shipments'));
    const res = await getDocsSmart<OrderShipment>(q, `orders/${orderId}/shipments`);
    if (!res.hadTransientError) {
      writeTimedCache(cacheKey, res.items, false);
    } else {
      const stale = readTimedCache<OrderShipment[]>(cacheKey, PORTAL_DATA_CACHE_TTL_MS, true);
      if (stale) return stale.data;
    }
    return res.items;
  });
}

export async function fetchSellerOrderShipment(
  orderId: string,
  sellerId: string,
  forceRefresh = false,
): Promise<OrderShipment | null> {
  const cacheKey = `seller_shipment_${sellerId}_${orderId}`;
  return runCoalesced(
    `sellerShipment:${sellerId}:${orderId}:${forceRefresh ? 'force' : 'cached'}`,
    async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<OrderShipment | null>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }
      const res = await getDocSmart<OrderShipment>(
        doc(db, 'orders', orderId, 'shipments', sellerId),
        OperationType.GET,
        `orders/${orderId}/shipments/${sellerId}`,
      );
      writeTimedCache(cacheKey, res.data, false);
      return res.data;
    },
  );
}

export async function updateOrderShippingStatus(input: {
  idToken: string;
  orderId: string;
  sellerId?: string;
  shippingStatus: ShippingStatus;
  courierName?: string;
  trackingId?: string;
  notes?: string;
  adminToken?: string | null;
  markCodPaid?: boolean;
}): Promise<{
  orderId: string;
  orderStatus: OrderStatus;
  shipment: OrderShipment;
}> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${input.idToken}`,
    'Content-Type': 'application/json',
  };
  if (input.adminToken) {
    headers['X-Admin-Session'] = `Bearer ${input.adminToken}`;
  }

  const res = await fetch(`/api/orders/${encodeURIComponent(input.orderId)}/shipping`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sellerId: input.sellerId,
      shippingStatus: input.shippingStatus,
      courierName: input.courierName,
      trackingId: input.trackingId,
      notes: input.notes,
      markCodPaid: input.markCodPaid,
    }),
  });

  const payload = (await res.json()) as {
    orderId?: string;
    orderStatus?: OrderStatus;
    shipment?: OrderShipment;
    error?: string;
  };
  if (!res.ok || !payload.shipment) {
    throw new Error(payload.error || 'Unable to update shipping status.');
  }

  invalidateCacheByPrefix(`order_shipments_${input.orderId}`);
  invalidateCacheByPrefix('seller_shipment_');
  invalidateCacheByPrefix('seller_orders_');
  invalidateCacheByPrefix('buyer_orders_');
  invalidateCacheByPrefix('admin_orders');

  return {
    orderId: payload.orderId || input.orderId,
    orderStatus: payload.orderStatus || payload.shipment.shippingStatus,
    shipment: payload.shipment,
  };
}

// --- Admin Operations (Lazy Tab-Scoped + Paginated + Cached) ---

async function fetchAdminCollectionPage<T extends { createdAt?: unknown }>(
  collectionName: 'users' | 'sellers' | 'products' | 'orders',
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    forceRefresh?: boolean;
  },
): Promise<PaginatedResult<T>> {
  const pageSize = options?.pageSize ?? DEFAULT_ADMIN_PAGE_SIZE;
  const cursor = options?.cursor ?? null;
  const forceRefresh = options?.forceRefresh ?? false;
  const cacheKey = `admin_${collectionName}`;

  if (!cursor) {
    return runCoalesced(`admin:${collectionName}:${forceRefresh ? 'force' : 'cached'}`, async () => {
      if (!forceRefresh) {
        const cached = readTimedCache<PaginatedResult<T>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          false,
        );
        if (cached) return cached.data;
      }

      const q = query(
        collection(db, collectionName),
        orderBy('createdAt', 'desc'),
        limit(pageSize),
      );
      const res = await getDocsSmart<T>(q, collectionName);
      const result: PaginatedResult<T> = {
        items: sortByCreatedDesc(res.items),
        lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
        hasMore: res.docs.length === pageSize,
        fromCache: res.fromCache,
        hadTransientError: res.hadTransientError,
      };
      if (!res.hadTransientError) {
        writeTimedCache(cacheKey, result, false);
      } else {
        const stale = readTimedCache<PaginatedResult<T>>(
          cacheKey,
          PORTAL_DATA_CACHE_TTL_MS,
          true,
        );
        if (stale) return { ...stale.data, fromCache: true, hadTransientError: true };
      }
      return result;
    });
  }

  const nextQuery = query(
    collection(db, collectionName),
    orderBy('createdAt', 'desc'),
    startAfter(cursor),
    limit(pageSize),
  );
  const res = await getDocsSmart<T>(nextQuery, collectionName);
  return {
    items: sortByCreatedDesc(res.items),
    lastDoc: res.docs.length > 0 ? res.docs[res.docs.length - 1] : null,
    hasMore: res.docs.length === pageSize,
    fromCache: res.fromCache,
  };
}

export function fetchAdminUsersPage(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResult<UserAccount>> {
  return fetchAdminCollectionPage<UserAccount>('users', options);
}

export function fetchAdminSellersPage(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResult<SellerStore>> {
  return fetchAdminCollectionPage<SellerStore>('sellers', options);
}

export async function fetchAdminProductsPage(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResult<Product>> {
  const res = await fetchAdminCollectionPage<Product>('products', options);
  return {
    ...res,
    items: res.items.map(normalizeProductRecord),
  };
}

export function fetchAdminOrdersPage(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResult<Order>> {
  return fetchAdminCollectionPage<Order>('orders', options);
}

export async function updateSellerStatusByAdmin(
  sellerUid: string,
  nextStatus: SellerStatus,
  currentUserRole?: UserRole,
): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'sellers', sellerUid), {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  });
  if (nextStatus === 'approved' && currentUserRole !== 'admin') {
    batch.update(doc(db, 'users', sellerUid), {
      role: 'seller',
      updatedAt: serverTimestamp(),
    });
  } else if (nextStatus === 'suspended' && currentUserRole === 'seller') {
    batch.update(doc(db, 'users', sellerUid), {
      role: 'buyer',
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    invalidateCacheByPrefix('admin_sellers');
    invalidateCacheByPrefix('admin_users');
    invalidateCacheByPrefix(PUBLIC_SELLERS_CACHE_KEY);
    invalidateCacheByPrefix(getSellerCacheKey(sellerUid));
    emitCatalogMutation({ type: 'refreshSellers' });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sellers/${sellerUid}`);
  }
}

export async function updateProductStatusByAdmin(
  productId: string,
  status: ProductStatus,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      status,
      updatedAt: serverTimestamp(),
    });
    invalidateProductCaches(productId);
    if (status === 'active') {
      emitCatalogMutation({ type: 'refreshProducts' });
    } else {
      emitCatalogMutation({ type: 'removeProduct', productId });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function updateOrderByAdmin(
  orderId: string,
  status: OrderStatus,
  paymentStatus: PaymentStatus,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status,
      paymentStatus,
      updatedAt: serverTimestamp(),
    });
    invalidateCacheByPrefix('admin_orders');
    invalidateCacheByPrefix('buyer_orders_');
    invalidateCacheByPrefix('seller_orders_');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function updateUserRoleByAdmin(
  targetUid: string,
  role: UserRole,
  granterUid?: string,
): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', targetUid), {
    role,
    updatedAt: serverTimestamp(),
  });
  const adminRef = doc(db, 'admins', targetUid);
  if (role === 'admin') {
    batch.set(adminRef, {
      uid: targetUid,
      email: 'promoted-admin@sscbrand.local',
      grantedBy: granterUid || 'admin',
      createdAt: serverTimestamp(),
    });
  } else {
    batch.delete(adminRef);
  }
  try {
    await batch.commit();
    invalidateCacheByPrefix('admin_users');
    invalidateCacheByPrefix(getUserCacheKey(targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}
