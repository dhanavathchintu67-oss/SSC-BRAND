import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Truck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatCurrency } from '../lib/assets';
import {
  cancelUnpaidCashfreeOrder,
  createCashfreeSession,
  fetchCashfreeConfig,
  launchCashfreeCheckout,
  verifyCashfreePayment,
  type CashfreeConfigResponse,
} from '../services/cashfreeService';
import {
  createPendingCashfreeOrder,
  invalidateOrderCachesForUser,
  placeOrder,
  saveUserPrivateProfile,
  syncPostOrderClientCaches,
} from '../services/marketplaceService';
import type { PaymentMethod, PortalView } from '../types/marketplace';
import type { HydratedCartItem } from './CartDrawer';
import { ProductImage } from './ProductImage';

interface CheckoutViewProps {
  items: HydratedCartItem[];
  returnOrderId?: string | null;
  onClearReturnOrderId?: () => void;
  onBack: () => void;
  onNavigate: (view: PortalView) => void;
}

type PaymentOutcomeState =
  | {
      type: 'SUCCESS';
      orderId: string;
      orderNumber: string;
      total: number;
      method: string;
      isCOD?: boolean;
      cfOrderId?: string;
      cfPaymentId?: string;
      paymentGroup?: string;
    }
  | {
      type: 'PENDING' | 'UNVERIFIED';
      orderId: string;
      orderNumber: string;
      total: number;
      message: string;
    }
  | {
      type: 'FAILED' | 'USER_DROPPED' | 'CANCELLED';
      orderId: string;
      orderNumber: string;
      total: number;
      message: string;
    };

