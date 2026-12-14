import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PackageCheck,
  Printer,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatCurrency, formatDate } from '../lib/assets';
import {
  buildShippingLabelData,
  downloadShippingLabelPdf,
  formatShippingStatusLabel,
  isShippingLabelReady,
  type ShippingLabelData,
} from '../lib/shippingLabel';
import {
  changeAdminPassword,
  fetchAdminAuthStatus,
  loginAdminDashboard,
  logoutAdminDashboard,
  setupAdminPassword,
  type AdminAuthStatus,
} from '../services/adminAuthService';
import {
  clearAdminCaches,
  deleteProduct,
  fetchAdminOrdersPage,
  fetchAdminProductsPage,
  fetchAdminSellersPage,
  fetchAdminUsersPage,
  fetchOrderShipments,
  shouldHydrateOrderShipments,
  updateOrderByAdmin,
  updateOrderShippingStatus,
  updateProductStatusByAdmin,
  updateSellerStatusByAdmin,
  updateUserRoleByAdmin,
} from '../services/marketplaceService';
import type {
  Order,
  OrderShipment,
  Product,
  ProductStatus,
  SellerStore,
  ShippingStatus,
  UserAccount,
  UserRole,
} from '../types/marketplace';
import { ProductImage } from './ProductImage';
import { ShippingLabelModal } from './ShippingLabelModal';

type AdminTab = 'sellers' | 'products' | 'orders' | 'users' | 'security';
type DataTab = 'sellers' | 'products' | 'orders' | 'users';

