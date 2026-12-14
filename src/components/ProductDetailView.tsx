import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Minus,
  Plus,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatCurrency, formatDate, parseProductImages } from '../lib/assets';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  fetchProductReviewsPage,
  submitProductReview,
} from '../services/marketplaceService';
import type { Product, ProductReview } from '../types/marketplace';
import { ProductImage } from './ProductImage';

interface ProductDetailViewProps {
  product: Product;
  isWishlisted: boolean;
  onBack: () => void;
  onAddToCart: (product: Product, qty: number) => Promise<void>;
  onBuyNow: (product: Product, qty: number) => Promise<void>;
  onToggleWishlist: (product: Product) => void;
  onShareProduct: (product: Product) => void;
}

export function ProductDetailView({
  product,
  isWishlisted,
  onBack,
  onAddToCart,
  onBuyNow,
  onToggleWishlist,
  onShareProduct,
}: ProductDetailViewProps) {
  const { firebaseUser, userAccount, signInWithGoogle } = useAuth();
  const [qty, setQty] = useState(1);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [reviewsCursor, setReviewsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null,
  );
  const [hasMoreReviews, setHasMoreReviews] = useState(false);
  const [loadingMoreReviews, setLoadingMoreReviews] = useState(false);
  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState(false);
  const galleryImages = useMemo(() => parseProductImages(product.imageUrl), [product.imageUrl]);
  const [activeImageIndex, setActiveImageIndex] = useState(0);

  useEffect(() => {
    setActiveImageIndex(0);
    setQty(1);
  }, [product.id]);

  const safeImageIndex =
    galleryImages.length > 0 ? Math.min(activeImageIndex, galleryImages.length - 1) : 0;
  const activeImageSrc = galleryImages[safeImageIndex] || product.imageUrl;

  useEffect(() => {
    let active = true;
    void fetchProductReviewsPage(product.id, { ratingCount: product.ratingCount }).then((page) => {
      if (!active) return;
      setReviews(page.items);
      setReviewsCursor(page.lastDoc);
      setHasMoreReviews(page.hasMore);
    });
    return () => {
      active = false;
    };
  }, [product.id, product.ratingCount]);

  const handleLoadMoreReviews = async () => {
    if (loadingMoreReviews || !hasMoreReviews) return;
    setLoadingMoreReviews(true);
    try {
      const nextPage = await fetchProductReviewsPage(product.id, { cursor: reviewsCursor });
      setReviews((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const merged = [...prev];
        for (const item of nextPage.items) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setReviewsCursor(nextPage.lastDoc);
      setHasMoreReviews(nextPage.hasMore);
    } finally {
      setLoadingMoreReviews(false);
    }
  };

  const userAlreadyReviewed = Boolean(
    firebaseUser && reviews.some((r) => r.buyerId === firebaseUser.uid),
  );

  const discountPct =
    product.mrp > product.price
      ? Math.round(((product.mrp - product.price) / product.mrp) * 100)
      : 0;
  const outOfStock = product.stock <= 0;

  const handleAdd = async () => {
    await onAddToCart(product, qty);
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 1800);
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (reviewTitle.trim().length < 2 || reviewComment.trim().length < 5) {
      setReviewError('Please enter a review headline (min 2 chars) and comment (min 5 chars).');
      return;
    }

    setSubmittingReview(true);
    setReviewError(null);
    try {
      const created = await submitProductReview({
        product,
        buyerId: firebaseUser.uid,
        buyerName: userAccount?.displayName || firebaseUser.displayName || 'SSC Shopper',
        rating,
        title: reviewTitle,
        comment: reviewComment,
      });
      setReviews((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setReviewTitle('');
      setReviewComment('');
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to submit review.');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-12 pb-24 lg:pb-16">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-950 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Catalog</span>
      </button>

      {/* Contiguous Purchase Module */}
      <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left: Sticky Studio Gallery */}
        <div
          className="lg:col-span-7 lg:sticky lg:top-24 space-y-3"
          tabIndex={galleryImages.length > 1 ? 0 : undefined}
          onKeyDown={(e) => {
            if (galleryImages.length <= 1) return;
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setActiveImageIndex((prev) => (prev - 1 + galleryImages.length) % galleryImages.length);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setActiveImageIndex((prev) => (prev + 1) % galleryImages.length);
            }
          }}
        >
          <div className="relative aspect-[4/3] bg-white border border-slate-200 rounded-xl overflow-hidden group">
            <ProductImage
              src={activeImageSrc}
              alt={
                galleryImages.length > 1
                  ? `${product.title} — Photo ${safeImageIndex + 1} of ${galleryImages.length}`
                  : product.title
              }
              category={product.category}
              priority
              sizes="(max-width: 1024px) 100vw, 58vw"
            />

            {galleryImages.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setActiveImageIndex(
                      (prev) => (prev - 1 + galleryImages.length) % galleryImages.length,
                    )
                  }
                  aria-label="Previous product image"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 hover:bg-white border border-slate-200 text-slate-900 flex items-center justify-center shadow-sm transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveImageIndex((prev) => (prev + 1) % galleryImages.length)
                  }
                  aria-label="Next product image"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 hover:bg-white border border-slate-200 text-slate-900 flex items-center justify-center shadow-sm transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-xs font-semibold tabular-nums">
                  {safeImageIndex + 1} / {galleryImages.length}
                </div>
              </>
            )}
          </div>

          {galleryImages.length > 1 && (
            <div
              className="grid grid-cols-5 sm:grid-cols-6 gap-2.5"
              role="tablist"
              aria-label="Product photo thumbnails"
            >
              {galleryImages.map((imgUrl, idx) => {
                const isActive = idx === safeImageIndex;
                return (
                  <button
                    key={`${imgUrl.slice(0, 40)}_${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`View photo ${idx + 1} of ${galleryImages.length}`}
                    onClick={() => setActiveImageIndex(idx)}
                    className={`aspect-[4/3] rounded-lg overflow-hidden border bg-white transition-all cursor-pointer ${
                      isActive
                        ? 'border-blue-700 ring-2 ring-blue-700/25'
                        : 'border-slate-200 opacity-80 hover:opacity-100 hover:border-slate-300'
                    }`}
                  >
                    <ProductImage
                      src={imgUrl}
                      alt={`${product.title} thumbnail ${idx + 1}`}
                      compact
                      sizes="120px"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Sticky Purchase Controls */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-blue-700">{product.brand}</span>
              <span aria-hidden="true">·</span>
              <span>{product.category}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold font-display text-slate-950 leading-tight text-balance">
              {product.title}
            </h1>
            <div className="flex items-center gap-3 text-xs text-slate-600 pt-1">
              {product.ratingCount > 0 ? (
                <span className="inline-flex items-center gap-1 font-semibold text-slate-900 tabular-nums">
                  <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                  {product.ratingAvg.toFixed(1)}
                  <span className="text-slate-500 font-normal">
                    ({product.ratingCount} {product.ratingCount === 1 ? 'review' : 'reviews'})
                  </span>
                </span>
              ) : (
                <span className="text-slate-500">No reviews yet</span>
              )}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-slate-700">
                <Store className="w-3.5 h-3.5 text-slate-400" />
                {product.sellerStoreName}
              </span>
            </div>
          </div>

          <div className="py-4 border-y border-slate-100 space-y-1">
            <div className="flex items-baseline gap-3">
              <span className="text-3xl font-extrabold font-display text-slate-950 tabular-nums">
                {formatCurrency(product.price)}
              </span>
              {product.mrp > product.price && (
                <>
                  <span className="text-base text-slate-400 line-through tabular-nums">
                    {formatCurrency(product.mrp)}
                  </span>
                  <span className="text-sm font-semibold text-emerald-700 tabular-nums">
                    {discountPct}% off
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Inclusive of all taxes · Free delivery on orders ₹999 and above
            </p>
          </div>

          {/* Stock & Quantity */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Availability</span>
              <span
                className={`text-sm font-semibold tabular-nums ${
                  outOfStock ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {outOfStock ? 'Out of Stock' : `In Stock (${product.stock} available)`}
              </span>
            </div>

            {!outOfStock && (
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">Quantity</span>
                <div className="inline-flex items-center border border-slate-200 rounded-lg bg-slate-50">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-white rounded-l-lg cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="px-4 text-sm font-bold tabular-nums text-slate-950">{qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.min(Math.min(99, product.stock), q + 1))}
                    aria-label="Increase quantity"
                    className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-white rounded-r-lg cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Primary Actions */}
          <div className="space-y-3 pt-2">
            <div className="flex gap-3">
              <button
                type="button"
                disabled={outOfStock}
                onClick={() => void handleAdd()}
                className="flex-1 py-3 px-5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {addedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Added to Bag</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-4 h-4" />
                    <span>Add to Bag</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => onToggleWishlist(product)}
                aria-label={isWishlisted ? 'Remove from saved' : 'Save to wishlist'}
                className={`w-12 h-12 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  isWishlisted
                    ? 'bg-rose-600 border-rose-600 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:text-rose-600'
                }`}
              >
                <Heart className={`w-5 h-5 ${isWishlisted ? 'fill-current' : ''}`} />
              </button>
            </div>

            <button
              type="button"
              disabled={outOfStock}
              onClick={() => void onBuyNow(product, qty)}
              className="w-full py-3 px-5 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              Buy Now
            </button>

            <button
              type="button"
              onClick={() => onShareProduct(product)}
              aria-label={`Share ${product.title}`}
              className="w-full py-2.5 px-5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-blue-700" />
              <span>Share Product</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 text-xs text-slate-600 border-t border-slate-100">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-slate-400 shrink-0" />
              <span>COD, UPI & Card Checkout</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
              <span>Verified Seller Fulfillment</span>
            </div>
          </div>

          {/* Description & Highlights */}
          <div className="space-y-4 pt-4 border-t border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900 mb-1.5">About this product</h2>
              <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                {product.description}
              </p>
            </div>

            {product.highlights.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-2">Key Highlights</h3>
                <ul className="space-y-1.5 text-sm text-slate-600 list-disc pl-5">
                  {product.highlights.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Customer Reviews Section */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-6">
          <div>
            <h2 className="text-xl font-bold font-display text-slate-900">Customer Reviews</h2>
            <p className="text-sm text-slate-500 mt-1 tabular-nums">
              {product.ratingCount > 0
                ? `${product.ratingAvg.toFixed(1)} out of 5 based on ${product.ratingCount} verified review${product.ratingCount === 1 ? '' : 's'}`
                : 'Be the first verified shopper to review this product'}
            </p>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5">
            {!firebaseUser ? (
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <p className="text-sm font-semibold text-slate-900">Write a product review</p>
                <p className="text-xs text-slate-600">
                  Sign in with your SSC BRAND account to share feedback with other shoppers.
                </p>
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  Sign In to Review
                </button>
              </div>
            ) : userAlreadyReviewed ? (
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-sm font-semibold text-slate-900">Thank you for your review</p>
                <p className="text-xs text-slate-600 mt-1">
                  You have already submitted a verified review for this product.
                </p>
              </div>
            ) : (
              <form onSubmit={handleReviewSubmit} className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900">Share your experience</h3>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Rating
                  </label>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        aria-label={`Rate ${star} stars`}
                        className="p-1 cursor-pointer"
                      >
                        <Star
                          className={`w-6 h-6 ${
                            star <= rating ? 'text-amber-500 fill-amber-500' : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Review Headline
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={reviewTitle}
                    onChange={(e) => setReviewTitle(e.target.value)}
                    placeholder="Summarize your experience"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Details
                  </label>
                  <textarea
                    required
                    rows={3}
                    maxLength={1000}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="What stood out about build quality, delivery, or performance?"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
                  />
                </div>

                {reviewError && <p className="text-xs text-rose-700">{reviewError}</p>}

                <button
                  type="submit"
                  disabled={submittingReview}
                  className="px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {submittingReview ? 'Submitting...' : 'Submit Review'}
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-7 space-y-5">
            {reviews.length === 0 ? (
              <p className="text-sm text-slate-500">
                No customer reviews have been posted for this listing yet.
              </p>
            ) : (
              <>
                {reviews.map((review) => (
                  <article
                    key={review.id}
                    className="pb-5 border-b border-slate-100 last:border-0 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-900 tabular-nums">
                          <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          {review.rating}.0
                        </span>
                        <span className="text-sm font-semibold text-slate-900">{review.title}</span>
                      </div>
                      <span className="text-xs text-slate-400">{formatDate(review.createdAt)}</span>
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">{review.comment}</p>
                    <p className="text-xs text-slate-400">By {review.buyerName}</p>
                  </article>
                ))}
                {hasMoreReviews && (
                  <button
                    type="button"
                    onClick={() => void handleLoadMoreReviews()}
                    disabled={loadingMoreReviews}
                    className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {loadingMoreReviews ? 'Loading reviews...' : 'Load More Reviews'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