export function CheckoutView({
  items,
  returnOrderId,
  onClearReturnOrderId,
  onBack,
  onNavigate,
}: CheckoutViewProps) {
  const { firebaseUser, userAccount, privateProfile, signInWithGoogle } = useAuth();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [line1, setLine1] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [saveAddress, setSaveAddress] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cashfreeConfig, setCashfreeConfig] = useState<CashfreeConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [paymentState, setPaymentState] = useState<PaymentOutcomeState | null>(null);

  const submittingRef = useRef(false);
  const verifyingReturnRef = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const pendingOrderRef = useRef<{
    fingerprint: string;
    orderId: string;
    orderNumber: string;
  } | null>(null);

  useEffect(() => {
    setFullName('');
    setPhone('');
    setLine1('');
    setCity('');
    setStateName('');
    setPostalCode('');
    setPaymentState(null);
    setError(null);
    setStatusMessage(null);
    pendingOrderRef.current = null;
  }, [firebaseUser?.uid]);

  useEffect(() => {
    let active = true;
    fetchCashfreeConfig()
      .then((cfg) => {
        if (active) setCashfreeConfig(cfg);
      })
      .catch(() => {
        if (active) {
          setCashfreeConfig({
            configured: false,
            environment: 'unconfigured',
            supportedMethods: ['UPI', 'DEBIT_CARD', 'CREDIT_CARD', 'NET_BANKING'],
          });
        }
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (userAccount && !fullName) setFullName(userAccount.displayName);
    if (privateProfile) {
      if (privateProfile.phone && !phone) setPhone(privateProfile.phone);
      if (privateProfile.addressLine1 && !line1) setLine1(privateProfile.addressLine1);
      if (privateProfile.city && !city) setCity(privateProfile.city);
      if (privateProfile.state && !stateName) setStateName(privateProfile.state);
      if (privateProfile.postalCode && !postalCode) setPostalCode(privateProfile.postalCode);
    }
  }, [userAccount, privateProfile]);

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const shippingFee = subtotal === 0 || subtotal >= 999 ? 0 : 79;
  const totalAmount = subtotal + shippingFee;

  const checkoutFingerprint = useMemo(() => {
    const itemSig = items.map((i) => `${i.product.id}:${i.quantity}`).join('|');
    return `${itemSig}::${paymentMethod}::${fullName.trim()}::${phone.trim()}::${line1.trim()}::${postalCode.trim()}`;
  }, [items, paymentMethod, fullName, phone, line1, postalCode]);

  const runVerification = useCallback(
    async (
      orderId: string,
      fallbackTotal: number,
      fallbackOrderNumber?: string,
      sdkErrorMessage?: string,
    ) => {
      if (!firebaseUser) return;
      setSubmitting(true);
      setStatusMessage('Verifying payment with Cashfree...');
      setError(null);
      try {
        const idToken = await firebaseUser.getIdToken();
        const verified = await verifyCashfreePayment(idToken, orderId);
        const resolvedTotal = verified.totalAmount || fallbackTotal;

        if (verified.outcome === 'SUCCESS') {
          pendingOrderRef.current = null;
          syncPostOrderClientCaches(
            firebaseUser.uid,
            itemsRef.current.map((i) => i.product.id),
          );
          setPaymentState({
            type: 'SUCCESS',
            orderId: verified.orderId,
            orderNumber: verified.orderNumber,
            total: resolvedTotal,
            method: verified.paymentGroup ? `Cashfree (${verified.paymentGroup})` : 'Cashfree Online',
            isCOD: false,
            cfOrderId: verified.cfOrderId,
            cfPaymentId: verified.cfPaymentId,
            paymentGroup: verified.paymentGroup,
          });
        } else if (verified.outcome === 'PENDING') {
          setPaymentState({
            type: 'PENDING',
            orderId: verified.orderId,
            orderNumber: verified.orderNumber,
            total: resolvedTotal,
            message: sdkErrorMessage
              ? `${sdkErrorMessage} Your order has NOT been confirmed.`
              : verified.reason ||
                'Your bank or UPI provider has not confirmed settlement yet. Check status again in a few moments.',
          });
        } else if (verified.outcome === 'USER_DROPPED') {
          setPaymentState({
            type: 'USER_DROPPED',
            orderId: verified.orderId,
            orderNumber: verified.orderNumber,
            total: resolvedTotal,
            message:
              verified.reason ||
              'Cashfree Checkout was closed before payment completion. No amount was deducted.',
          });
        } else if (verified.outcome === 'CANCELLED') {
          pendingOrderRef.current = null;
          invalidateOrderCachesForUser(firebaseUser.uid);
          setPaymentState({
            type: 'CANCELLED',
            orderId: verified.orderId,
            orderNumber: verified.orderNumber,
            total: resolvedTotal,
            message: verified.reason || 'Payment was cancelled before completion.',
          });
        } else {
          invalidateOrderCachesForUser(firebaseUser.uid);
          setPaymentState({
            type: 'FAILED',
            orderId: verified.orderId,
            orderNumber: verified.orderNumber,
            total: resolvedTotal,
            message: verified.reason || 'Payment could not be completed. You can retry safely.',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to verify payment status.';
        setError(msg);
        setPaymentState({
          type: 'UNVERIFIED',
          orderId,
          orderNumber: fallbackOrderNumber || pendingOrderRef.current?.orderNumber || orderId,
          total: fallbackTotal,
          message: `Payment could not be verified with Cashfree yet (${msg}). Your order has NOT been confirmed.`,
        });
      } finally {
        setStatusMessage(null);
        setSubmitting(false);
        submittingRef.current = false;
      }
    },
    [firebaseUser],
  );

  // Handle Cashfree return_url redirect (?cf_order_id=...)
  useEffect(() => {
    if (!returnOrderId || !firebaseUser) return;
    if (verifyingReturnRef.current === returnOrderId) return;
    verifyingReturnRef.current = returnOrderId;
    void runVerification(returnOrderId, totalAmount).finally(() => {
      verifyingReturnRef.current = null;
      onClearReturnOrderId?.();
    });
  }, [returnOrderId, firebaseUser, totalAmount, runVerification, onClearReturnOrderId]);

  const handleRetryCashfreeSession = useCallback(
    async (orderId: string, total: number, orderNumber: string) => {
      if (!firebaseUser) return;
      setSubmitting(true);
      setError(null);
      try {
        const idToken = await firebaseUser.getIdToken();
        const session = await createCashfreeSession(idToken, {
          orderId,
          idempotencyKey: `${orderId}_retry`,
          customerPhone: phone.trim(),
        });
        if (session.alreadyPaid) {
          await runVerification(orderId, total, orderNumber);
          return;
        }
        const checkoutRes = await launchCashfreeCheckout(session.paymentSessionId);
        if (!checkoutRes.redirected) {
          await runVerification(orderId, total, orderNumber, checkoutRes.errorMessage);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to retry payment.');
        setSubmitting(false);
      }
    },
    [firebaseUser, phone, runVerification],
  );

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Lock className="w-10 h-10 text-slate-300 mx-auto" />
        <h1 className="text-2xl font-bold font-display text-slate-900">Sign in to Checkout</h1>
        <p className="text-sm text-slate-600">
          Your order, verified payment receipts, and delivery address are stored securely in your
          SSC BRAND account.
        </p>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-5 py-3 bg-blue-700 text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  if (paymentState?.type === 'SUCCESS') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-5">
          <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-600" />
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-emerald-700">
              {paymentState.isCOD
                ? 'Cash on Delivery Order Placed'
                : 'Payment Verified · Order Confirmed'}
            </p>
            <h1 className="text-2xl font-bold font-display text-slate-950 font-mono">
              {paymentState.isCOD
                ? `Order #${paymentState.orderNumber} Placed`
                : `Order #${paymentState.orderNumber} Confirmed`}
            </h1>
            <p className="text-sm text-slate-600">
              Total ({paymentState.method}):{' '}
              <strong className="text-slate-900 tabular-nums">
                {formatCurrency(paymentState.total)}
              </strong>
            </p>
            {paymentState.cfPaymentId && (
              <p className="text-xs text-slate-500 font-mono pt-1">
                Cashfree Payment ID: {paymentState.cfPaymentId}
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-3 pt-4">
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              Track Order Status
            </button>
            <button
              type="button"
              onClick={() => onNavigate('storefront')}
              className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (paymentState?.type === 'PENDING' || paymentState?.type === 'UNVERIFIED') {
    const isUnverified = paymentState.type === 'UNVERIFIED';
    return (
      <div className="max-w-2xl mx-auto px-4 py-14">
        <div className="bg-white border border-amber-200 rounded-xl p-8 sm:p-10 text-center space-y-5">
          {isUnverified ? (
            <AlertTriangle className="w-12 h-12 text-amber-600 mx-auto" />
          ) : (
            <Clock className="w-12 h-12 text-amber-600 mx-auto" />
          )}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-amber-700">
              {isUnverified
                ? 'Payment Unverified · Order Not Confirmed'
                : 'Payment Confirmation Pending · Order Not Confirmed'}
            </p>
            <h1 className="text-2xl font-bold font-display text-slate-950 font-mono">
              Order #{paymentState.orderNumber}
            </h1>
            <p className="text-sm text-slate-600 max-w-md mx-auto">{paymentState.message}</p>
          </div>
          {error && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                void runVerification(
                  paymentState.orderId,
                  paymentState.total,
                  paymentState.orderNumber,
                )
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
              <span>{submitting ? 'Checking...' : 'Check Payment Status'}</span>
            </button>
            {items.length > 0 && (
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  void handleRetryCashfreeSession(
                    paymentState.orderId,
                    paymentState.total,
                    paymentState.orderNumber,
                  )
                }
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Retry Cashfree Payment
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setError(null);
                try {
                  const idToken = await firebaseUser.getIdToken();
                  await cancelUnpaidCashfreeOrder(idToken, paymentState.orderId);
                  invalidateOrderCachesForUser(firebaseUser.uid);
                  pendingOrderRef.current = null;
                  setPaymentState(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Could not cancel order.');
                } finally {
                  setSubmitting(false);
                }
              }}
              className="px-5 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold rounded-lg cursor-pointer"
            >
              Cancel Unpaid Order
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (
    paymentState?.type === 'FAILED' ||
    paymentState?.type === 'USER_DROPPED' ||
    paymentState?.type === 'CANCELLED'
  ) {
    const canRetryExisting =
      (paymentState.type === 'FAILED' || paymentState.type === 'USER_DROPPED') && items.length > 0;
    return (
      <div className="max-w-2xl mx-auto px-4 py-14">
        <div
          className={`bg-white border rounded-xl p-8 sm:p-10 text-center space-y-5 ${
            paymentState.type === 'USER_DROPPED' ? 'border-amber-200' : 'border-rose-200'
          }`}
        >
          <XCircle
            className={`w-12 h-12 mx-auto ${
              paymentState.type === 'USER_DROPPED' ? 'text-amber-600' : 'text-rose-600'
            }`}
          />
          <div className="space-y-2">
            <p
              className={`text-xs font-semibold ${
                paymentState.type === 'USER_DROPPED' ? 'text-amber-700' : 'text-rose-700'
              }`}
            >
              {paymentState.type === 'CANCELLED'
                ? 'Payment Cancelled · Order Not Confirmed'
                : paymentState.type === 'USER_DROPPED'
                  ? 'Payment Not Completed · Order Pending'
                  : 'Payment Failed · Order Not Confirmed'}
            </p>
            <h1 className="text-2xl font-bold font-display text-slate-950 font-mono">
              Order #{paymentState.orderNumber}
            </h1>
            <p className="text-sm text-slate-600 max-w-md mx-auto">{paymentState.message}</p>
          </div>
          {error && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            {canRetryExisting && (
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  void handleRetryCashfreeSession(
                    paymentState.orderId,
                    paymentState.total,
                    paymentState.orderNumber,
                  )
                }
                className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {submitting ? 'Opening Cashfree...' : 'Retry Cashfree Payment'}
              </button>
            )}
            {paymentState.type !== 'CANCELLED' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  void runVerification(
                    paymentState.orderId,
                    paymentState.total,
                    paymentState.orderNumber,
                  )
                }
                className="px-5 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold rounded-lg cursor-pointer"
              >
                Check Status Again
              </button>
            )}
            <button
              type="button"
              onClick={() => setPaymentState(null)}
              className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
            >
              Return to Checkout
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold font-display text-slate-900">
          {statusMessage ? statusMessage : 'No items in checkout'}
        </h1>
        <p className="text-sm text-slate-600">
          {statusMessage
            ? 'Please wait while we confirm your transaction status.'
            : 'Add at least one product to your bag first.'}
        </p>
        {!statusMessage && (
          <button
            type="button"
            onClick={onBack}
            className="px-5 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg cursor-pointer"
          >
            Back to Catalog
          </button>
        )}
      </div>
    );
  }

  const isOnlineMethod = paymentMethod !== 'COD';
  const cashfreeReady = Boolean(cashfreeConfig?.configured);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    if (
      fullName.trim().length < 2 ||
      phone.trim().length < 5 ||
      line1.trim().length < 3 ||
      city.trim().length < 2 ||
      stateName.trim().length < 2 ||
      postalCode.trim().length < 3
    ) {
      setError('Please complete all required delivery address fields.');
      return;
    }

    if (isOnlineMethod && !cashfreeReady) {
      setError(
        cashfreeConfig?.configError ||
          'Cashfree Live Production Payments is not activated on the server yet, or use Cash on Delivery.',
      );
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    const shippingAddress = {
      fullName: fullName.trim(),
      phone: phone.trim(),
      line1: line1.trim(),
      city: city.trim(),
      state: stateName.trim(),
      postalCode: postalCode.trim(),
    };

    try {
      if (saveAddress && firebaseUser.email) {
        await saveUserPrivateProfile(firebaseUser.uid, firebaseUser.email, {
          displayName: fullName.trim(),
          phone: phone.trim(),
          addressLine1: line1.trim(),
          city: city.trim(),
          state: stateName.trim(),
          postalCode: postalCode.trim(),
          country: 'India',
        });
      }

      if (paymentMethod === 'COD') {
        setStatusMessage('Placing Cash on Delivery order...');
        const result = await placeOrder({
          buyerId: firebaseUser.uid,
          buyerName: fullName.trim(),
          cartEntries: items,
          shippingAddress,
          paymentMethod: 'COD',
        });
        pendingOrderRef.current = null;
        setPaymentState({
          type: 'SUCCESS',
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          total: totalAmount,
          method: 'Cash on Delivery',
          isCOD: true,
        });
        submittingRef.current = false;
        setSubmitting(false);
        setStatusMessage(null);
        return;
      }

      // Online payment via Cashfree Payment Sessions (Production)
      setStatusMessage('Preparing secure Cashfree payment session...');
      let orderRef = pendingOrderRef.current;
      if (!orderRef || orderRef.fingerprint !== checkoutFingerprint) {
        const created = await createPendingCashfreeOrder({
          buyerId: firebaseUser.uid,
          buyerName: fullName.trim(),
          cartEntries: items,
          shippingAddress,
          paymentMethod: paymentMethod as 'UPI' | 'CARD' | 'NETBANKING' | 'CASHFREE',
        });
        orderRef = {
          fingerprint: checkoutFingerprint,
          orderId: created.orderId,
          orderNumber: created.orderNumber,
        };
        pendingOrderRef.current = orderRef;
      }

      const idToken = await firebaseUser.getIdToken();
      const session = await createCashfreeSession(idToken, {
        orderId: orderRef.orderId,
        idempotencyKey: orderRef.orderId,
        customerPhone: phone.trim(),
      });

      if (session.alreadyPaid) {
        await runVerification(orderRef.orderId, totalAmount, orderRef.orderNumber);
        return;
      }

      setStatusMessage('Waiting for Cashfree Checkout completion...');
      const checkoutOutcome = await launchCashfreeCheckout(session.paymentSessionId);

      if (checkoutOutcome.redirected) {
        // Cashfree redirected browser window to bank/3DS; verification runs on return_url
        return;
      }

      await runVerification(
        orderRef.orderId,
        totalAmount,
        orderRef.orderNumber,
        checkoutOutcome.errorMessage,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initiate checkout.');
      setStatusMessage(null);
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-950 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Storefront</span>
      </button>

      <h1 className="text-2xl sm:text-3xl font-bold font-display text-slate-950">Checkout</h1>

      <form onSubmit={handleSubmit} className="grid lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6">
          {/* Shipping Address */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold font-display text-slate-900">1. Delivery Address</h2>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  required
                  maxLength={24}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Street Address / House / Landmark
              </label>
              <input
                type="text"
                required
                maxLength={200}
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
                placeholder="Flat, building, street name"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              />
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Postal Code</label>
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={saveAddress}
                onChange={(e) => setSaveAddress(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Save this delivery address to my private profile</span>
            </label>
          </div>

          {/* Payment Method */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold font-display text-slate-900">2. Payment Method</h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>
                  {loadingConfig
                    ? 'Cashfree Payments (Checking...)'
                    : cashfreeReady
                      ? 'Cashfree Live Production Payments'
                      : 'Cashfree Live Payments (Configuration Required)'}
                </span>
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {[
                {
                  id: 'UPI' as const,
                  label: 'UPI Instant',
                  desc: 'Google Pay, PhonePe, Paytm, BHIM via Cashfree',
                  icon: Smartphone,
                },
                {
                  id: 'CARD' as const,
                  label: 'Credit & Debit Cards',
                  desc: 'Visa, Mastercard, RuPay via Cashfree',
                  icon: CreditCard,
                },
                {
                  id: 'NETBANKING' as const,
                  label: 'Net Banking',
                  desc: 'HDFC, ICICI, SBI, Axis & 50+ Indian banks',
                  icon: Building2,
                },
                {
                  id: 'COD' as const,
                  label: 'Cash on Delivery',
                  desc: 'Pay cash or UPI upon doorstep delivery',
                  icon: Truck,
                },
              ].map((option) => {
                const Icon = option.icon;
                const active = paymentMethod === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setPaymentMethod(option.id)}
                    className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-blue-700 bg-blue-50/40 ring-2 ring-blue-700/20'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <Icon className={`w-5 h-5 mb-2 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
                    <p className="text-sm font-semibold text-slate-900">{option.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{option.desc}</p>
                  </button>
                );
              })}
            </div>

            {isOnlineMethod && !loadingConfig && !cashfreeReady && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-3 text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {cashfreeConfig?.configError
                      ? 'Cashfree Environment Configuration Issue'
                      : 'Cashfree Server Credentials Required'}
                  </p>
                  <p className="text-amber-900 leading-relaxed">
                    {cashfreeConfig?.configError ? (
                      cashfreeConfig.configError
                    ) : (
                      <>
                        Set <code className="font-mono font-semibold">CASHFREE_ENV=production</code>{' '}
                        along with{' '}
                        <code className="font-mono font-semibold">CASHFREE_PRODUCTION_APP_ID</code>{' '}
                        and{' '}
                        <code className="font-mono font-semibold">
                          CASHFREE_PRODUCTION_SECRET_KEY
                        </code>{' '}
                        in server secrets once Cashfree merchant activation is complete.
                      </>
                    )}
                  </p>
                </div>
              </div>
            )}

            {isOnlineMethod && cashfreeReady && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5 text-xs text-slate-600">
                <Lock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <p>
                  You will complete payment inside Cashfree&apos;s encrypted checkout session
                  supporting UPI, Debit Cards, Credit Cards, and Net Banking. Your order is marked
                  confirmed only after server-side payment verification.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Order Summary */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <h2 className="text-lg font-bold font-display text-slate-900">Order Summary</h2>

          <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
            {items.map(({ product, quantity }) => (
              <div key={product.id} className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                  <ProductImage
                    src={product.imageUrl}
                    alt={product.title}
                    category={product.category}
                    compact
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{product.title}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Qty {quantity} × {formatCurrency(product.price)}
                  </p>
                </div>
                <p className="text-sm font-bold text-slate-950 tabular-nums">
                  {formatCurrency(product.price * quantity)}
                </p>
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-4 border-t border-slate-200 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Items Subtotal</span>
              <span className="tabular-nums font-medium text-slate-900">
                {formatCurrency(subtotal)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Shipping</span>
              <span className="tabular-nums font-medium text-slate-900">
                {shippingFee === 0 ? 'Free' : formatCurrency(shippingFee)}
              </span>
            </div>
            <div className="flex justify-between text-base font-bold text-slate-950 pt-2 border-t border-slate-200">
              <span>Total Payable</span>
              <span className="tabular-nums">{formatCurrency(totalAmount)}</span>
            </div>
          </div>

          {statusMessage && (
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 font-medium">
              {statusMessage}
            </div>
          )}

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || (isOnlineMethod && !cashfreeReady && !loadingConfig)}
            className="w-full py-3.5 px-5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {submitting
              ? statusMessage || 'Processing...'
              : isOnlineMethod
                ? `Pay with Cashfree · ${formatCurrency(totalAmount)}`
                : `Place COD Order · ${formatCurrency(totalAmount)}`}
          </button>
        </div>
      </form>
    </div>
  );
}