export function AdminConsoleView() {
  const { isAdmin, firebaseUser, adminSession, setAdminSession } = useAuth();

  const [tab, setTab] = useState<AdminTab>('sellers');
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [sellers, setSellers] = useState<SellerStore[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderShipments, setOrderShipments] = useState<
    Record<string, Record<string, OrderShipment>>
  >({});
  const [shippingDrafts, setShippingDrafts] = useState<
    Record<string, { courierName: string; trackingId: string }>
  >({});
  const [busyShipmentKey, setBusyShipmentKey] = useState<string | null>(null);
  const [orderActionError, setOrderActionError] = useState<{
    orderId: string;
    message: string;
  } | null>(null);
  const [labelPreview, setLabelPreview] = useState<ShippingLabelData | null>(null);

  const [usersCursor, setUsersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [sellersCursor, setSellersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [productsCursor, setProductsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );

  const [hasMoreMap, setHasMoreMap] = useState<Record<DataTab, boolean>>({
    sellers: false,
    products: false,
    orders: false,
    users: false,
  });
  const [loadedTabs, setLoadedTabs] = useState<Record<DataTab, boolean>>({
    sellers: false,
    products: false,
    orders: false,
    users: false,
  });
  const [loadingTab, setLoadingTab] = useState<DataTab | null>(null);
  const [loadingMoreTab, setLoadingMoreTab] = useState<DataTab | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);

  // Admin Gate / Credential State
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [checkingAuthStatus, setCheckingAuthStatus] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [gateSubmitting, setGateSubmitting] = useState(false);

  // Setup / Login inputs (never pre-filled or hardcoded)
  const [loginPassword, setLoginPassword] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Change Password inputs
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);

  const adminSessionRef = useRef(adminSession);
  adminSessionRef.current = adminSession;

  const isSessionUnlocked = Boolean(
    isAdmin && adminSession && adminSession.expiresAt > Date.now(),
  );

  const loadAuthStatus = useCallback(async () => {
    if (!isAdmin || !firebaseUser) return;
    setCheckingAuthStatus(true);
    setGateError(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      const currentSession = adminSessionRef.current;
      const status = await fetchAdminAuthStatus(idToken, currentSession?.token);
      setAuthStatus(status);
      if (currentSession && !status.sessionActive) {
        setAdminSession(null);
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : 'Unable to verify admin authorization.');
    } finally {
      setCheckingAuthStatus(false);
    }
  }, [isAdmin, firebaseUser, setAdminSession]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser) {
      setAuthStatus(null);
      return;
    }
    void loadAuthStatus();
  }, [isAdmin, firebaseUser, loadAuthStatus]);

  const hydrateAdminOrderShipments = useCallback(
    async (ordersList: Order[], forceRefresh = false) => {
      const trackable = ordersList.filter(shouldHydrateOrderShipments);
      if (trackable.length === 0) return;

      const results = await Promise.all(
        trackable.map(async (order) => {
          try {
            const list = await fetchOrderShipments(order.id, forceRefresh);
            return { orderId: order.id, list };
          } catch {
            return { orderId: order.id, list: [] as OrderShipment[] };
          }
        }),
      );

      setOrderShipments((prev) => {
        const next = { ...prev };
        for (const { orderId, list } of results) {
          const map: Record<string, OrderShipment> = { ...(next[orderId] || {}) };
          for (const item of list) {
            map[item.sellerId] = item;
          }
          next[orderId] = map;
        }
        return next;
      });

      setShippingDrafts((prev) => {
        const next = { ...prev };
        for (const { orderId, list } of results) {
          for (const item of list) {
            const key = `${orderId}__${item.sellerId}`;
            if (!next[key] || forceRefresh) {
              next[key] = {
                courierName: item.courierName || '',
                trackingId: item.trackingId || '',
              };
            }
          }
        }
        return next;
      });
    },
    [],
  );

  const loadDataTab = useCallback(
    async (targetTab: DataTab, options?: { forceRefresh?: boolean; append?: boolean }) => {
      if (!isSessionUnlocked) return;
      const forceRefresh = options?.forceRefresh ?? false;
      const append = options?.append ?? false;

      if (append) {
        setLoadingMoreTab(targetTab);
      } else {
        setLoadingTab(targetTab);
      }
      setTabError(null);

      try {
        if (targetTab === 'sellers') {
          const cursor = append ? sellersCursor : null;
          if (append && !cursor) return;
          const res = await fetchAdminSellersPage({ pageSize: 25, cursor, forceRefresh });
          setSellers((prev) => {
            if (!append) return res.items;
            const map = new Map(prev.map((s) => [s.uid, s]));
            for (const item of res.items) map.set(item.uid, item);
            return Array.from(map.values());
          });
          setSellersCursor(res.lastDoc);
          setHasMoreMap((prev) => ({ ...prev, sellers: res.hasMore }));
          setLoadedTabs((prev) => ({ ...prev, sellers: true }));
        } else if (targetTab === 'products') {
          const cursor = append ? productsCursor : null;
          if (append && !cursor) return;
          const res = await fetchAdminProductsPage({ pageSize: 25, cursor, forceRefresh });
          setProducts((prev) => {
            if (!append) return res.items;
            const map = new Map(prev.map((p) => [p.id, p]));
            for (const item of res.items) map.set(item.id, item);
            return Array.from(map.values());
          });
          setProductsCursor(res.lastDoc);
          setHasMoreMap((prev) => ({ ...prev, products: res.hasMore }));
          setLoadedTabs((prev) => ({ ...prev, products: true }));
        } else if (targetTab === 'orders') {
          const cursor = append ? ordersCursor : null;
          if (append && !cursor) return;
          const res = await fetchAdminOrdersPage({ pageSize: 25, cursor, forceRefresh });
          setOrders((prev) => {
            if (!append) return res.items;
            const map = new Map(prev.map((o) => [o.id, o]));
            for (const item of res.items) map.set(item.id, item);
            return Array.from(map.values());
          });
          setOrdersCursor(res.lastDoc);
          setHasMoreMap((prev) => ({ ...prev, orders: res.hasMore }));
          setLoadedTabs((prev) => ({ ...prev, orders: true }));
          void hydrateAdminOrderShipments(res.items, forceRefresh);
        } else if (targetTab === 'users') {
          const cursor = append ? usersCursor : null;
          if (append && !cursor) return;
          const res = await fetchAdminUsersPage({ pageSize: 25, cursor, forceRefresh });
          setUsers((prev) => {
            if (!append) return res.items;
            const map = new Map(prev.map((u) => [u.uid, u]));
            for (const item of res.items) map.set(item.uid, item);
            return Array.from(map.values());
          });
          setUsersCursor(res.lastDoc);
          setHasMoreMap((prev) => ({ ...prev, users: res.hasMore }));
          setLoadedTabs((prev) => ({ ...prev, users: true }));
        }
      } catch (err) {
        setTabError(err instanceof Error ? err.message : `Unable to load ${targetTab}.`);
        setLoadedTabs((prev) => ({ ...prev, [targetTab]: true }));
      } finally {
        setLoadingTab((cur) => (cur === targetTab ? null : cur));
        setLoadingMoreTab((cur) => (cur === targetTab ? null : cur));
      }
    },
    [
      isSessionUnlocked,
      sellersCursor,
      productsCursor,
      ordersCursor,
      usersCursor,
      hydrateAdminOrderShipments,
    ],
  );

  // Reset cached state only when locked
  useEffect(() => {
    if (!isSessionUnlocked) {
      setUsers([]);
      setSellers([]);
      setProducts([]);
      setOrders([]);
      setOrderShipments({});
      setShippingDrafts({});
      setOrderActionError(null);
      setLabelPreview(null);
      setUsersCursor(null);
      setSellersCursor(null);
      setProductsCursor(null);
      setOrdersCursor(null);
      setHasMoreMap({ sellers: false, products: false, orders: false, users: false });
      setLoadedTabs({ sellers: false, products: false, orders: false, users: false });
      setTabError(null);
    }
  }, [isSessionUnlocked]);

  // Lazily load ONLY the active tab once unlocked
  useEffect(() => {
    if (isSessionUnlocked && tab !== 'security' && !loadedTabs[tab] && loadingTab !== tab) {
      void loadDataTab(tab);
    }
  }, [isSessionUnlocked, tab, loadedTabs, loadingTab, loadDataTab]);

  const gmv = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.status !== 'cancelled' &&
          o.status !== 'awaiting_payment' &&
          o.status !== 'payment_failed',
      )
      .reduce((sum, o) => sum + o.totalAmount, 0);
  }, [orders]);

  const pendingSellersCount = useMemo(
    () => sellers.filter((s) => s.status === 'pending').length,
    [sellers],
  );

  const handleAdminShippingAction = async (
    order: Order,
    sellerId: string,
    nextStatus: ShippingStatus,
    overrideDraft?: { courierName: string; trackingId: string },
    markCodPaid = false,
  ) => {
    if (!firebaseUser) return;
    const key = `${order.id}__${sellerId}`;
    const existing = orderShipments[order.id]?.[sellerId] || null;
    const draft = overrideDraft ||
      shippingDrafts[key] || {
        courierName: existing?.courierName || '',
        trackingId: existing?.trackingId || '',
      };

    setBusyShipmentKey(key);
    setOrderActionError(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      const result = await updateOrderShippingStatus({
        idToken,
        orderId: order.id,
        sellerId,
        shippingStatus: nextStatus,
        courierName: draft.courierName.trim() || undefined,
        trackingId: draft.trackingId.trim() || undefined,
        adminToken: adminSession?.token,
        markCodPaid,
      });

      setOrderShipments((prev) => ({
        ...prev,
        [order.id]: {
          ...(prev[order.id] || {}),
          [sellerId]: result.shipment,
        },
      }));
      setShippingDrafts((prev) => ({
        ...prev,
        [key]: {
          courierName: result.shipment.courierName || draft.courierName,
          trackingId: result.shipment.trackingId || draft.trackingId,
        },
      }));
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? {
                ...o,
                status: result.orderStatus,
                paymentStatus:
                  markCodPaid && o.paymentMethod === 'COD' && result.orderStatus === 'delivered'
                    ? 'paid'
                    : o.paymentStatus,
                confirmedByUid:
                  o.confirmedByUid ||
                  (result.orderStatus === 'confirmed' ? firebaseUser.uid : o.confirmedByUid),
              }
            : o,
        ),
      );
    } catch (err) {
      setOrderActionError({
        orderId: order.id,
        message: err instanceof Error ? err.message : 'Unable to update shipping status.',
      });
    } finally {
      setBusyShipmentKey(null);
    }
  };

  const handleConfirmAllOrderShipments = async (order: Order) => {
    if (!firebaseUser) return;
    const existingMap = orderShipments[order.id] || {};
    const unconfirmedSellers = order.sellerIds.filter((sid) => !existingMap[sid]);
    if (unconfirmedSellers.length === 0) return;

    for (const sid of unconfirmedSellers) {
      await handleAdminShippingAction(order, sid, 'confirmed');
    }
  };

  // Strict RBAC barrier: Buyers and Sellers cannot see Admin login or Dashboard
  if (!firebaseUser || !isAdmin) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
        <ShieldCheck className="w-10 h-10 text-slate-300 mx-auto" />
        <h1 className="text-2xl font-bold font-display text-slate-900">Admin Access Restricted</h1>
        <p className="text-sm text-slate-600">
          Only verified SSC BRAND administrator accounts can access platform governance. Buyer and
          Seller accounts do not have permission to open the Admin Dashboard.
        </p>
      </div>
    );
  }

  const handleSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setGateError(null);
    if (setupPassword.length < 8) {
      setGateError('Admin password must be at least 8 characters.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setGateError('Passwords do not match.');
      return;
    }
    setGateSubmitting(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const session = await setupAdminPassword(idToken, setupPassword, setupConfirmPassword);
      setAdminSession({
        token: session.adminToken,
        expiresAt: session.expiresAt,
        mode: session.mode,
        canChangeInUi: session.canChangeInUi,
      });
      setSetupPassword('');
      setSetupConfirmPassword('');
    } catch (err) {
      setGateError(err instanceof Error ? err.message : 'Unable to save admin password.');
    } finally {
      setGateSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setGateError(null);
    if (!loginPassword) {
      setGateError('Enter your admin password.');
      return;
    }
    setGateSubmitting(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const session = await loginAdminDashboard(idToken, loginPassword);
      setAdminSession({
        token: session.adminToken,
        expiresAt: session.expiresAt,
        mode: session.mode,
        canChangeInUi: session.canChangeInUi,
      });
      setLoginPassword('');
    } catch (err) {
      setGateError(err instanceof Error ? err.message : 'Invalid admin password.');
    } finally {
      setGateSubmitting(false);
    }
  };

  const handleLockDashboard = async () => {
    try {
      if (adminSession) {
        const idToken = await firebaseUser.getIdToken();
        await logoutAdminDashboard(idToken, adminSession.token);
      }
    } finally {
      clearAdminCaches();
      setAdminSession(null);
      setTab('sellers');
    }
  };

  const handleChangePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminSession) return;
    setPasswordFeedback(null);

    if (newPassword.length < 8) {
      setPasswordFeedback({
        message: 'New admin password must be at least 8 characters.',
        isError: true,
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        message: 'New password and confirmation do not match.',
        isError: true,
      });
      return;
    }

    setChangingPassword(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const nextSession = await changeAdminPassword(
        idToken,
        adminSession.token,
        currentPassword,
        newPassword,
        confirmNewPassword,
      );
      setAdminSession({
        token: nextSession.adminToken,
        expiresAt: nextSession.expiresAt,
        mode: nextSession.mode,
        canChangeInUi: nextSession.canChangeInUi,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback({
        message: 'Admin password updated and re-hashed securely. Active session rotated.',
      });
    } catch (err) {
      setPasswordFeedback({
        message: err instanceof Error ? err.message : 'Unable to update admin password.',
        isError: true,
      });
    } finally {
      setChangingPassword(false);
    }
  };

  // Password Gate before revealing Admin Console data or controls
  if (!isSessionUnlocked) {
    const isUnclaimed = authStatus?.mode === 'unclaimed';

    return (
      <div className="max-w-md mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center mx-auto">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold font-display text-slate-950">
              {isUnclaimed ? 'Set Up Admin Password' : 'SSC BRAND Admin Login'}
            </h1>
            <p className="text-xs text-slate-500">
              {isUnclaimed
                ? 'Configure your initial administrator password. It will be salted and hashed on the server before storage.'
                : `Enter your administrator password for ${firebaseUser.email || 'authorized admin'}.`}
            </p>
          </div>

          {checkingAuthStatus && !authStatus ? (
            <p className="text-xs text-center text-slate-500 py-4">
              Verifying administrator security status...
            </p>
          ) : isUnclaimed ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Admin Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2.5 pr-10 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confirm Admin Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={setupConfirmPassword}
                  onChange={(e) => setSetupConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              {gateError && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {gateError}
                </p>
              )}

              <button
                type="submit"
                disabled={gateSubmitting}
                className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {gateSubmitting ? 'Saving Credential...' : 'Save & Unlock Admin Dashboard'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Admin Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    maxLength={128}
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter admin password"
                    className="w-full px-3.5 py-2.5 pr-10 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {gateError && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {gateError}
                </p>
              )}

              <button
                type="submit"
                disabled={gateSubmitting}
                className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {gateSubmitting ? 'Verifying...' : 'Unlock Admin Dashboard'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-blue-700">Platform Governance</p>
          <h1 className="text-2xl sm:text-3xl font-bold font-display text-slate-950 mt-1">
            SSC BRAND Admin Console
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Approve seller storefronts, moderate listings, manage customer orders, and audit user roles.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleLockDashboard()}
          className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5" />
          <span>Lock Admin Session</span>
        </button>
      </div>

      {/* Loaded Platform Metrics (Tab-scoped to preserve Firestore quota) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Sellers (Pending)',
            value: loadedTabs.sellers
              ? `${sellers.length}${hasMoreMap.sellers ? '+' : ''} (${pendingSellersCount})`
              : 'Open tab',
          },
          {
            label: 'Products Loaded',
            value: loadedTabs.products
              ? `${products.length}${hasMoreMap.products ? '+' : ''}`
              : 'Open tab',
          },
          {
            label: 'Orders GMV (Loaded)',
            value: loadedTabs.orders ? formatCurrency(gmv) : 'Open tab',
          },
          {
            label: 'Accounts Loaded',
            value: loadedTabs.users ? `${users.length}${hasMoreMap.users ? '+' : ''}` : 'Open tab',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className="text-2xl font-bold font-display text-slate-950 mt-1 tabular-nums">
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <div className="flex items-center gap-2 overflow-x-auto">
          {[
            {
              id: 'sellers' as const,
              label: loadedTabs.sellers
                ? `Sellers (${sellers.length}${hasMoreMap.sellers ? '+' : ''})`
                : 'Sellers',
            },
            {
              id: 'products' as const,
              label: loadedTabs.products
                ? `Products (${products.length}${hasMoreMap.products ? '+' : ''})`
                : 'Products',
            },
            {
              id: 'orders' as const,
              label: loadedTabs.orders
                ? `Orders (${orders.length}${hasMoreMap.orders ? '+' : ''})`
                : 'Orders',
            },
            {
              id: 'users' as const,
              label: loadedTabs.users
                ? `Users (${users.length}${hasMoreMap.users ? '+' : ''})`
                : 'Users',
            },
            { id: 'security' as const, label: 'Admin Security' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                tab === t.id
                  ? 'border-blue-700 text-slate-950'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'security' && (
          <button
            type="button"
            disabled={loadingTab === tab}
            onClick={() => void loadDataTab(tab, { forceRefresh: true })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 mb-1 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTab === tab ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {tabError && tab !== 'security' && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800">
          {tabError}
        </div>
      )}

      {/* Sellers Moderation */}
      {tab === 'sellers' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            {loadingTab === 'sellers' && sellers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Loading seller storefronts...
              </div>
            ) : sellers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No seller storefront applications submitted yet.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Storefront</th>
                    <th className="py-3.5 px-4 font-semibold">Category</th>
                    <th className="py-3.5 px-4 font-semibold">Applied</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sellers.map((seller) => {
                    const knownRole = users.find((u) => u.uid === seller.uid)?.role;
                    const resolvedRoleForApprove =
                      knownRole ?? (seller.uid === firebaseUser.uid ? 'admin' : undefined);
                    const resolvedRoleForSuspend =
                      knownRole ?? (seller.uid === firebaseUser.uid ? 'admin' : 'seller');

                    return (
                      <tr key={seller.uid}>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900">{seller.storeName}</p>
                          <p className="text-xs text-slate-500 truncate max-w-xs">
                            {seller.tagline}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">{seller.categoryFocus}</td>
                        <td className="py-3.5 px-4 text-slate-500 text-xs">
                          {formatDate(seller.createdAt)}
                        </td>
                        <td className="py-3.5 px-4 capitalize font-semibold text-slate-800">
                          {seller.status}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            {seller.status !== 'approved' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateSellerStatusByAdmin(
                                    seller.uid,
                                    'approved',
                                    resolvedRoleForApprove,
                                  ).then(() => {
                                    setSellers((prev) =>
                                      prev.map((s) =>
                                        s.uid === seller.uid ? { ...s, status: 'approved' } : s,
                                      ),
                                    );
                                    if (resolvedRoleForApprove !== 'admin') {
                                      setUsers((prev) =>
                                        prev.map((u) =>
                                          u.uid === seller.uid ? { ...u, role: 'seller' } : u,
                                        ),
                                      );
                                    }
                                  })
                                }
                                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                Approve
                              </button>
                            )}
                            {seller.status !== 'suspended' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateSellerStatusByAdmin(
                                    seller.uid,
                                    'suspended',
                                    resolvedRoleForSuspend,
                                  ).then(() => {
                                    setSellers((prev) =>
                                      prev.map((s) =>
                                        s.uid === seller.uid ? { ...s, status: 'suspended' } : s,
                                      ),
                                    );
                                    if (resolvedRoleForSuspend === 'seller') {
                                      setUsers((prev) =>
                                        prev.map((u) =>
                                          u.uid === seller.uid ? { ...u, role: 'buyer' } : u,
                                        ),
                                      );
                                    }
                                  })
                                }
                                className="px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                Suspend
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {hasMoreMap.sellers && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingMoreTab === 'sellers'}
                onClick={() => void loadDataTab('sellers', { append: true })}
                className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {loadingMoreTab === 'sellers' ? 'Loading...' : 'Load More Sellers'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Products Moderation */}
      {tab === 'products' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            {loadingTab === 'products' && products.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">Loading products...</div>
            ) : products.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No products listed in the marketplace yet.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Product</th>
                    <th className="py-3.5 px-4 font-semibold">Seller</th>
                    <th className="py-3.5 px-4 font-semibold">Price</th>
                    <th className="py-3.5 px-4 font-semibold">Stock</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((product) => (
                    <tr key={product.id}>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                            <ProductImage src={product.imageUrl} alt={product.title} compact />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate max-w-[240px]">
                              {product.title}
                            </p>
                            <p className="text-xs text-slate-500">
                              {product.brand} · {product.category}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">{product.sellerStoreName}</td>
                      <td className="py-3.5 px-4 font-semibold tabular-nums">
                        {formatCurrency(product.price)}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums">{product.stock}</td>
                      <td className="py-3.5 px-4">
                        <select
                          value={product.status}
                          onChange={(e) => {
                            const nextStatus = e.target.value as ProductStatus;
                            void updateProductStatusByAdmin(product.id, nextStatus).then(() => {
                              setProducts((prev) =>
                                prev.map((p) =>
                                  p.id === product.id ? { ...p, status: nextStatus } : p,
                                ),
                              );
                            });
                          }}
                          aria-label={`Change status for ${product.title}`}
                          className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-white cursor-pointer"
                        >
                          <option value="active">Active</option>
                          <option value="draft">Draft</option>
                          <option value="archived">Archived</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            void deleteProduct(product.id).then(() => {
                              setProducts((prev) => prev.filter((p) => p.id !== product.id));
                            })
                          }
                          aria-label={`Delete ${product.title}`}
                          className="p-2 text-slate-400 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {hasMoreMap.products && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingMoreTab === 'products'}
                onClick={() => void loadDataTab('products', { append: true })}
                className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {loadingMoreTab === 'products' ? 'Loading...' : 'Load More Products'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Orders Oversight & Owner Shipping Management */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {loadingTab === 'orders' && orders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Loading orders...
            </div>
          ) : orders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No marketplace orders placed yet.
            </div>
          ) : (
            <div className="space-y-4">
              {orders.map((order) => {
                const shipmentsMap = orderShipments[order.id] || {};
                const isPaymentCleared =
                  order.paymentMethod === 'COD' || order.paymentStatus === 'paid';
                const unconfirmedCount = order.sellerIds.filter((sid) => !shipmentsMap[sid]).length;
                const canConfirmAll =
                  order.status !== 'cancelled' &&
                  order.status !== 'delivered' &&
                  isPaymentCleared &&
                  unconfirmedCount > 0;
                const canAdminCancel =
                  order.status === 'placed' ||
                  order.status === 'confirmed' ||
                  order.status === 'packed';
                const isOrderBusy =
                  busyShipmentKey === `cancel__${order.id}` ||
                  busyShipmentKey === `cod__${order.id}`;

                return (
                  <div
                    key={order.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
                  >
                    {/* Order Summary Header */}
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 text-xs">
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                        <div>
                          <span className="text-slate-500 block">Order Number</span>
                          <span className="font-mono font-bold text-slate-900">
                            {order.orderNumber}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Placed On</span>
                          <span className="font-medium text-slate-800">
                            {formatDate(order.createdAt)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Buyer</span>
                          <span className="font-semibold text-slate-900">{order.buyerName}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Total</span>
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(order.totalAmount)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Payment</span>
                          <span className="font-medium text-slate-800">
                            {order.paymentMethod} · {order.paymentStatus}
                          </span>
                          {order.cfPaymentId && (
                            <span className="block font-mono text-[10px] text-slate-400">
                              {order.cfPaymentId}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-900 font-semibold">
                          <Truck className="w-3.5 h-3.5 text-blue-700" />
                          <span>{formatShippingStatusLabel(order.status)}</span>
                        </span>

                        {canConfirmAll && (
                          <button
                            type="button"
                            disabled={Boolean(busyShipmentKey)}
                            onClick={() => void handleConfirmAllOrderShipments(order)}
                            className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            {order.sellerIds.length > 1
                              ? `Confirm All (${unconfirmedCount})`
                              : 'Confirm Order'}
                          </button>
                        )}

                        {order.paymentMethod === 'COD' &&
                          order.paymentStatus === 'pending' &&
                          order.status !== 'cancelled' && (
                            <button
                              type="button"
                              disabled={isOrderBusy}
                              onClick={async () => {
                                setBusyShipmentKey(`cod__${order.id}`);
                                setOrderActionError(null);
                                try {
                                  await updateOrderByAdmin(order.id, order.status, 'paid');
                                  setOrders((prev) =>
                                    prev.map((o) =>
                                      o.id === order.id ? { ...o, paymentStatus: 'paid' } : o,
                                    ),
                                  );
                                } catch (err) {
                                  setOrderActionError({
                                    orderId: order.id,
                                    message:
                                      err instanceof Error
                                        ? err.message
                                        : 'Unable to update COD payment status.',
                                  });
                                } finally {
                                  setBusyShipmentKey(null);
                                }
                              }}
                              className="px-3 py-1.5 border border-emerald-200 text-emerald-700 hover:bg-emerald-50 font-semibold rounded-lg cursor-pointer"
                            >
                              Mark COD Paid
                            </button>
                          )}

                        {canAdminCancel && (
                          <button
                            type="button"
                            disabled={isOrderBusy}
                            onClick={async () => {
                              setBusyShipmentKey(`cancel__${order.id}`);
                              setOrderActionError(null);
                              try {
                                const nextPay =
                                  order.paymentMethod === 'COD' &&
                                  order.paymentStatus === 'pending'
                                    ? 'cancelled'
                                    : order.paymentStatus;
                                await updateOrderByAdmin(order.id, 'cancelled', nextPay);
                                setOrders((prev) =>
                                  prev.map((o) =>
                                    o.id === order.id
                                      ? { ...o, status: 'cancelled', paymentStatus: nextPay }
                                      : o,
                                  ),
                                );
                              } catch (err) {
                                setOrderActionError({
                                  orderId: order.id,
                                  message:
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to cancel order.',
                                });
                              } finally {
                                setBusyShipmentKey(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold rounded-lg cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Cancel</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {orderActionError?.orderId === order.id && (
                      <div className="bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2 text-xs text-rose-800">
                        {orderActionError.message}
                      </div>
                    )}

                    <p className="text-xs text-slate-600">
                      Ship to:{' '}
                      <strong className="text-slate-900">{order.shippingAddress.fullName}</strong> —{' '}
                      {order.shippingAddress.line1}, {order.shippingAddress.city},{' '}
                      {order.shippingAddress.state} {order.shippingAddress.postalCode} (
                      {order.shippingAddress.phone})
                    </p>

                    {!isPaymentCleared && order.status !== 'cancelled' && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs text-amber-900">
                        {order.cfFailureReason
                          ? `${order.cfFailureReason} Online payment verification required before confirming or shipping.`
                          : 'Awaiting Cashfree payment verification. Fulfillment and shipping controls unlock automatically once payment is verified.'}
                      </div>
                    )}

                    {/* Per-Seller Shipment Isolation & Label Controls */}
                    <div className="space-y-3">
                      {order.sellerIds.map((sellerId) => {
                        const sellerItems = order.items.filter((i) => i.sellerId === sellerId);
                        const shipment = shipmentsMap[sellerId] || null;
                        const sellerStoreName =
                          shipment?.sellerStoreName ||
                          sellerItems[0]?.sellerStoreName ||
                          'SSC BRAND Seller';
                        const isOwnerProduct = sellerId === firebaseUser.uid;
                        const effectiveStatus =
                          shipment?.shippingStatus ||
                          (order.sellerIds.length > 1 ? 'placed' : order.status);
                        const draftKey = `${order.id}__${sellerId}`;
                        const draft = shippingDrafts[draftKey] || {
                          courierName: shipment?.courierName || '',
                          trackingId: shipment?.trackingId || '',
                        };
                        const isShipmentBusy = busyShipmentKey === draftKey;
                        const labelCheck = isShippingLabelReady(
                          order,
                          shipment,
                          draft.courierName,
                          draft.trackingId,
                        );

                        const canConfirmSeller =
                          order.status !== 'cancelled' &&
                          isPaymentCleared &&
                          !shipment &&
                          (order.status === 'placed' ||
                            (order.sellerIds.length > 1 && order.status !== 'delivered'));
                        const canPackSeller =
                          order.status !== 'cancelled' &&
                          isPaymentCleared &&
                          (shipment?.shippingStatus === 'confirmed' ||
                            (!shipment &&
                              order.sellerIds.length === 1 &&
                              order.status === 'confirmed'));
                        const canShipSeller =
                          order.status !== 'cancelled' &&
                          isPaymentCleared &&
                          shipment?.shippingStatus === 'packed';
                        const canInTransitSeller =
                          order.status !== 'cancelled' &&
                          isPaymentCleared &&
                          (shipment?.shippingStatus === 'shipped' ||
                            (!shipment &&
                              order.sellerIds.length === 1 &&
                              order.status === 'shipped'));
                        const canDeliverSeller =
                          order.status !== 'cancelled' &&
                          isPaymentCleared &&
                          shipment?.shippingStatus === 'in_transit';
                        const isConfirmedOrLater =
                          Boolean(shipment) ||
                          (order.sellerIds.length === 1 &&
                            ['confirmed', 'packed', 'shipped', 'in_transit', 'delivered'].includes(
                              order.status,
                            ));

                        return (
                          <div
                            key={sellerId}
                            className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-slate-900">{sellerStoreName}</span>
                                {isOwnerProduct && (
                                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                    Owner Store
                                  </span>
                                )}
                                <span className="text-slate-500">
                                  · Shipment: {formatShippingStatusLabel(effectiveStatus)}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {canConfirmSeller && (
                                  <button
                                    type="button"
                                    disabled={isShipmentBusy}
                                    onClick={() =>
                                      void handleAdminShippingAction(order, sellerId, 'confirmed')
                                    }
                                    className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                                  >
                                    {isShipmentBusy ? 'Saving...' : 'Confirm Order'}
                                  </button>
                                )}
                                {canPackSeller && (
                                  <button
                                    type="button"
                                    disabled={isShipmentBusy}
                                    onClick={() =>
                                      void handleAdminShippingAction(order, sellerId, 'packed')
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                                  >
                                    <PackageCheck className="w-3.5 h-3.5" />
                                    <span>{isShipmentBusy ? 'Saving...' : 'Mark Packed'}</span>
                                  </button>
                                )}
                                {canShipSeller && (
                                  <button
                                    type="button"
                                    disabled={isShipmentBusy}
                                    onClick={() =>
                                      void handleAdminShippingAction(order, sellerId, 'shipped')
                                    }
                                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                                  >
                                    {isShipmentBusy ? 'Saving...' : 'Mark Shipped'}
                                  </button>
                                )}
                                {canInTransitSeller && (
                                  <button
                                    type="button"
                                    disabled={isShipmentBusy}
                                    onClick={() =>
                                      void handleAdminShippingAction(order, sellerId, 'in_transit')
                                    }
                                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                                  >
                                    {isShipmentBusy ? 'Saving...' : 'Mark In Transit'}
                                  </button>
                                )}
                                {canDeliverSeller && (
                                  <button
                                    type="button"
                                    disabled={isShipmentBusy}
                                    onClick={() =>
                                      void handleAdminShippingAction(
                                        order,
                                        sellerId,
                                        'delivered',
                                        undefined,
                                        order.paymentMethod === 'COD' &&
                                          order.paymentStatus === 'pending',
                                      )
                                    }
                                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                                  >
                                    {isShipmentBusy ? 'Saving...' : 'Mark Delivered'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Items for this seller only */}
                            <div className="space-y-1 text-xs text-slate-700">
                              {sellerItems.map((item, idx) => (
                                <div
                                  key={`${item.productId}_${idx}`}
                                  className="flex items-center justify-between"
                                >
                                  <span>
                                    {item.title} × {item.quantity}
                                  </span>
                                  <span className="font-semibold text-slate-900 tabular-nums">
                                    {formatCurrency(item.price * item.quantity)}
                                  </span>
                                </div>
                              ))}
                            </div>

                            {/* Courier, Tracking & PDF Label Controls */}
                            {order.status !== 'cancelled' && isConfirmedOrLater && (
                              <div className="pt-2 border-t border-slate-200/80 space-y-2.5">
                                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Courier Name
                                    </label>
                                    <input
                                      type="text"
                                      maxLength={80}
                                      disabled={effectiveStatus === 'delivered' || isShipmentBusy}
                                      value={draft.courierName}
                                      onChange={(e) =>
                                        setShippingDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: {
                                            courierName: e.target.value,
                                            trackingId:
                                              prev[draftKey]?.trackingId ??
                                              (shipment?.trackingId || ''),
                                          },
                                        }))
                                      }
                                      placeholder="e.g. Delhivery, BlueDart"
                                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:bg-slate-100"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Tracking ID / AWB
                                    </label>
                                    <input
                                      type="text"
                                      maxLength={80}
                                      disabled={effectiveStatus === 'delivered' || isShipmentBusy}
                                      value={draft.trackingId}
                                      onChange={(e) =>
                                        setShippingDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: {
                                            courierName:
                                              prev[draftKey]?.courierName ??
                                              (shipment?.courierName || ''),
                                            trackingId: e.target.value,
                                          },
                                        }))
                                      }
                                      placeholder="e.g. DLVR98431200"
                                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:bg-slate-100"
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
                                    {shipment &&
                                      shipment.shippingStatus !== 'delivered' &&
                                      (draft.courierName.trim() !== (shipment.courierName || '') ||
                                        draft.trackingId.trim() !==
                                          (shipment.trackingId || '')) && (
                                        <button
                                          type="button"
                                          disabled={isShipmentBusy}
                                          onClick={() =>
                                            void handleAdminShippingAction(
                                              order,
                                              sellerId,
                                              shipment.shippingStatus,
                                              draft,
                                            )
                                          }
                                          className="px-3 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
                                        >
                                          Save Tracking
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      disabled={!labelCheck.ready}
                                      title={labelCheck.reason || 'Download PDF Shipping Label'}
                                      onClick={() => {
                                        const label = buildShippingLabelData({
                                          order,
                                          sellerId,
                                          shipment,
                                          courierOverride: draft.courierName,
                                          trackingOverride: draft.trackingId,
                                        });
                                        downloadShippingLabelPdf(label);
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:cursor-not-allowed"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>Download PDF</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!labelCheck.ready}
                                      title={labelCheck.reason || 'Preview and Print Shipping Label'}
                                      onClick={() =>
                                        setLabelPreview(
                                          buildShippingLabelData({
                                            order,
                                            sellerId,
                                            shipment,
                                            courierOverride: draft.courierName,
                                            trackingOverride: draft.trackingId,
                                          }),
                                        )
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer disabled:cursor-not-allowed"
                                    >
                                      <Printer className="w-3.5 h-3.5" />
                                      <span>Print</span>
                                    </button>
                                  </div>
                                </div>

                                {!labelCheck.ready && labelCheck.reason && (
                                  <p className="text-[11px] text-slate-500">{labelCheck.reason}</p>
                                )}

                                {shipment && (
                                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                                    {shipment.confirmedAt && (
                                      <span>
                                        Confirmed: {formatDate(shipment.confirmedAt)}
                                        {shipment.confirmedByUid
                                          ? ` (${shipment.confirmedByUid.slice(0, 8)})`
                                          : ''}
                                      </span>
                                    )}
                                    {shipment.packedAt && (
                                      <span>Packed: {formatDate(shipment.packedAt)}</span>
                                    )}
                                    {shipment.shippedAt && (
                                      <span>Shipped: {formatDate(shipment.shippedAt)}</span>
                                    )}
                                    {shipment.inTransitAt && (
                                      <span>In Transit: {formatDate(shipment.inTransitAt)}</span>
                                    )}
                                    {shipment.deliveredAt && (
                                      <span>Delivered: {formatDate(shipment.deliveredAt)}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {hasMoreMap.orders && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingMoreTab === 'orders'}
                onClick={() => void loadDataTab('orders', { append: true })}
                className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {loadingMoreTab === 'orders' ? 'Loading...' : 'Load More Orders'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Users & Roles */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            {loadingTab === 'users' && users.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">Loading users...</div>
            ) : users.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">No users found.</div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Display Name</th>
                    <th className="py-3.5 px-4 font-semibold">User ID</th>
                    <th className="py-3.5 px-4 font-semibold">Joined</th>
                    <th className="py-3.5 px-4 font-semibold">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.uid}>
                      <td className="py-3.5 px-4 font-semibold text-slate-900">
                        {u.displayName}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-500">{u.uid}</td>
                      <td className="py-3.5 px-4 text-xs text-slate-500">
                        {formatDate(u.createdAt)}
                      </td>
                      <td className="py-3.5 px-4">
                        <select
                          value={u.role}
                          disabled={u.uid === firebaseUser?.uid}
                          onChange={(e) => {
                            const nextRole = e.target.value as UserRole;
                            void updateUserRoleByAdmin(
                              u.uid,
                              nextRole,
                              firebaseUser?.uid,
                            ).then(() => {
                              setUsers((prev) =>
                                prev.map((item) =>
                                  item.uid === u.uid ? { ...item, role: nextRole } : item,
                                ),
                              );
                            });
                          }}
                          aria-label={`Role for ${u.displayName}`}
                          className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-white disabled:opacity-60 cursor-pointer"
                        >
                          <option value="buyer">Buyer</option>
                          <option value="seller">Seller</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {hasMoreMap.users && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingMoreTab === 'users'}
                onClick={() => void loadDataTab('users', { append: true })}
                className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {loadingMoreTab === 'users' ? 'Loading...' : 'Load More Users'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Admin Security & Password Change */}
      {tab === 'security' && (
        <div className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-lg font-bold font-display text-slate-950">
                Change Admin Password
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Passwords are salted and hashed on the server using scrypt and never stored in
                plaintext. Changing your password immediately rotates your active Admin session.
              </p>
            </div>
          </div>

          {!adminSession?.canChangeInUi ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1.5">
              <p className="font-semibold text-slate-900">
                Managed by Server Environment Secret (<code className="font-mono">ADMIN_PASSWORD</code>)
              </p>
              <p className="leading-relaxed">
                Your admin login password is currently overridden by the{' '}
                <code className="font-mono font-semibold">ADMIN_PASSWORD</code> secret in Settings →
                Secrets. Update or remove that secret to manage password rotation directly inside
                this console.
              </p>
            </div>
          ) : (
            <form onSubmit={handleChangePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Current Admin Password
                </label>
                <input
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Admin Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confirm New Admin Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>

              {passwordFeedback && (
                <div
                  className={`p-3 rounded-lg text-xs border flex items-center gap-2 ${
                    passwordFeedback.isError
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {!passwordFeedback.isError && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  <span>{passwordFeedback.message}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={changingPassword}
                className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {changingPassword ? 'Updating Password...' : 'Update Admin Password'}
              </button>
            </form>
          )}
        </div>
      )}
      <ShippingLabelModal label={labelPreview} onClose={() => setLabelPreview(null)} />
    </div>
  );
}
