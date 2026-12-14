import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import {
  auth,
  clearFirestoreStatus,
  googleProvider,
  subscribeToFirestoreStatus,
} from '../lib/firebase';
import {
  clearUserSessionCaches,
  ensureAndLoadUserSessionData,
  fetchCartItems,
  fetchWishlistItems,
  loadSellerStoreForUser,
  onCartChanged,
  onSellerStoreChanged,
  onUserAccountChanged,
  onUserPrivateProfileChanged,
  onWishlistChanged,
} from '../services/marketplaceService';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  type CartItemRecord,
  type SellerStore,
  type UserAccount,
  type UserPrivateProfile,
  type WishlistItemRecord,
} from '../types/marketplace';

interface AdminSessionState {
  token: string;
  expiresAt: number;
  mode: 'env' | 'stored';
  canChangeInUi: boolean;
}

interface AuthContextValue {
  firebaseUser: User | null;
  userAccount: UserAccount | null;
  privateProfile: UserPrivateProfile | null;
  sellerStore: SellerStore | null;
  cartRecords: CartItemRecord[];
  wishlistRecords: WishlistItemRecord[];
  isAuthReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  isAdmin: boolean;
  isApprovedSeller: boolean;
  adminSession: AdminSessionState | null;
  setAdminSession: (session: AdminSessionState | null) => void;
  refreshSellerStore: (forceRefresh?: boolean) => Promise<SellerStore | null>;
  refreshCart: (forceRefresh?: boolean) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [sellerStore, setSellerStore] = useState<SellerStore | null>(null);
  const [cartRecords, setCartRecords] = useState<CartItemRecord[]>([]);
  const [wishlistRecords, setWishlistRecords] = useState<WishlistItemRecord[]>([]);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  // Strictly held in React memory (never persisted to localStorage/sessionStorage)
  const [adminSession, setAdminSession] = useState<AdminSessionState | null>(null);

  useEffect(() => {
    let unsubLocalListeners: (() => void)[] = [];
    let authChangeSeq = 0;
    let previousUid: string | null = null;

    const cleanupLocalListeners = () => {
      for (const unsub of unsubLocalListeners) {
        unsub();
      }
      unsubLocalListeners = [];
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      const seq = ++authChangeSeq;
      cleanupLocalListeners();
      setFirebaseUser(user);
      setAdminSession(null);

      if (!user) {
        previousUid = null;
        clearUserSessionCaches();
        setUserAccount(null);
        setPrivateProfile(null);
        setSellerStore(null);
        setCartRecords([]);
        setWishlistRecords([]);
        setIsAuthReady(true);
        return;
      }

      if (previousUid && previousUid !== user.uid) {
        clearUserSessionCaches();
      }
      previousUid = user.uid;

      unsubLocalListeners = [
        onUserAccountChanged(user.uid, setUserAccount),
        onUserPrivateProfileChanged(user.uid, setPrivateProfile),
        onSellerStoreChanged(user.uid, setSellerStore),
        onCartChanged(user.uid, setCartRecords),
        onWishlistChanged(user.uid, setWishlistRecords),
      ];

      try {
        const [sessionData, cartItems, wishlistItems] = await Promise.all([
          ensureAndLoadUserSessionData(user),
          fetchCartItems(user.uid),
          fetchWishlistItems(user.uid),
        ]);
        if (seq !== authChangeSeq) return;
        setUserAccount(sessionData.account);
        setPrivateProfile(sessionData.privateProfile);
        setSellerStore(sessionData.sellerStore);
        setCartRecords(cartItems);
        setWishlistRecords(wishlistItems);
      } catch (err) {
        if (seq !== authChangeSeq) return;
        setAuthError(err instanceof Error ? err.message : 'Unable to load account profile.');
      } finally {
        if (seq === authChangeSeq) {
          setIsAuthReady(true);
        }
      }
    });

    const unsubStatus = subscribeToFirestoreStatus((msg) => {
      setAuthError(msg);
    });

    return () => {
      unsubStatus();
      cleanupLocalListeners();
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    if (!adminSession) return;
    const remainingMs = adminSession.expiresAt - Date.now();
    if (remainingMs <= 0) {
      setAdminSession(null);
      return;
    }
    const timer = setTimeout(() => {
      setAdminSession(null);
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [adminSession]);

  const refreshSellerStore = useCallback(
    async (forceRefresh = false): Promise<SellerStore | null> => {
      if (!firebaseUser) return null;
      const store = await loadSellerStoreForUser(firebaseUser.uid, forceRefresh);
      setSellerStore(store);
      return store;
    },
    [firebaseUser],
  );

  const refreshCart = useCallback(
    async (forceRefresh = true): Promise<void> => {
      if (!firebaseUser) return;
      const items = await fetchCartItems(firebaseUser.uid, forceRefresh);
      setCartRecords(items);
    },
    [firebaseUser],
  );

  const signInWithGoogle = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was cancelled or failed.';
      setAuthError(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const signOut = async () => {
    setAuthError(null);
    setAdminSession(null);
    clearUserSessionCaches();
    setUserAccount(null);
    setPrivateProfile(null);
    setSellerStore(null);
    setCartRecords([]);
    setWishlistRecords([]);
    await firebaseSignOut(auth);
  };

  const isAdmin = useMemo(() => {
    if (!firebaseUser) return false;
    const isBootstrap =
      firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      firebaseUser.emailVerified;
    return isBootstrap || userAccount?.role === 'admin';
  }, [firebaseUser, userAccount]);

  const isApprovedSeller = useMemo(() => {
    return sellerStore?.status === 'approved';
  }, [sellerStore]);

  const value: AuthContextValue = {
    firebaseUser,
    userAccount,
    privateProfile,
    sellerStore,
    cartRecords,
    wishlistRecords,
    isAuthReady,
    isSigningIn,
    authError,
    isAdmin,
    isApprovedSeller,
    adminSession,
    setAdminSession,
    refreshSellerStore,
    refreshCart,
    signInWithGoogle,
    signOut,
    clearAuthError: () => {
      clearFirestoreStatus();
      setAuthError(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
