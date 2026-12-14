import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Heart,
  Package,
  RefreshCw,
  ShoppingBag,
  Truck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatCurrency, formatDate } from '../lib/assets';
import { formatShippingStatusLabel } from '../lib/shippingLabel';
import {
  cancelUnpaidCashfreeOrder,
  createCashfreeSession,
  launchCashfreeCheckout,
  verifyCashfreePayment,
} from '../services/cashfreeService';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  cancelOrderByBuyer,
  fetchBuyerOrdersPage,
  fetchOrderShipments,
  invalidateOrderCachesForUser,
  shouldHydrateOrderShipments,
  syncPostOrderClientCaches,
} from '../services/marketplaceService';
import type {
  Order,
  OrderShipment,
  OrderStatus,
  PortalView,
  Product,
} from '../types/marketplace';
import { ProductImage } from './ProductImage';

interface BuyerOrdersWishlistViewProps {
  mode: 'orders' | 'wishlist';
  products: Product[];
  onSelectProduct: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (product: Product) => void;
  onNavigate: (view: PortalView) => void;
}

const ORDER_STEPS: OrderStatus[] = [
  'placed',
  'confirmed',
  'packed',
  'shipped',
  'in_transit',
  'delivered',
];

function getStatusText(status: OrderStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'awaiting_payment':
      return { label: 'Awaiting Payment', colorClass: 'text-amber-700' };
    case 'payment_failed':
      return { label: 'Payment Failed', colorClass: 'text-rose-700' };
    case 'placed':
      return { label: 'Placed', colorClass: 'text-blue-700' };
    case 'confirmed':
      return { label: 'Confirmed', colorClass: 'text-indigo-700' };
    case 'packed':
      return { label: 'Packed', colorClass: 'text-indigo-700' };
    case 'shipped':
      return { label: 'Shipped', colorClass: 'text-amber-700' };
    case 'in_transit':
      return { label: 'In Transit', colorClass: 'text-amber-700' };
    case 'delivered':
      return { label: 'Delivered', colorClass: 'text-emerald-700' };
    case 'cancelled':
      return { label: 'Cancelled', colorClass: 'text-rose-700' };
  }
}

