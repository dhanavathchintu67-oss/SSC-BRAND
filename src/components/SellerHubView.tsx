import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ImagePlus,
  PackageCheck,
  PackagePlus,
  Printer,
  RefreshCw,
  ShieldAlert,
  Star,
  Store,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  compressProductPhotoFile,
  formatCurrency,
  formatDate,
  isSupportedProductImageInput,
  MAX_PRODUCT_GALLERY_IMAGES,
  parseProductImages,
  serializeProductImages,
  STUDIO_IMAGE_PRESETS,
} from '../lib/assets';
import {
  buildShippingLabelData,
  downloadShippingLabelPdf,
  formatShippingStatusLabel,
  isShippingLabelReady,
  type ShippingLabelData,
} from '../lib/shippingLabel';
import {
  createProduct,
  deleteProduct,
  fetchSellerOrderShipment,
  fetchSellerOrdersPage,
  fetchSellerPrivateInfo,
  fetchSellerProductsPage,
  registerOrUpdateSeller,
  shouldHydrateOrderShipments,
  updateOrderShippingStatus,
  updateProduct,
} from '../services/marketplaceService';
import {
  FIELD_LIMITS,
  PRODUCT_CATEGORIES,
  type Order,
  type OrderShipment,
  type Product,
  type ProductCategory,
  type ProductStatus,
  type SellerPrivateInfo,
  type ShippingStatus,
} from '../types/marketplace';
import { ProductImage } from './ProductImage';
import { ShippingLabelModal } from './ShippingLabelModal';

type SellerTab = 'inventory' | 'orders' | 'settings';

