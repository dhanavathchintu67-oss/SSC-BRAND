import { useEffect, useMemo, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { StorefrontView } from './components/StorefrontView';
import { ProductDetailView } from './components/ProductDetailView';
import { CartDrawer, type HydratedCartItem } from './components/CartDrawer';
import { CheckoutView } from './components/CheckoutView';
import { BuyerOrdersWishlistView } from './components/BuyerOrdersWishlistView';
import { AccountView } from './components/AccountView';
import { SellerHubView } from './components/SellerHubView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { ShareProductModal } from './components/ShareProductModal';
import { InstagramPromoBanner } from './components/InstagramPromoBanner';
import {
  applyProductSeoMetadata,
  buildProductPath,
  parseProductIdFromLocation,
} from './lib/share';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  fetchActiveProductsPage,
  fetchApprovedSellers,
  getActiveProductById,
  onCatalogMutation,
  setCartItemQuantity,
  toggleWishlistItem,
} from './services/marketplaceService';
import type { PortalView, Product, SellerStore } from './types/marketplace';

function MarketplaceShell() {
  const {
    firebaseUser,
    cartRecords,
    wishlistRecords,
    authError,
    clearAuthError,
    signInWithGoogle,
  } = useAuth();

  const initialSharedProductId =
    typeof window !== 'undefined'
      ? parseProductIdFromLocation(window.location.pathname, window.location.search)
      : null;

  const [activeView, setActiveView] = useState<PortalView>(() =>
    initialSharedProductId ? 'product' : 'storefront',
  );
  const [returnOrderId, setReturnOrderId] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(
    () => initialSharedProductId,
  );
  const [directProduct, setDirectProduct] = useState<Product | null>(null);
  const [loadingDirectProduct, setLoadingDirectProduct] = useState<boolean>(() =>
    Boolean(initialSharedProductId),
  );
  const [shareTargetProduct, setShareTargetProduct] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsCursor, setProductsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [approvedSellers, setApprovedSellers] = useState<SellerStore[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cfOrderId = params.get('cf_order_id')?.trim();
    if (cfOrderId) {
      setReturnOrderId(cfOrderId);
      setActiveView('checkout');
      window.history.replaceState({}, '', '/');
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const nextId = parseProductIdFromLocation(window.location.pathname, window.location.search);
      if (nextId) {
        setSelectedProductId(nextId);
        setActiveView('product');
      } else {
        setActiveView('storefront');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const lastCatalogSyncAtRef = useRef<number>(0);
  const hasLoadedProductsRef = useRef<boolean>(false);
  const lastCatalogHadErrorRef = useRef<boolean>(false);

  const loadInitialCatalog = async (forceRefresh = false) => {
    setLoadingProducts(true);
    try {
      const [productsPage, sellersList] = await Promise.all([
        fetchActiveProductsPage({ forceRefresh }),
        fetchApprovedSellers(forceRefresh),
      ]);
      if (!productsPage.hadTransientError || productsPage.items.length > 0) {
        setProducts(productsPage.items);
        setProductsCursor(productsPage.lastDoc);
        setHasMoreProducts(productsPage.hasMore);
        hasLoadedProductsRef.current = productsPage.items.length > 0;
      }
      if (sellersList.length > 0 || !productsPage.hadTransientError) {
        setApprovedSellers(sellersList);
      }
      lastCatalogHadErrorRef.current = Boolean(productsPage.hadTransientError);
      lastCatalogSyncAtRef.current = Date.now();
    } finally {
      setLoadingProducts(false);
    }
  };

  useEffect(() => {
    void loadInitialCatalog(false);
    const handleOnline = () => {
      if (Date.now() - lastCatalogSyncAtRef.current < 60_000) return;
      const shouldForce = !hasLoadedProductsRef.current || lastCatalogHadErrorRef.current;
      void loadInitialCatalog(shouldForce);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  useEffect(() => {
    const getCreatedMs = (ts: unknown): number => {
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

    return onCatalogMutation((event) => {
      if (event.type === 'upsertProduct') {
        setProducts((prev) => {
          const rest = prev.filter((p) => p.id !== event.product.id);
          return [event.product, ...rest].sort(
            (a, b) => getCreatedMs(b.createdAt) - getCreatedMs(a.createdAt),
          );
        });
        setDirectProduct((cur) => (cur?.id === event.product.id ? event.product : cur));
      } else if (event.type === 'patchProduct') {
        let matched = false;
        setProducts((prev) => {
          const exists = prev.some((p) => p.id === event.productId);
          matched = exists;
          if (!exists) return prev;
          return prev.map((p) => (p.id === event.productId ? { ...p, ...event.patch } : p));
        });
        setDirectProduct((cur) =>
          cur?.id === event.productId ? { ...cur, ...event.patch } : cur,
        );
        if (!matched && event.patch.status === 'active') {
          void getActiveProductById(event.productId).then((fetched) => {
            if (!fetched) return;
            setProducts((prev) => {
              const rest = prev.filter((p) => p.id !== fetched.id);
              return [fetched, ...rest].sort(
                (a, b) => getCreatedMs(b.createdAt) - getCreatedMs(a.createdAt),
              );
            });
          });
        }
      } else if (event.type === 'removeProduct') {
        setProducts((prev) => prev.filter((p) => p.id !== event.productId));
        setDirectProduct((cur) => (cur?.id === event.productId ? null : cur));
      } else if (event.type === 'decrementStock') {
        const decMap = new Map(event.items.map((i) => [i.productId, i.quantity]));
        setProducts((prev) =>
          prev.map((p) => {
            const dec = decMap.get(p.id);
            return dec ? { ...p, stock: Math.max(0, p.stock - dec) } : p;
          }),
        );
        setDirectProduct((cur) => {
          if (!cur) return cur;
          const dec = decMap.get(cur.id);
          return dec ? { ...cur, stock: Math.max(0, cur.stock - dec) } : cur;
        });
      } else if (event.type === 'refreshProducts') {
        void fetchActiveProductsPage({ forceRefresh: true }).then((page) => {
          setProducts(page.items);
          setProductsCursor(page.lastDoc);
          setHasMoreProducts(page.hasMore);
        });
      } else if (event.type === 'refreshSellers') {
        void fetchApprovedSellers(true).then(setApprovedSellers);
      }
    });
  }, []);

  const handleLoadMoreProducts = async () => {
    if (loadingMoreProducts || !hasMoreProducts) return;
    setLoadingMoreProducts(true);
    try {
      // If Page 1 came from localStorage (productsCursor === null), fetch a larger live window once to obtain a cursor without skipping/duplicating
      if (!productsCursor) {
        const expanded = await fetchActiveProductsPage({
          pageSize: products.length + 24,
          forceRefresh: true,
        });
        setProducts(expanded.items);
        setProductsCursor(expanded.lastDoc);
        setHasMoreProducts(expanded.hasMore);
        return;
      }
      const nextPage = await fetchActiveProductsPage({ cursor: productsCursor });
      setProducts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const item of nextPage.items) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setProductsCursor(nextPage.lastDoc);
      setHasMoreProducts(nextPage.hasMore);
    } finally {
      setLoadingMoreProducts(false);
    }
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const productFromList = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId],
  );

  useEffect(() => {
    if (activeView !== 'product' || !selectedProductId) {
      setLoadingDirectProduct(false);
      return;
    }
    if (productFromList) {
      setDirectProduct(productFromList);
      setLoadingDirectProduct(false);
      return;
    }
    let active = true;
    setLoadingDirectProduct(true);
    getActiveProductById(selectedProductId)
      .then((found) => {
        if (active) setDirectProduct(found);
      })
      .catch(() => {
        if (active) setDirectProduct(null);
      })
      .finally(() => {
        if (active) setLoadingDirectProduct(false);
      });
    return () => {
      active = false;
    };
  }, [activeView, selectedProductId, productFromList]);

  const selectedProduct = productFromList || (directProduct?.id === selectedProductId ? directProduct : null);

  useEffect(() => {
    applyProductSeoMetadata(activeView === 'product' ? selectedProduct : null);
  }, [activeView, selectedProduct]);

  const wishlistProductIds = useMemo(
    () => new Set(wishlistRecords.map((w) => w.productId)),
    [wishlistRecords],
  );

  const hydratedCartItems: HydratedCartItem[] = useMemo(() => {
    const map = new Map(products.map((p) => [p.id, p]));
    return cartRecords
      .map((rec) => {
        const product = map.get(rec.productId);
        if (!product) return null;
        return { product, quantity: Math.min(rec.quantity, Math.max(1, product.stock)) };
      })
      .filter((x): x is HydratedCartItem => x !== null && x.product.stock > 0);
  }, [cartRecords, products]);

  const totalBagCount = hydratedCartItems.reduce((sum, item) => sum + item.quantity, 0);

  const handleNavigate = (view: PortalView) => {
    setActiveView(view);
    if (view !== 'product' && typeof window !== 'undefined' && window.location.pathname.startsWith('/product/')) {
      window.history.pushState({}, '', '/');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectProduct = (product: Product) => {
    setSelectedProductId(product.id);
    setDirectProduct(product);
    setActiveView('product');
    if (typeof window !== 'undefined') {
      const nextPath = buildProductPath(product);
      if (window.location.pathname !== nextPath) {
        window.history.pushState({ productId: product.id }, '', nextPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAddToCart = async (product: Product, qty = 1) => {
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    const existing = cartRecords.find((c) => c.productId === product.id);
    const nextQty = Math.min(product.stock, (existing?.quantity || 0) + qty);
    await setCartItemQuantity(firebaseUser.uid, product.id, nextQty, Boolean(existing));
    showToast(`Added "${product.title}" to your SSC bag`);
  };

  const handleBuyNow = async (product: Product, qty = 1) => {
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    const existing = cartRecords.find((c) => c.productId === product.id);
    const nextQty = Math.min(product.stock, Math.max(qty, existing?.quantity || qty));
    await setCartItemQuantity(firebaseUser.uid, product.id, nextQty, Boolean(existing));
    handleNavigate('checkout');
  };

  const handleUpdateCartQty = async (productId: string, nextQty: number) => {
    if (!firebaseUser) return;
    await setCartItemQuantity(firebaseUser.uid, productId, nextQty, true);
  };

  const handleToggleWishlist = async (product: Product) => {
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    const saved = wishlistProductIds.has(product.id);
    await toggleWishlistItem(firebaseUser.uid, product.id, saved);
    showToast(saved ? 'Removed from saved items' : `Saved "${product.title}"`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FB] text-slate-900">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        onOpenCart={() => setCartOpen(true)}
        cartCount={totalBagCount}
        liveProductsCount={products.length}
        verifiedSellersCount={approvedSellers.length}
      />

      {authError && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5 text-xs text-rose-800 flex items-center justify-between">
          <span>{authError}</span>
          <button type="button" onClick={clearAuthError} className="font-semibold underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1">
        {activeView === 'storefront' && (
          <StorefrontView
            products={products}
            approvedSellers={approvedSellers}
            loadingProducts={loadingProducts}
            hasMoreProducts={hasMoreProducts}
            loadingMoreProducts={loadingMoreProducts}
            onLoadMoreProducts={() => void handleLoadMoreProducts()}
            onRefreshCatalog={() => void loadInitialCatalog(true)}
            wishlistProductIds={wishlistProductIds}
            onSelectProduct={handleSelectProduct}
            onAddToCart={(p) => void handleAddToCart(p, 1)}
            onToggleWishlist={(p) => void handleToggleWishlist(p)}
            onShareProduct={(p) => setShareTargetProduct(p)}
            onNavigate={handleNavigate}
          />
        )}

        {activeView === 'product' && selectedProduct && (
          <ProductDetailView
            product={selectedProduct}
            isWishlisted={wishlistProductIds.has(selectedProduct.id)}
            onBack={() => handleNavigate('storefront')}
            onAddToCart={handleAddToCart}
            onBuyNow={handleBuyNow}
            onToggleWishlist={(p) => void handleToggleWishlist(p)}
            onShareProduct={(p) => setShareTargetProduct(p)}
          />
        )}

        {activeView === 'product' && !selectedProduct && (loadingProducts || loadingDirectProduct) && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
            <div className="grid lg:grid-cols-12 gap-8 animate-pulse">
              <div className="lg:col-span-7 aspect-[4/3] bg-slate-200 rounded-xl" />
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 space-y-4">
                <div className="h-4 w-32 bg-slate-200 rounded" />
                <div className="h-8 w-3/4 bg-slate-200 rounded" />
                <div className="h-10 w-40 bg-slate-200 rounded" />
                <div className="h-12 w-full bg-slate-200 rounded" />
              </div>
            </div>
          </div>
        )}

        {activeView === 'product' && !selectedProduct && !loadingProducts && !loadingDirectProduct && (
          <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
            <h1 className="text-xl font-bold font-display text-slate-900">
              Product is no longer available
            </h1>
            <button
              type="button"
              onClick={() => handleNavigate('storefront')}
              className="px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              Return to Storefront
            </button>
          </div>
        )}

        {activeView === 'checkout' && (
          <CheckoutView
            items={hydratedCartItems}
            returnOrderId={returnOrderId}
            onClearReturnOrderId={() => setReturnOrderId(null)}
            onBack={() => handleNavigate('storefront')}
            onNavigate={handleNavigate}
          />
        )}

        {(activeView === 'orders' || activeView === 'wishlist') && (
          <BuyerOrdersWishlistView
            mode={activeView}
            products={products}
            onSelectProduct={handleSelectProduct}
            onAddToCart={(p) => void handleAddToCart(p, 1)}
            onToggleWishlist={(p) => void handleToggleWishlist(p)}
            onNavigate={handleNavigate}
          />
        )}

        {activeView === 'account' && <AccountView onNavigate={handleNavigate} />}
        {activeView === 'seller' && <SellerHubView />}
        {activeView === 'admin' && <AdminConsoleView />}
      </main>

      <CartDrawer
        isOpen={cartOpen}
        items={hydratedCartItems}
        onClose={() => setCartOpen(false)}
        onUpdateQty={(id, q) => void handleUpdateCartQty(id, q)}
        onRemove={(id) => void handleUpdateCartQty(id, 0)}
        onProceedToCheckout={() => {
          setCartOpen(false);
          handleNavigate('checkout');
        }}
        isSignedIn={Boolean(firebaseUser)}
        onRequestSignIn={() => {
          setCartOpen(false);
          void signInWithGoogle();
        }}
      />

      <ShareProductModal
        product={shareTargetProduct}
        onClose={() => setShareTargetProduct(null)}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg"
        >
          {toast}
        </div>
      )}

      {activeView !== 'storefront' && <InstagramPromoBanner />}

      <footer className="bg-white border-t border-slate-200 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => handleNavigate('storefront')}
            aria-label="SSC BRAND STORE Home"
            className="shrink-0 flex items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded-md"
          >
            <img
              src="/assets/aistudio/SSC_Brand_Store_Banner_c7472d9d.png"
              alt="SSC BRAND STORE — Shop Smart. Shop SSC."
              width={720}
              height={405}
              loading="lazy"
              decoding="async"
              className="h-16 sm:h-20 w-auto object-contain select-none"
            />
          </button>
          <div className="flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={() => handleNavigate('storefront')}
              className="hover:text-slate-900 cursor-pointer"
            >
              Shop Catalog
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('orders')}
              className="hover:text-slate-900 cursor-pointer"
            >
              Track Orders
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('account')}
              className="hover:text-slate-900 cursor-pointer"
            >
              Account
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <MarketplaceShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