export function BuyerOrdersWishlistView({
  mode,
  products,
  onSelectProduct,
  onAddToCart,
  onToggleWishlist,
  onNavigate,
}: BuyerOrdersWishlistViewProps) {
  const { firebaseUser, wishlistRecords, signInWithGoogle } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [shipmentsByOrder, setShipmentsByOrder] = useState<Record<string, OrderShipment[]>>({});
  const [copiedTracking, setCopiedTracking] = useState<string | null>(null);
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    orderId: string;
    message: string;
    isError?: boolean;
  } | null>(null);

  const hydrateOrderShipments = async (ordersList: Order[], forceRefresh = false) => {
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

    setShipmentsByOrder((prev) => {
      const next = { ...prev };
      for (const { orderId, list } of results) {
        next[orderId] = list;
      }
      return next;
    });
  };

  const loadBuyerOrders = async (forceRefresh = false) => {
    if (!firebaseUser || mode !== 'orders') {
      setOrders([]);
      setShipmentsByOrder({});
      setOrdersCursor(null);
      setHasMoreOrders(false);
      setLoadingOrders(false);
      return;
    }
    setLoadingOrders(true);
    setOrdersError(null);
    try {
      const page = await fetchBuyerOrdersPage(firebaseUser.uid, { pageSize: 25, forceRefresh });
      setOrders(page.items);
      setOrdersCursor(page.lastDoc);
      setHasMoreOrders(page.hasMore);
      void hydrateOrderShipments(page.items, forceRefresh);
    } catch (err) {
      setOrdersError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoadingOrders(false);
    }
  };

  useEffect(() => {
    setOrders([]);
    setShipmentsByOrder({});
    setOrdersCursor(null);
    setHasMoreOrders(false);
    setActionFeedback(null);
    setOrdersError(null);
    void loadBuyerOrders(false);
  }, [firebaseUser?.uid, mode]);

  const handleLoadMoreOrders = async () => {
    if (!firebaseUser || loadingMoreOrders || !hasMoreOrders || !ordersCursor) return;
    setLoadingMoreOrders(true);
    setOrdersError(null);
    try {
      const nextPage = await fetchBuyerOrdersPage(firebaseUser.uid, {
        pageSize: 25,
        cursor: ordersCursor,
      });
      setOrders((prev) => {
        const map = new Map(prev.map((o) => [o.id, o]));
        for (const item of nextPage.items) map.set(item.id, item);
        return Array.from(map.values()).sort((a, b) => {
          const getMs = (ts: unknown): number => {
            if (!ts) return 0;
            if (typeof ts === 'number') return ts;
            if (typeof ts === 'string') return Date.parse(ts) || 0;
            if (typeof ts === 'object') {
              const obj = ts as { toMillis?: () => number; seconds?: number };
              if (typeof obj.toMillis === 'function') return obj.toMillis();
              if (typeof obj.seconds === 'number') return obj.seconds * 1000;
            }
            return 0;
          };
          return getMs(b.createdAt) - getMs(a.createdAt);
        });
      });
      setOrdersCursor(nextPage.lastDoc);
      setHasMoreOrders(nextPage.hasMore);
      void hydrateOrderShipments(nextPage.items, false);
    } catch (err) {
      setOrdersError(err instanceof Error ? err.message : 'Unable to load more orders.');
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Package className="w-10 h-10 text-slate-300 mx-auto" />
        <h1 className="text-2xl font-bold font-display text-slate-900">
          {mode === 'orders' ? 'Your Orders' : 'Saved Wishlist'}
        </h1>
        <p className="text-sm text-slate-600">
          Sign in to view your persisted {mode === 'orders' ? 'order history' : 'saved products'}.
        </p>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-5 py-2.5 bg-blue-700 text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  if (mode === 'wishlist') {
    const wishlistIds = new Set(wishlistRecords.map((w) => w.productId));
    const savedProducts = products.filter((p) => wishlistIds.has(p.id));

    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-bold font-display text-slate-950">Saved Items</h1>
            <p className="text-sm text-slate-500 tabular-nums">
              {savedProducts.length} saved {savedProducts.length === 1 ? 'product' : 'products'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('storefront')}
            className="text-sm font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Browse Catalog
          </button>
        </div>

        {savedProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
            <Heart className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-base font-semibold text-slate-900">No saved items yet</p>
            <p className="text-sm text-slate-500">
              Tap the heart icon on any SSC BRAND product to keep track of it here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {savedProducts.map((product) => (
              <div
                key={product.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => onSelectProduct(product)}
                  className="aspect-[4/3] bg-slate-100 block text-left cursor-pointer"
                >
                  <ProductImage
                    src={product.imageUrl}
                    alt={product.title}
                    category={product.category}
                  />
                </button>
                <div className="p-5 flex-1 flex flex-col space-y-3">
                  <div>
                    <p className="text-xs text-slate-500">
                      {product.brand} · {product.category}
                    </p>
                    <h2 className="text-base font-semibold text-slate-900 line-clamp-1 mt-0.5">
                      {product.title}
                    </h2>
                    <p className="text-base font-bold text-slate-950 mt-1 tabular-nums">
                      {formatCurrency(product.price)}
                    </p>
                  </div>
                  <div className="mt-auto flex gap-2 pt-2">
                    <button
                      type="button"
                      disabled={product.stock <= 0}
                      onClick={() => onAddToCart(product)}
                      className="flex-1 py-2 px-3 bg-slate-900 hover:bg-blue-700 disabled:bg-slate-200 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>Move to Bag</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleWishlist(product)}
                      className="px-3 py-2 border border-slate-200 text-slate-600 hover:text-rose-700 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const handleVerifyOrRetryPayment = async (order: Order) => {
    setBusyOrderId(order.id);
    setActionFeedback(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      if (order.cfOrderId || order.cfPaymentSessionId) {
        const verified = await verifyCashfreePayment(idToken, order.id);
        if (verified.outcome === 'SUCCESS') {
          syncPostOrderClientCaches(
            firebaseUser.uid,
            order.items.map((i) => i.productId),
          );
          await loadBuyerOrders(true);
          setActionFeedback({
            orderId: order.id,
            message: 'Payment verified and order confirmed.',
          });
          return;
        }
        if (verified.outcome === 'CANCELLED') {
          await loadBuyerOrders(true);
          setActionFeedback({
            orderId: order.id,
            message: verified.reason || 'Payment was cancelled.',
            isError: true,
          });
          return;
        }
      }

      // Open Cashfree checkout session to complete or retry payment
      const session = await createCashfreeSession(idToken, {
        orderId: order.id,
        idempotencyKey: `${order.id}_orders_retry`,
        customerPhone: order.shippingAddress.phone,
      });
      if (session.alreadyPaid) {
        const postVerify = await verifyCashfreePayment(idToken, order.id);
        if (postVerify.outcome === 'SUCCESS') {
          syncPostOrderClientCaches(
            firebaseUser.uid,
            order.items.map((i) => i.productId),
          );
        }
        await loadBuyerOrders(true);
        setActionFeedback({
          orderId: order.id,
          message:
            postVerify.outcome === 'SUCCESS'
              ? 'Payment verified and order confirmed.'
              : postVerify.reason || 'Payment status updated.',
          isError: postVerify.outcome !== 'SUCCESS' && postVerify.outcome !== 'PENDING',
        });
        return;
      }
      const checkoutOutcome = await launchCashfreeCheckout(session.paymentSessionId);
      if (!checkoutOutcome.redirected) {
        const postVerify = await verifyCashfreePayment(idToken, order.id);
        if (postVerify.outcome === 'SUCCESS') {
          syncPostOrderClientCaches(
            firebaseUser.uid,
            order.items.map((i) => i.productId),
          );
        }
        await loadBuyerOrders(true);
        setActionFeedback({
          orderId: order.id,
          message:
            postVerify.outcome === 'SUCCESS'
              ? 'Payment verified and order confirmed.'
              : postVerify.reason || 'Payment status updated.',
          isError: postVerify.outcome === 'FAILED' || postVerify.outcome === 'CANCELLED',
        });
      }
    } catch (err) {
      setActionFeedback({
        orderId: order.id,
        message: err instanceof Error ? err.message : 'Could not verify payment.',
        isError: true,
      });
    } finally {
      setBusyOrderId(null);
    }
  };

  // Orders View
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-950">Your Orders</h1>
          <p className="text-sm text-slate-500 tabular-nums">
            {orders.length} {orders.length === 1 ? 'order' : 'orders'} associated with your account
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void loadBuyerOrders(true)}
            disabled={loadingOrders}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('storefront')}
            className="text-sm font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Continue Shopping
          </button>
        </div>
      </div>

      {ordersError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800">
          {ordersError}
        </div>
      )}

      {loadingOrders ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading your orders...
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <Package className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-base font-semibold text-slate-900">No orders placed yet</p>
          <p className="text-sm text-slate-500">
            Once you complete a purchase on SSC BRAND, live order status and receipts will appear
            here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {orders.map((order) => {
            const st = getStatusText(order.status);
            const shipments = shipmentsByOrder[order.id] || [];
            const currentStepIdx = ORDER_STEPS.indexOf(order.status);
            const isUnpaidOnline =
              order.status === 'awaiting_payment' || order.status === 'payment_failed';
            const anyPackedOrShipped = shipments.some((s) =>
              ['packed', 'shipped', 'in_transit', 'delivered'].includes(s.shippingStatus),
            );
            const canCancelPlaced =
              (order.status === 'placed' || order.status === 'confirmed') && !anyPackedOrShipped;
            const isBusy = busyOrderId === order.id;

            return (
              <article
                key={order.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                    <div>
                      <span className="text-slate-500 block">Order Number</span>
                      <span className="font-mono font-semibold text-slate-900">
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
                      <span className="text-slate-500 block">Total</span>
                      <span className="font-bold text-slate-950 tabular-nums">
                        {formatCurrency(order.totalAmount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Payment</span>
                      <span className="font-medium text-slate-800">
                        {order.paymentMethod} · {order.paymentStatus}
                        {order.cfPaymentGroup ? ` (${order.cfPaymentGroup})` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className={`inline-flex items-center gap-1.5 font-semibold ${st.colorClass}`}>
                      {order.status === 'cancelled' || order.status === 'payment_failed' ? (
                        <XCircle className="w-4 h-4" />
                      ) : order.status === 'awaiting_payment' ? (
                        <Clock className="w-4 h-4" />
                      ) : order.status === 'delivered' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Truck className="w-4 h-4" />
                      )}
                      {st.label}
                    </span>

                    {isUnpaidOnline && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerifyOrRetryPayment(order)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white rounded-lg font-medium cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          <span>{isBusy ? 'Processing...' : 'Complete / Verify Payment'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyOrderId(order.id);
                            setActionFeedback(null);
                            try {
                              const idToken = await firebaseUser.getIdToken();
                              await cancelUnpaidCashfreeOrder(idToken, order.id);
                              invalidateOrderCachesForUser(firebaseUser.uid);
                              await loadBuyerOrders(true);
                            } catch (err) {
                              setActionFeedback({
                                orderId: order.id,
                                message:
                                  err instanceof Error ? err.message : 'Unable to cancel order.',
                                isError: true,
                              });
                            } finally {
                              setBusyOrderId(null);
                            }
                          }}
                          className="px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-lg font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    )}

                    {canCancelPlaced && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyOrderId(order.id);
                          try {
                            await cancelOrderByBuyer(order.id, firebaseUser.uid);
                            setOrders((prev) =>
                              prev.map((o) =>
                                o.id === order.id ? { ...o, status: 'cancelled' } : o,
                              ),
                            );
                          } finally {
                            setBusyOrderId(null);
                          }
                        }}
                        className="px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-lg font-medium cursor-pointer"
                      >
                        {isBusy ? 'Cancelling...' : 'Cancel Order'}
                      </button>
                    )}
                  </div>
                </div>

                {actionFeedback?.orderId === order.id && (
                  <div
                    className={`px-6 py-2.5 text-xs font-medium border-b ${
                      actionFeedback.isError
                        ? 'bg-rose-50 text-rose-800 border-rose-100'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-100'
                    }`}
                  >
                    {actionFeedback.message}
                  </div>
                )}

                {isUnpaidOnline && (
                  <div className="px-6 py-3 bg-amber-50/70 border-b border-amber-100 text-xs text-amber-900">
                    {order.cfFailureReason
                      ? `${order.cfFailureReason} Complete Cashfree payment verification above to confirm this order.`
                      : 'Awaiting Cashfree payment confirmation. Sellers will begin fulfillment once payment is verified.'}
                  </div>
                )}

                {/* Progress Bar for active paid/COD orders */}
                {!isUnpaidOnline && order.status !== 'cancelled' && (
                  <div className="px-6 py-4 border-b border-slate-100 grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
                    {ORDER_STEPS.map((step, idx) => {
                      const reached = idx <= currentStepIdx;
                      return (
                        <div key={step} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full ${
                              reached ? 'bg-blue-700' : 'bg-slate-200'
                            }`}
                          />
                          <p
                            className={
                              reached ? 'font-semibold text-slate-900' : 'text-slate-400'
                            }
                          >
                            {formatShippingStatusLabel(step)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="p-6 space-y-4">
                  {order.items.map((item, idx) => (
                    <div key={`${item.productId}_${idx}`} className="flex items-center gap-4">
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                        <ProductImage src={item.imageUrl} alt={item.title} compact />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                        <p className="text-xs text-slate-500">
                          Seller: {item.sellerStoreName} · Qty: {item.quantity}
                        </p>
                      </div>
                      <p className="text-sm font-bold text-slate-950 tabular-nums">
                        {formatCurrency(item.price * item.quantity)}
                      </p>
                    </div>
                  ))}

                  {/* Live Courier & Shipment Tracking Info */}
                  {!isUnpaidOnline && order.status !== 'cancelled' && shipments.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2.5">
                      <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-blue-700" />
                        <span>Shipment & Delivery Tracking</span>
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {shipments.map((shipment) => {
                          const trackingKey = `${order.id}_${shipment.sellerId}`;
                          const isCopied = copiedTracking === trackingKey;
                          return (
                            <div
                              key={shipment.sellerId}
                              className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 truncate">
                                  {shipment.sellerStoreName}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                                  {formatShippingStatusLabel(shipment.shippingStatus)}
                                </span>
                              </div>
                              {shipment.courierName || shipment.trackingId ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
                                  <span>
                                    Courier:{' '}
                                    <strong className="text-slate-900">
                                      {shipment.courierName || 'Pending'}
                                    </strong>
                                  </span>
                                  {shipment.trackingId && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                          void navigator.clipboard.writeText(
                                            shipment.trackingId || '',
                                          );
                                          setCopiedTracking(trackingKey);
                                          setTimeout(
                                            () =>
                                              setCopiedTracking((cur) =>
                                                cur === trackingKey ? null : cur,
                                              ),
                                            1800,
                                          );
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 font-mono text-[11px] bg-white border border-slate-200 px-2 py-0.5 rounded hover:bg-slate-100 text-slate-800 cursor-pointer"
                                      title="Copy Tracking ID"
                                    >
                                      <span>{shipment.trackingId}</span>
                                      {isCopied ? (
                                        <Check className="w-3 h-3 text-emerald-700" />
                                      ) : (
                                        <Copy className="w-3 h-3 text-slate-400" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500">
                                  Courier details will appear once dispatched.
                                </p>
                              )}
                              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-500 pt-1">
                                {shipment.confirmedAt && (
                                  <span>Confirmed {formatDate(shipment.confirmedAt)}</span>
                                )}
                                {shipment.packedAt && (
                                  <span>Packed {formatDate(shipment.packedAt)}</span>
                                )}
                                {shipment.shippedAt && (
                                  <span>Shipped {formatDate(shipment.shippedAt)}</span>
                                )}
                                {shipment.inTransitAt && (
                                  <span>In Transit {formatDate(shipment.inTransitAt)}</span>
                                )}
                                {shipment.deliveredAt && (
                                  <span>Delivered {formatDate(shipment.deliveredAt)}</span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      Delivering to{' '}
                      <strong className="text-slate-800">{order.shippingAddress.fullName}</strong> —{' '}
                      {order.shippingAddress.line1}, {order.shippingAddress.city},{' '}
                      {order.shippingAddress.state} {order.shippingAddress.postalCode} (
                      {order.shippingAddress.phone})
                    </span>
                    {order.cfPaymentId && (
                      <span className="font-mono text-[11px] text-slate-500">
                        Ref: {order.cfPaymentId}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {hasMoreOrders && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => void handleLoadMoreOrders()}
                disabled={loadingMoreOrders}
                className="px-5 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
              >
                {loadingMoreOrders ? 'Loading more orders...' : 'Load More Orders'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