export function SellerHubView() {
  const { firebaseUser, sellerStore, isAdmin, refreshSellerStore, signInWithGoogle } = useAuth();

  const [tab, setTab] = useState<SellerTab>('inventory');
  const [sellerInfo, setSellerInfo] = useState<SellerPrivateInfo | null>(null);
  const [sellerProducts, setSellerProducts] = useState<Product[]>([]);
  const [productsCursor, setProductsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);

  const [sellerOrders, setSellerOrders] = useState<Order[]>([]);
  const [sellerShipments, setSellerShipments] = useState<Record<string, OrderShipment | null>>({});
  const [shippingDrafts, setShippingDrafts] = useState<
    Record<string, { courierName: string; trackingId: string }>
  >({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderActionError, setOrderActionError] = useState<{
    orderId: string;
    message: string;
  } | null>(null);
  const [labelPreview, setLabelPreview] = useState<ShippingLabelData | null>(null);
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);

  // Seller Application / Settings Form
  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [categoryFocus, setCategoryFocus] = useState<string>(PRODUCT_CATEGORIES[0]);
  const [businessEmail, setBusinessEmail] = useState('');
  const [businessPhone, setBusinessPhone] = useState('');
  const [taxId, setTaxId] = useState('');
  const [savingStore, setSavingStore] = useState(false);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);

  // Product Editor Modal/Panel
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Electronics');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [mrp, setMrp] = useState('');
  const [stock, setStock] = useState('');
  const [productImages, setProductImages] = useState<string[]>([STUDIO_IMAGE_PRESETS[0].url]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [highlightsText, setHighlightsText] = useState('');
  const [status, setStatus] = useState<ProductStatus>('active');
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);

  useEffect(() => {
    setSellerInfo(null);
    setSellerProducts([]);
    setProductsCursor(null);
    setHasMoreProducts(false);
    setSellerOrders([]);
    setSellerShipments({});
    setShippingDrafts({});
    setOrderActionError(null);
    setOrdersCursor(null);
    setHasMoreOrders(false);
    setStoreName('');
    setTagline('');
    setBusinessEmail(firebaseUser?.email || '');
    setBusinessPhone('');
    setTaxId('');
    setPortalError(null);
    setStoreNotice(null);
    if (firebaseUser) {
      void refreshSellerStore(false);
    }
  }, [firebaseUser?.uid, refreshSellerStore]);

  const sortNewest = <T extends { createdAt?: unknown }>(items: T[]): T[] => {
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
    return [...items].sort((a, b) => getMs(b.createdAt) - getMs(a.createdAt));
  };

  const loadProducts = useCallback(
    async (forceRefresh = false) => {
      if (!firebaseUser || sellerStore?.status !== 'approved') return;
      setLoadingProducts(true);
      setPortalError(null);
      try {
        const res = await fetchSellerProductsPage(firebaseUser.uid, {
          pageSize: 20,
          forceRefresh,
        });
        setSellerProducts(res.items);
        setProductsCursor(res.lastDoc);
        setHasMoreProducts(res.hasMore);
      } catch (err) {
        setPortalError(err instanceof Error ? err.message : 'Unable to load store inventory.');
      } finally {
        setLoadingProducts(false);
      }
    },
    [firebaseUser, sellerStore?.status],
  );

  const loadMoreProducts = async () => {
    if (!firebaseUser || !productsCursor || loadingMoreProducts) return;
    setLoadingMoreProducts(true);
    setPortalError(null);
    try {
      const res = await fetchSellerProductsPage(firebaseUser.uid, {
        pageSize: 20,
        cursor: productsCursor,
      });
      setSellerProducts((prev) => {
        const map = new Map(prev.map((p) => [p.id, p]));
        for (const item of res.items) map.set(item.id, item);
        return sortNewest(Array.from(map.values()));
      });
      setProductsCursor(res.lastDoc);
      setHasMoreProducts(res.hasMore);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Unable to load more inventory.');
    } finally {
      setLoadingMoreProducts(false);
    }
  };

  const hydrateSellerShipments = useCallback(
    async (ordersList: Order[], forceRefresh = false) => {
      if (!firebaseUser) return;
      const actionable = ordersList.filter(shouldHydrateOrderShipments);
      if (actionable.length === 0) return;
      const entries = await Promise.all(
        actionable.map(async (order) => {
          try {
            const shipment = await fetchSellerOrderShipment(
              order.id,
              firebaseUser.uid,
              forceRefresh,
            );
            return [order.id, shipment] as const;
          } catch {
            return [order.id, null] as const;
          }
        }),
      );
      setSellerShipments((prev) => {
        const next = { ...prev };
        for (const [oid, shp] of entries) {
          next[oid] = shp;
        }
        return next;
      });
      setShippingDrafts((prev) => {
        const next = { ...prev };
        for (const [oid, shp] of entries) {
          if (shp) {
            next[oid] = {
              courierName: shp.courierName || prev[oid]?.courierName || '',
              trackingId: shp.trackingId || prev[oid]?.trackingId || '',
            };
          }
        }
        return next;
      });
    },
    [firebaseUser],
  );

  const loadOrders = useCallback(
    async (forceRefresh = false) => {
      if (!firebaseUser || sellerStore?.status !== 'approved') return;
      setLoadingOrders(true);
      setPortalError(null);
      try {
        const res = await fetchSellerOrdersPage(firebaseUser.uid, {
          pageSize: 25,
          forceRefresh,
        });
        setSellerOrders(res.items);
        setOrdersCursor(res.lastDoc);
        setHasMoreOrders(res.hasMore);
        void hydrateSellerShipments(res.items, forceRefresh);
      } catch (err) {
        setPortalError(err instanceof Error ? err.message : 'Unable to load seller orders.');
      } finally {
        setLoadingOrders(false);
      }
    },
    [firebaseUser, sellerStore?.status, hydrateSellerShipments],
  );

  const loadMoreOrders = async () => {
    if (!firebaseUser || !ordersCursor || loadingMoreOrders) return;
    setLoadingMoreOrders(true);
    setPortalError(null);
    try {
      const res = await fetchSellerOrdersPage(firebaseUser.uid, {
        pageSize: 25,
        cursor: ordersCursor,
      });
      setSellerOrders((prev) => {
        const map = new Map(prev.map((o) => [o.id, o]));
        for (const item of res.items) map.set(item.id, item);
        return sortNewest(Array.from(map.values()));
      });
      setOrdersCursor(res.lastDoc);
      setHasMoreOrders(res.hasMore);
      void hydrateSellerShipments(res.items, false);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Unable to load more seller orders.');
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  useEffect(() => {
    if (!firebaseUser) {
      setSellerInfo(null);
      setSellerProducts([]);
      setSellerOrders([]);
      return;
    }
    let cancelled = false;
    if (sellerStore) {
      void fetchSellerPrivateInfo(firebaseUser.uid, false).then((info) => {
        if (!cancelled) setSellerInfo(info);
      });
    } else {
      setSellerInfo(null);
    }
    if (sellerStore?.status === 'approved') {
      void loadProducts(false);
      void loadOrders(false);
    } else {
      setSellerProducts([]);
      setSellerOrders([]);
    }
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, sellerStore, loadProducts, loadOrders]);

  useEffect(() => {
    if (sellerStore) {
      setStoreName(sellerStore.storeName);
      setTagline(sellerStore.tagline);
      setCategoryFocus(sellerStore.categoryFocus);
    }
    if (sellerInfo) {
      setBusinessEmail(sellerInfo.businessEmail);
      setBusinessPhone(sellerInfo.businessPhone);
      setTaxId(sellerInfo.taxId || '');
    } else if (firebaseUser?.email && !businessEmail) {
      setBusinessEmail(firebaseUser.email);
    }
  }, [sellerStore, sellerInfo, firebaseUser]);

  const confirmedSellerOrders = useMemo(
    () =>
      sellerOrders.filter(
        (o) => o.status !== 'awaiting_payment' && o.status !== 'payment_failed',
      ),
    [sellerOrders],
  );

  const metrics = useMemo(() => {
    if (!firebaseUser) return { activeListings: 0, totalStock: 0, ordersCount: 0, revenue: 0 };
    const activeListings = sellerProducts.filter((p) => p.status === 'active').length;
    const totalStock = sellerProducts.reduce((sum, p) => sum + p.stock, 0);
    const nonCancelledOrders = confirmedSellerOrders.filter((o) => o.status !== 'cancelled');
    const revenue = nonCancelledOrders.reduce((sum, order) => {
      const sellerSubtotal = order.items
        .filter((item) => item.sellerId === firebaseUser.uid)
        .reduce((s, item) => s + item.price * item.quantity, 0);
      return sum + sellerSubtotal;
    }, 0);
    return {
      activeListings,
      totalStock,
      ordersCount: confirmedSellerOrders.length,
      revenue,
    };
  }, [firebaseUser, sellerProducts, confirmedSellerOrders]);

  if (!firebaseUser) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center space-y-5">
        <Store className="w-12 h-12 text-blue-700 mx-auto" />
        <h1 className="text-3xl font-bold font-display text-slate-950">
          Sell on SSC BRAND
        </h1>
        <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
          Register your independent storefront, publish real inventory, and track customer
          fulfillment directly in Firebase. Sign in to submit your Seller application.
        </p>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-6 py-3 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
        >
          Sign In with Google to Start
        </button>
      </div>
    );
  }

  const handleStoreSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setStoreNotice(null);
    if (
      storeName.trim().length < 2 ||
      tagline.trim().length < 2 ||
      businessEmail.trim().length < 3 ||
      businessPhone.trim().length < 5
    ) {
      setStoreNotice('Please fill in all required storefront and contact fields.');
      return;
    }

    setSavingStore(true);
    try {
      await registerOrUpdateSeller(firebaseUser.uid, isAdmin, sellerStore, {
        storeName,
        tagline,
        categoryFocus,
        businessEmail,
        businessPhone,
        taxId,
      });
      setStoreNotice(
        !sellerStore
          ? isAdmin
            ? 'Storefront registered and approved.'
            : 'Seller application submitted for Admin approval.'
          : 'Storefront settings updated.',
      );
    } finally {
      setSavingStore(false);
    }
  };

  // Seller Application or Pending/Suspended Gate
  if (!sellerStore || sellerStore.status !== 'approved') {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        {sellerStore?.status === 'pending' && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 flex items-start gap-4">
            <Clock className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                Seller Application Pending Admin Review
              </h2>
              <p className="text-sm text-slate-700">
                Your storefront <strong>{sellerStore.storeName}</strong> is awaiting verification by
                an SSC BRAND administrator. Once approved, you can publish products and fulfill
                orders here.
              </p>
            </div>
          </div>
        )}

        {sellerStore?.status === 'suspended' && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-start gap-4">
            <ShieldAlert className="w-6 h-6 text-rose-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-rose-950">Storefront Suspended</h2>
              <p className="text-sm text-rose-800">
                Your seller storefront is currently suspended. Please contact the SSC BRAND
                administrator for reinstatement.
              </p>
            </div>
          </div>
        )}

        <form
          onSubmit={handleStoreSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
        >
          <div>
            <h1 className="text-2xl font-bold font-display text-slate-950">
              {sellerStore ? 'Update Storefront Application' : 'Register Seller Storefront'}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {isAdmin
                ? 'Admin accounts are approved immediately upon storefront registration.'
                : 'Applications are reviewed by SSC BRAND Admins before listings go live.'}
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Store Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="e.g. Studio Meridian"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Primary Category
              </label>
              <select
                value={categoryFocus}
                onChange={(e) => setCategoryFocus(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              >
                {PRODUCT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Store Tagline
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={160}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Short description of what your store offers"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Email (Private)
              </label>
              <input
                type="email"
                required
                maxLength={160}
                value={businessEmail}
                onChange={(e) => setBusinessEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Phone (Private)
              </label>
              <input
                type="tel"
                required
                minLength={5}
                maxLength={24}
                value={businessPhone}
                onChange={(e) => setBusinessPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tax / GST ID (Optional)
              </label>
              <input
                type="text"
                maxLength={40}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
              />
            </div>
          </div>

          {storeNotice && (
            <p className="text-xs font-semibold text-blue-700">{storeNotice}</p>
          )}

          <button
            type="submit"
            disabled={savingStore}
            className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {savingStore
              ? 'Saving...'
              : sellerStore
                ? 'Update Application'
                : 'Submit Seller Application'}
          </button>
        </form>
      </div>
    );
  }

  const openCreateModal = () => {
    setEditingProduct(null);
    setTitle('');
    setBrand('');
    setCategory('Electronics');
    setDescription('');
    setPrice('');
    setMrp('');
    setStock('10');
    setProductImages([STUDIO_IMAGE_PRESETS[0].url]);
    setImageUrlInput('');
    setHighlightsText('');
    setStatus('active');
    setProductError(null);
    setEditorOpen(true);
  };

  const openEditModal = (product: Product) => {
    const existingImages = parseProductImages(product.imageUrl);
    setEditingProduct(product);
    setTitle(product.title);
    setBrand(product.brand);
    setCategory(product.category);
    setDescription(product.description);
    setPrice(String(product.price));
    setMrp(String(product.mrp));
    setStock(String(product.stock));
    setProductImages(existingImages);
    setImageUrlInput('');
    setHighlightsText(product.highlights.join('\n'));
    setStatus(product.status);
    setProductError(null);
    setEditorOpen(true);
  };

  const handleAddImageUrl = () => {
    setProductError(null);
    const trimmed = imageUrlInput.trim();
    if (!trimmed) return;
    if (/^blob:/i.test(trimmed)) {
      setProductError(
        'Temporary blob URLs cannot be displayed after refresh or on other devices. Upload a photo file or paste a public https:// URL.',
      );
      return;
    }
    if (!isSupportedProductImageInput(trimmed)) {
      setProductError('Enter a valid https://, http://, or /src/assets/... image URL.');
      return;
    }
    if (productImages.includes(trimmed)) {
      setImageUrlInput('');
      return;
    }
    if (productImages.length >= MAX_PRODUCT_GALLERY_IMAGES) {
      setProductError(`You can attach up to ${MAX_PRODUCT_GALLERY_IMAGES} images per product.`);
      return;
    }
    const next = [...productImages, trimmed];
    if (serializeProductImages(next).length > FIELD_LIMITS.imageUrlMax) {
      setProductError('Total image payload exceeds storage limit. Remove an image before adding another.');
      return;
    }
    setProductImages(next);
    setImageUrlInput('');
  };

  const handleProductSave = async (e: FormEvent) => {
    e.preventDefault();
    setProductError(null);
    const numPrice = Number(price);
    const numMrp = mrp ? Number(mrp) : numPrice;
    const numStock = Number(stock);

    if (title.trim().length < 3 || brand.trim().length < 2 || description.trim().length < 10) {
      setProductError('Title (min 3), brand (min 2), and description (min 10 chars) are required.');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setProductError('Price must be greater than 0.');
      return;
    }
    if (!Number.isFinite(numMrp) || numMrp < numPrice) {
      setProductError('MRP must be greater than or equal to the selling price.');
      return;
    }
    if (!Number.isFinite(numStock) || numStock < 0) {
      setProductError('Stock must be 0 or higher.');
      return;
    }

    const pendingUrl = imageUrlInput.trim();
    let finalImages = [...productImages];
    if (pendingUrl) {
      if (/^blob:/i.test(pendingUrl)) {
        setProductError(
          'Temporary blob URLs cannot be saved across devices. Upload a photo file or paste an https:// URL.',
        );
        return;
      }
      if (!isSupportedProductImageInput(pendingUrl)) {
        setProductError('The image URL entered is invalid. Use https://, http://, or upload a photo.');
        return;
      }
      if (!finalImages.includes(pendingUrl) && finalImages.length < MAX_PRODUCT_GALLERY_IMAGES) {
        finalImages.push(pendingUrl);
      }
    }

    if (finalImages.length === 0) {
      setProductError('Add at least one product image before saving.');
      return;
    }

    const serializedImageUrl = serializeProductImages(finalImages);
    if (serializedImageUrl.length > FIELD_LIMITS.imageUrlMax) {
      setProductError(
        'Combined product images exceed the 200 KB document limit. Remove an uploaded photo or use https:// image URLs.',
      );
      return;
    }

    const highlights = highlightsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    setSavingProduct(true);
    try {
      if (editingProduct) {
        await updateProduct(editingProduct.id, {
          sellerStoreName: sellerStore.storeName,
          title,
          brand,
          category,
          description,
          price: numPrice,
          mrp: numMrp,
          stock: numStock,
          imageUrl: serializedImageUrl,
          highlights,
          status,
        });
        setSellerProducts((prev) =>
          prev.map((p) =>
            p.id === editingProduct.id
              ? {
                  ...p,
                  sellerStoreName: sellerStore.storeName,
                  title,
                  brand,
                  category,
                  description,
                  price: numPrice,
                  mrp: numMrp,
                  stock: numStock,
                  imageUrl: serializedImageUrl,
                  highlights,
                  status,
                }
              : p,
          ),
        );
      } else {
        const created = await createProduct({
          sellerId: firebaseUser.uid,
          sellerStoreName: sellerStore.storeName,
          title,
          brand,
          category,
          description,
          price: numPrice,
          mrp: numMrp,
          stock: numStock,
          imageUrl: serializedImageUrl,
          highlights,
          status,
        });
        setSellerProducts((prev) => [created, ...prev]);
      }
      setEditorOpen(false);
    } catch (err) {
      setProductError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    await deleteProduct(productId);
    setSellerProducts((prev) => prev.filter((p) => p.id !== productId));
  };

  const handleSellerShippingAction = async (
    order: Order,
    nextStatus: ShippingStatus,
    overrideDraft?: { courierName: string; trackingId: string },
  ) => {
    const draft = overrideDraft || shippingDrafts[order.id] || { courierName: '', trackingId: '' };
    const existingShipment = sellerShipments[order.id];
    const courierName = (draft.courierName || existingShipment?.courierName || '').trim();
    const trackingId = (draft.trackingId || existingShipment?.trackingId || '').trim();

    if (
      (nextStatus === 'shipped' || nextStatus === 'in_transit' || nextStatus === 'delivered') &&
      (courierName.length < 2 || trackingId.length < 3)
    ) {
      setOrderActionError({
        orderId: order.id,
        message: 'Enter a valid Courier Name (min 2 chars) and Tracking ID (min 3 chars).',
      });
      return;
    }

    setBusyOrderId(order.id);
    setOrderActionError(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      const result = await updateOrderShippingStatus({
        idToken,
        orderId: order.id,
        sellerId: firebaseUser.uid,
        shippingStatus: nextStatus,
        courierName: courierName || undefined,
        trackingId: trackingId || undefined,
      });
      setSellerShipments((prev) => ({ ...prev, [order.id]: result.shipment }));
      setShippingDrafts((prev) => ({
        ...prev,
        [order.id]: {
          courierName: result.shipment.courierName || courierName,
          trackingId: result.shipment.trackingId || trackingId,
        },
      }));
      setSellerOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, status: result.orderStatus } : o)),
      );
    } catch (err) {
      setOrderActionError({
        orderId: order.id,
        message: err instanceof Error ? err.message : 'Unable to update shipment.',
      });
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Verified Seller Storefront
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold font-display text-slate-950 mt-1">
            {sellerStore.storeName}
          </h1>
          <p className="text-sm text-slate-500">{sellerStore.tagline}</p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PackagePlus className="w-4 h-4" />
          <span>Add Product</span>
        </button>
      </div>

      {/* Real Computed Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Active Listings', value: String(metrics.activeListings) },
          { label: 'Total Stock Units', value: String(metrics.totalStock) },
          { label: 'Orders Received', value: String(metrics.ordersCount) },
          { label: 'Gross Seller Revenue', value: formatCurrency(metrics.revenue) },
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
        <div className="flex items-center gap-2">
          {[
            { id: 'inventory' as const, label: `Inventory (${sellerProducts.length})` },
            { id: 'orders' as const, label: `Orders (${confirmedSellerOrders.length})` },
            { id: 'settings' as const, label: 'Store Settings' },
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

        {(tab === 'inventory' || tab === 'orders') && (
          <button
            type="button"
            disabled={tab === 'inventory' ? loadingProducts : loadingOrders}
            onClick={() =>
              void (tab === 'inventory' ? loadProducts(true) : loadOrders(true))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 mb-1 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${(tab === 'inventory' ? loadingProducts : loadingOrders) ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {portalError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800">
          {portalError}
        </div>
      )}

      {/* Inventory Tab */}
      {tab === 'inventory' && (
        <div className="space-y-4">
          {loadingProducts && sellerProducts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
              Loading your inventory...
            </div>
          ) : sellerProducts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
              <p className="text-base font-semibold text-slate-900">
                Your store has no products yet
              </p>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Publish your first product listing to appear live in the SSC BRAND marketplace.
              </p>
              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                Create First Listing
              </button>
            </div>
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3.5 px-4 font-semibold">Product</th>
                      <th className="py-3.5 px-4 font-semibold">Category</th>
                      <th className="py-3.5 px-4 font-semibold">Price</th>
                      <th className="py-3.5 px-4 font-semibold">Stock</th>
                      <th className="py-3.5 px-4 font-semibold">Status</th>
                      <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sellerProducts.map((product) => (
                      <tr key={product.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                              <ProductImage src={product.imageUrl} alt={product.title} compact />
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate max-w-[240px]">
                                {product.title}
                              </p>
                              <p className="text-xs text-slate-500">{product.brand}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">{product.category}</td>
                        <td className="py-3.5 px-4 font-semibold text-slate-950 tabular-nums">
                          {formatCurrency(product.price)}
                        </td>
                        <td className="py-3.5 px-4 tabular-nums text-slate-700">{product.stock}</td>
                        <td className="py-3.5 px-4 capitalize font-medium text-slate-800">
                          {product.status}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(product)}
                              aria-label={`Edit ${product.title}`}
                              className="p-2 text-slate-500 hover:text-blue-700 cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProduct(product.id)}
                              aria-label={`Delete ${product.title}`}
                              className="p-2 text-slate-500 hover:text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {hasMoreProducts && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMoreProducts}
                    onClick={() => void loadMoreProducts()}
                    className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMoreProducts ? 'Loading...' : 'Load More Inventory'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Orders Tab */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {loadingOrders && sellerOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
              Loading customer orders...
            </div>
          ) : confirmedSellerOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <p className="text-base font-semibold text-slate-900">No customer orders yet</p>
              <p className="text-sm text-slate-500 mt-1">
                Verified paid and Cash on Delivery orders for your store will appear here.
              </p>
            </div>
          ) : (
            <>
              {confirmedSellerOrders.map((order) => {
                const myItems = order.items.filter((i) => i.sellerId === firebaseUser.uid);
                const mySubtotal = myItems.reduce((s, i) => s + i.price * i.quantity, 0);
                const myShipment = sellerShipments[order.id];
                const effectiveStatus =
                  myShipment?.shippingStatus ||
                  (order.sellerIds.length > 1 ? 'placed' : order.status);
                const draft = shippingDrafts[order.id] || {
                  courierName: myShipment?.courierName || '',
                  trackingId: myShipment?.trackingId || '',
                };
                const isBusy = busyOrderId === order.id;
                const isPaymentCleared =
                  order.paymentMethod === 'COD' || order.paymentStatus === 'paid';
                const labelCheck = isShippingLabelReady(
                  order,
                  myShipment,
                  draft.courierName,
                  draft.trackingId,
                );
                const canConfirm =
                  order.status !== 'cancelled' &&
                  isPaymentCleared &&
                  !myShipment &&
                  (order.status === 'placed' ||
                    (order.sellerIds.length > 1 && order.status !== 'delivered'));
                const canPack =
                  order.status !== 'cancelled' &&
                  isPaymentCleared &&
                  ((myShipment && myShipment.shippingStatus === 'confirmed') ||
                    (!myShipment && order.sellerIds.length === 1 && order.status === 'confirmed'));
                const canShip =
                  order.status !== 'cancelled' &&
                  isPaymentCleared &&
                  myShipment?.shippingStatus === 'packed';
                const canInTransit =
                  order.status !== 'cancelled' &&
                  isPaymentCleared &&
                  (myShipment?.shippingStatus === 'shipped' ||
                    (!myShipment && order.sellerIds.length === 1 && order.status === 'shipped'));
                const canDeliver =
                  order.status !== 'cancelled' &&
                  isPaymentCleared &&
                  myShipment?.shippingStatus === 'in_transit';
                const isConfirmedOrLater =
                  Boolean(myShipment) ||
                  (order.sellerIds.length === 1 &&
                    ['confirmed', 'packed', 'shipped', 'in_transit', 'delivered'].includes(
                      order.status,
                    ));

                return (
                  <div
                    key={order.id}
                    className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 text-xs">
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                        <span className="font-mono font-bold text-slate-900">
                          {order.orderNumber}
                        </span>
                        <span className="text-slate-500">{formatDate(order.createdAt)}</span>
                        <span className="text-slate-700">Buyer: {order.buyerName}</span>
                        <span className="text-slate-600">
                          {order.paymentMethod === 'COD'
                            ? `COD · ${order.paymentStatus}`
                            : `Paid Online (${order.paymentMethod})`}
                        </span>
                        <span className="font-bold text-slate-950 tabular-nums">
                          Your Items: {formatCurrency(mySubtotal)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-800 mr-1 inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-blue-700" />
                          <span>Status: {formatShippingStatusLabel(effectiveStatus)}</span>
                        </span>

                        {canConfirm && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSellerShippingAction(order, 'confirmed')}
                            className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            {isBusy ? 'Saving...' : 'Confirm Order'}
                          </button>
                        )}
                        {canPack && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSellerShippingAction(order, 'packed')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'Saving...' : 'Mark Packed'}</span>
                          </button>
                        )}
                        {canShip && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSellerShippingAction(order, 'shipped')}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            {isBusy ? 'Saving...' : 'Mark Shipped'}
                          </button>
                        )}
                        {canInTransit && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSellerShippingAction(order, 'in_transit')}
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            {isBusy ? 'Saving...' : 'Mark In Transit'}
                          </button>
                        )}
                        {canDeliver && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSellerShippingAction(order, 'delivered')}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            {isBusy ? 'Saving...' : 'Mark Delivered'}
                          </button>
                        )}
                      </div>
                    </div>

                    {orderActionError?.orderId === order.id && (
                      <div className="bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2 text-xs text-rose-800">
                        {orderActionError.message}
                      </div>
                    )}

                    {/* Authorized Seller Items Only */}
                    <div className="space-y-2">
                      {myItems.map((item, idx) => (
                        <div key={`${item.productId}_${idx}`} className="flex justify-between text-sm">
                          <span className="text-slate-800">
                            {item.title} × {item.quantity}
                          </span>
                          <span className="font-semibold tabular-nums">
                            {formatCurrency(item.price * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Courier, Tracking & Shipping Labels (Unlocked after Confirmation) */}
                    {order.status !== 'cancelled' && isConfirmedOrLater && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Courier Name
                            </label>
                            <input
                              type="text"
                              maxLength={80}
                              disabled={effectiveStatus === 'delivered' || isBusy}
                              value={draft.courierName}
                              onChange={(e) =>
                                setShippingDrafts((prev) => ({
                                  ...prev,
                                  [order.id]: {
                                    courierName: e.target.value,
                                    trackingId: prev[order.id]?.trackingId ?? (myShipment?.trackingId || ''),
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
                              disabled={effectiveStatus === 'delivered' || isBusy}
                              value={draft.trackingId}
                              onChange={(e) =>
                                setShippingDrafts((prev) => ({
                                  ...prev,
                                  [order.id]: {
                                    courierName:
                                      prev[order.id]?.courierName ?? (myShipment?.courierName || ''),
                                    trackingId: e.target.value,
                                  },
                                }))
                              }
                              placeholder="e.g. DLVR98431200"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:bg-slate-100"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
                            {myShipment &&
                              myShipment.shippingStatus !== 'delivered' &&
                              (draft.courierName.trim() !== (myShipment.courierName || '') ||
                                draft.trackingId.trim() !== (myShipment.trackingId || '')) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSellerShippingAction(
                                      order,
                                      myShipment.shippingStatus,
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
                                  sellerId: firebaseUser.uid,
                                  shipment: myShipment,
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
                                    sellerId: firebaseUser.uid,
                                    shipment: myShipment,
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

                        {/* Milestone Audit Timestamps */}
                        {myShipment && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1 border-t border-slate-200/80">
                            {myShipment.confirmedAt && (
                              <span>Confirmed: {formatDate(myShipment.confirmedAt)}</span>
                            )}
                            {myShipment.packedAt && (
                              <span>Packed: {formatDate(myShipment.packedAt)}</span>
                            )}
                            {myShipment.shippedAt && (
                              <span>Shipped: {formatDate(myShipment.shippedAt)}</span>
                            )}
                            {myShipment.inTransitAt && (
                              <span>In Transit: {formatDate(myShipment.inTransitAt)}</span>
                            )}
                            {myShipment.deliveredAt && (
                              <span>Delivered: {formatDate(myShipment.deliveredAt)}</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <p className="text-xs text-slate-500">
                      Ship to: {order.shippingAddress.fullName}, {order.shippingAddress.line1},{' '}
                      {order.shippingAddress.city}, {order.shippingAddress.state}{' '}
                      {order.shippingAddress.postalCode} ({order.shippingAddress.phone})
                    </p>
                  </div>
                );
              })}

              {hasMoreOrders && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMoreOrders}
                    onClick={() => void loadMoreOrders()}
                    className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMoreOrders ? 'Loading...' : 'Load More Orders'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Store Settings Tab */}
      {tab === 'settings' && (
        <form
          onSubmit={handleStoreSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-3xl space-y-5"
        >
          <h2 className="text-lg font-bold font-display text-slate-900">Storefront Settings</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Store Name</label>
              <input
                type="text"
                required
                maxLength={80}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Primary Category
              </label>
              <select
                value={categoryFocus}
                onChange={(e) => setCategoryFocus(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
              >
                {PRODUCT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tagline</label>
            <input
              type="text"
              required
              maxLength={160}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
            />
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Email
              </label>
              <input
                type="email"
                required
                maxLength={160}
                value={businessEmail}
                onChange={(e) => setBusinessEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Phone
              </label>
              <input
                type="tel"
                required
                maxLength={24}
                value={businessPhone}
                onChange={(e) => setBusinessPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tax / GST ID
              </label>
              <input
                type="text"
                maxLength={40}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
              />
            </div>
          </div>
          {storeNotice && <p className="text-xs font-semibold text-emerald-700">{storeNotice}</p>}
          <button
            type="submit"
            disabled={savingStore}
            className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
          >
            {savingStore ? 'Saving...' : 'Save Storefront Settings'}
          </button>
        </form>
      )}

      {/* Create / Edit Product Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <h2 className="text-xl font-bold font-display text-slate-950">
                {editingProduct ? 'Edit Product' : 'Publish New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close product editor"
                className="p-2 text-slate-400 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleProductSave} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Title
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Meridian ANC Studio Headphones"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brand</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="e.g. SSC Audio"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ProductCategory)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sale Price (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={10000000}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">MRP (₹)</label>
                  <input
                    type="number"
                    min={1}
                    max={10000000}
                    value={mrp}
                    onChange={(e) => setMrp(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Stock Quantity
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    max={100000}
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Listing Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProductStatus)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="active">Active (Visible in Storefront)</option>
                    <option value="draft">Draft (Hidden)</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Product Photos ({productImages.length}/{MAX_PRODUCT_GALLERY_IMAGES})
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Upload 1–{MAX_PRODUCT_GALLERY_IMAGES} photos, paste https:// URLs, or pick from the Studio Library.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingPhotos ? 'Processing...' : 'Upload Photo(s)'}</span>
                    <input
                      type="file"
                      multiple
                      disabled={uploadingPhotos}
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={async (e) => {
                        const fileList = Array.from(e.target.files || []);
                        e.target.value = '';
                        if (fileList.length === 0) return;
                        setProductError(null);

                        const remainingSlots = MAX_PRODUCT_GALLERY_IMAGES - productImages.length;
                        if (remainingSlots <= 0) {
                          setProductError(
                            `Maximum ${MAX_PRODUCT_GALLERY_IMAGES} images allowed per product. Remove one to upload another.`,
                          );
                          return;
                        }

                        const filesToProcess = fileList.slice(0, remainingSlots);
                        const existingLen = serializeProductImages(productImages).length;
                        const safetyBudget = Math.max(0, FIELD_LIMITS.imageUrlMax - existingLen - 2500);
                        const perImageBudget = Math.max(
                          28000,
                          Math.floor(safetyBudget / filesToProcess.length),
                        );

                        setUploadingPhotos(true);
                        try {
                          const uploaded: string[] = [];
                          for (const file of filesToProcess) {
                            const compressed = await compressProductPhotoFile(file, perImageBudget);
                            uploaded.push(compressed);
                          }
                          setProductImages((prev) => {
                            const next = [...prev];
                            for (const img of uploaded) {
                              if (!next.includes(img) && next.length < MAX_PRODUCT_GALLERY_IMAGES) {
                                next.push(img);
                              }
                            }
                            if (serializeProductImages(next).length > FIELD_LIMITS.imageUrlMax) {
                              setProductError(
                                'Combined photos exceed the 200 KB storage limit. Remove a photo or use https:// URLs.',
                              );
                              return prev;
                            }
                            return next;
                          });
                        } catch (err) {
                          setProductError(
                            err instanceof Error ? err.message : 'Unable to process photo.',
                          );
                        } finally {
                          setUploadingPhotos(false);
                        }
                      }}
                    />
                  </label>
                </div>

                {/* Selected Gallery Strip */}
                {productImages.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {productImages.map((imgSrc, idx) => (
                      <div
                        key={`${imgSrc.slice(0, 36)}_${idx}`}
                        className={`rounded-lg border overflow-hidden bg-slate-50 flex flex-col ${
                          idx === 0 ? 'border-blue-700 ring-2 ring-blue-700/20' : 'border-slate-200'
                        }`}
                      >
                        <div className="relative aspect-[4/3] bg-slate-100">
                          <ProductImage
                            src={imgSrc}
                            alt={`${title || 'Product'} photo ${idx + 1}`}
                            category={category}
                            compact
                          />
                          {idx === 0 && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-blue-700 text-white text-[10px] font-semibold">
                              Primary
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setProductImages((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove photo ${idx + 1}`}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-white/95 hover:bg-rose-50 border border-slate-200 text-slate-600 hover:text-rose-700 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="px-1.5 py-1 bg-white border-t border-slate-100 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              setProductImages((prev) => {
                                const next = [...prev];
                                const [moved] = next.splice(idx, 1);
                                next.unshift(moved);
                                return next;
                              })
                            }
                            title="Set as primary cover photo"
                            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700 disabled:text-slate-300 cursor-pointer disabled:cursor-default"
                          >
                            <Star className="w-3 h-3" />
                            <span>{idx === 0 ? 'Cover' : 'Cover'}</span>
                          </button>

                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() =>
                                setProductImages((prev) => {
                                  const next = [...prev];
                                  [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                  return next;
                                })
                              }
                              aria-label="Move photo left"
                              className="p-0.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === productImages.length - 1}
                              onClick={() =>
                                setProductImages((prev) => {
                                  const next = [...prev];
                                  [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                                  return next;
                                })
                              }
                              aria-label="Move photo right"
                              className="p-0.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="aspect-[16/5] rounded-lg border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center p-4 text-center">
                    <ImagePlus className="w-6 h-6 text-slate-400 mb-1" />
                    <p className="text-xs font-medium text-slate-600">
                      No product photos selected yet. Upload photo(s), paste a URL, or choose from the Studio Library.
                    </p>
                  </div>
                )}

                {/* Add External Image URL */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    maxLength={2000}
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddImageUrl();
                      }
                    }}
                    placeholder="Paste image URL (https://...) and click Add URL"
                    className="flex-1 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleAddImageUrl}
                    disabled={!imageUrlInput.trim() || productImages.length >= MAX_PRODUCT_GALLERY_IMAGES}
                    className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                  >
                    Add Image URL
                  </button>
                </div>

                <p className="text-[11px] text-slate-500">
                  Studio Photo Library — click any photo to add or toggle it in your product gallery:
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
                  {STUDIO_IMAGE_PRESETS.map((preset) => {
                    const selected = productImages.includes(preset.url);
                    return (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => {
                          setProductError(null);
                          setProductImages((prev) => {
                            if (prev.includes(preset.url)) {
                              return prev.filter((u) => u !== preset.url);
                            }
                            if (prev.length >= MAX_PRODUCT_GALLERY_IMAGES) {
                              setProductError(
                                `Maximum ${MAX_PRODUCT_GALLERY_IMAGES} images allowed per product.`,
                              );
                              return prev;
                            }
                            return [...prev, preset.url];
                          });
                        }}
                        className={`group text-left rounded-lg overflow-hidden border transition-all cursor-pointer ${
                          selected
                            ? 'border-blue-700 ring-2 ring-blue-700/25'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
                          <img
                            src={preset.url}
                            alt={preset.label}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        </div>
                        <p className="px-2 py-1 text-[11px] font-medium text-slate-700 truncate bg-white">
                          {preset.label}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Key Highlights (one per line, up to 8)
                </label>
                <textarea
                  rows={3}
                  value={highlightsText}
                  onChange={(e) => setHighlightsText(e.target.value)}
                  placeholder="40-hour battery life&#10;USB-C fast charging&#10;1-year manufacturer warranty"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm"
                />
              </div>

              {productError && (
                <p className="text-xs text-rose-700 font-medium">{productError}</p>
              )}

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2.5 border border-slate-200 text-slate-700 text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {savingProduct
                    ? 'Saving...'
                    : editingProduct
                      ? 'Save Changes'
                      : 'Publish Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ShippingLabelModal label={labelPreview} onClose={() => setLabelPreview(null)} />
    </div>
  );
}
