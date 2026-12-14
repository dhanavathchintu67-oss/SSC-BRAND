import { useMemo, useState } from 'react';
import { ArrowRight, RefreshCw, Search, ShieldCheck, Store, Truck, X } from 'lucide-react';
import { BRAND_IMAGES, CATEGORY_DETAILS } from '../lib/assets';
import { PRODUCT_CATEGORIES, type PortalView, type Product, type ProductCategory, type SellerStore } from '../types/marketplace';
import { InstagramPromoBanner } from './InstagramPromoBanner';
import { ProductCard } from './ProductCard';

interface StorefrontViewProps {
  products: Product[];
  approvedSellers: SellerStore[];
  loadingProducts: boolean;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onRefreshCatalog?: () => void;
  wishlistProductIds: Set<string>;
  onSelectProduct: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (product: Product) => void;
  onShareProduct: (product: Product) => void;
  onNavigate: (view: PortalView) => void;
}

type SortKey = 'newest' | 'price-asc' | 'price-desc' | 'rating';

export function StorefrontView({
  products,
  loadingProducts,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  onRefreshCatalog,
  wishlistProductIds,
  onSelectProduct,
  onAddToCart,
  onToggleWishlist,
  onShareProduct,
  onNavigate,
}: StorefrontViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | ProductCategory>('All');
  const [sortBy, setSortBy] = useState<SortKey>('newest');

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      const catMatch = selectedCategory === 'All' || p.category === selectedCategory;
      if (!catMatch) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.sellerStoreName.toLowerCase().includes(q)
      );
    });

    switch (sortBy) {
      case 'price-asc':
        return [...list].sort((a, b) => a.price - b.price);
      case 'price-desc':
        return [...list].sort((a, b) => b.price - a.price);
      case 'rating':
        return [...list].sort((a, b) => b.ratingAvg - a.ratingAvg);
      default:
        return list;
    }
  }, [products, searchQuery, selectedCategory, sortBy]);

  const scrollToCatalog = () => {
    const el = document.getElementById('ssc-catalog');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="space-y-16 pb-16">
      {/* Section 1: Editorial Storefront Hero */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
          <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <div className="space-y-3">
                <p className="text-sm font-semibold tracking-wide text-blue-700">
                  SSC BRAND Marketplace
                </p>
                <h1 className="font-display font-extrabold text-slate-950 tracking-tight leading-[1.08] text-[clamp(2.25rem,4vw,3.5rem)] text-balance">
                  Shop Smart. Shop SSC.
                </h1>
                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                  Discover verified multi-seller storefronts across electronics, apparel, home
                  living, and daily essentials with real-time inventory and transparent order
                  tracking.
                </p>
              </div>

              {/* Integrated First-Layer Search */}
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search products, brands, or stores..."
                    aria-label="Search marketplace products"
                    className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white transition-colors"
                  />
                </div>
                <button
                  type="button"
                  onClick={scrollToCatalog}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Explore Catalog</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[260px] lg:min-h-[380px] rounded-xl overflow-hidden bg-stone-100 border border-slate-200">
                <img
                  src={BRAND_IMAGES.heroFlagship}
                  alt="SSC BRAND curated flagship showcase of electronics, leather goods, timepiece, and home lighting"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Prominent Instagram Promotion on First Page (Shop Homepage) */}
      <InstagramPromoBanner className="pt-0 pb-0" />

      {/* Section 2: Categories & Live Marketplace Catalog */}
      <section id="ssc-catalog" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Visual Department Strip (All 6 Categories) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {PRODUCT_CATEGORIES.map((cat) => {
            const info = CATEGORY_DETAILS[cat];
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(isSelected ? 'All' : cat)}
                className={`group text-left rounded-xl overflow-hidden border transition-all cursor-pointer bg-white ${
                  isSelected
                    ? 'border-blue-700 ring-2 ring-blue-700/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
                  <img
                    src={info.imageUrl}
                    alt={cat}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="p-3">
                  <h2 className="text-xs font-bold text-slate-900 truncate">{cat}</h2>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">{info.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Interactive Filter & Sort Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 border-t border-slate-200">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            <button
              type="button"
              onClick={() => setSelectedCategory('All')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedCategory === 'All'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              All Departments
            </button>
            {PRODUCT_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedCategory === category
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {category}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-3 shrink-0">
            <span className="text-xs text-slate-500 tabular-nums">
              Showing {filteredProducts.length} of {products.length} products
            </span>
            {onRefreshCatalog && (
              <button
                type="button"
                onClick={onRefreshCatalog}
                disabled={loadingProducts}
                aria-label="Refresh catalog"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingProducts ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort products"
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700 cursor-pointer"
            >
              <option value="newest">Newest Arrivals</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="rating">Highest Rated</option>
            </select>
          </div>
        </div>

        {/* Active Search Results / Category Context Banner */}
        {(searchQuery.trim() || selectedCategory !== 'All') && (
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-700">
              {selectedCategory !== 'All' && (
                <span className="font-semibold text-slate-950">{selectedCategory}</span>
              )}
              {selectedCategory !== 'All' && searchQuery.trim() && (
                <span className="mx-1.5 text-slate-400">·</span>
              )}
              {searchQuery.trim() && (
                <span>
                  Search results for{' '}
                  <strong className="text-slate-950">&ldquo;{searchQuery.trim()}&rdquo;</strong>
                </span>
              )}
              <span className="ml-2 text-xs text-slate-500 tabular-nums">
                ({filteredProducts.length}{' '}
                {filteredProducts.length === 1 ? 'product' : 'products'})
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear {searchQuery.trim() && selectedCategory !== 'All' ? 'Filters' : searchQuery.trim() ? 'Search' : 'Category'}</span>
            </button>
          </div>
        )}

        {/* Firestore Product Grid */}
        {loadingProducts && products.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden animate-pulse"
              >
                <div className="aspect-[4/3] bg-slate-100" />
                <div className="p-5 space-y-3">
                  <div className="h-3 w-24 bg-slate-100 rounded" />
                  <div className="h-5 w-3/4 bg-slate-100 rounded" />
                  <div className="h-4 w-1/2 bg-slate-100 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
            <Store className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-lg font-bold font-display text-slate-900">
                {products.length === 0
                  ? 'No seller products published yet'
                  : 'No products match your current filter'}
              </h3>
              <p className="text-sm text-slate-500 leading-relaxed">
                {products.length === 0
                  ? 'SSC BRAND lists only authentic inventory stored in Firebase. Approved sellers and administrators can publish the first products from the Seller Hub.'
                  : 'Try clearing your search query or switching to another department.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {products.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('All');
                  }}
                  className="px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  Reset Filters
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('seller')}
                  className="px-4 py-2.5 bg-blue-700 text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
                >
                  Go to Seller Hub
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  isWishlisted={wishlistProductIds.has(product.id)}
                  onSelect={onSelectProduct}
                  onAddToCart={onAddToCart}
                  onToggleWishlist={onToggleWishlist}
                  onShare={onShareProduct}
                />
              ))}
            </div>
            {hasMoreProducts && onLoadMoreProducts && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={onLoadMoreProducts}
                  disabled={loadingMoreProducts}
                  className="px-6 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {loadingMoreProducts ? 'Loading more products...' : 'Load More Products'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 3: Marketplace Standards & Seller Onboarding */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-slate-900 text-white rounded-xl p-8 sm:p-10 grid md:grid-cols-3 gap-8">
          <div className="space-y-2">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            <h3 className="text-base font-bold font-display">Verified Storefronts</h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Every seller application is reviewed and approved by an SSC BRAND administrator before
              products go live.
            </p>
          </div>
          <div className="space-y-2">
            <Truck className="w-5 h-5 text-blue-400" />
            <h3 className="text-base font-bold font-display">Live Order Fulfillment</h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Track every purchase from placement through confirmation, dispatch, and doorstep
              delivery with COD, UPI, or Card checkout.
            </p>
          </div>
          <div className="space-y-2 flex flex-col justify-between">
            <div className="space-y-2">
              <Store className="w-5 h-5 text-blue-400" />
              <h3 className="text-base font-bold font-display">Direct Marketplace Standards</h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Authentic listings, verified Cashfree online checkout or Cash on Delivery, and
                dedicated per-seller shipment tracking.
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={scrollToCatalog}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-white hover:text-blue-300 transition-colors cursor-pointer"
              >
                <span>Browse Catalog</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
