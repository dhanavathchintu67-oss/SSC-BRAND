import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Heart, Share2, ShoppingBag, Star } from 'lucide-react';
import { formatCurrency, parseProductImages } from '../lib/assets';
import type { Product } from '../types/marketplace';
import { ProductImage } from './ProductImage';

interface ProductCardProps {
  product: Product;
  isWishlisted: boolean;
  onSelect: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (product: Product) => void;
  onShare: (product: Product) => void;
}

export function ProductCard({
  product,
  isWishlisted,
  onSelect,
  onAddToCart,
  onToggleWishlist,
  onShare,
}: ProductCardProps) {
  const images = useMemo(() => parseProductImages(product.imageUrl), [product.imageUrl]);
  const [activeImgIdx, setActiveImgIdx] = useState(0);

  useEffect(() => {
    setActiveImgIdx(0);
  }, [product.id, images.length]);

  const safeIdx = images.length > 0 ? Math.min(activeImgIdx, images.length - 1) : 0;
  const currentImageSrc = images[safeIdx] || product.imageUrl;

  const discountPct =
    product.mrp > product.price
      ? Math.round(((product.mrp - product.price) / product.mrp) * 100)
      : 0;
  const outOfStock = product.stock <= 0;

  return (
    <article className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="relative aspect-[4/3] bg-[#F4F5F7] overflow-hidden">
        <button
          type="button"
          onClick={() => onSelect(product)}
          className="w-full h-full block text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          <ProductImage
            src={currentImageSrc}
            alt={product.title}
            category={product.category}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            className="transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </button>

        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveImgIdx((prev) => (prev - 1 + images.length) % images.length);
              }}
              aria-label={`Previous image of ${product.title}`}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-slate-200 text-slate-800 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity shadow-xs cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveImgIdx((prev) => (prev + 1) % images.length);
              }}
              aria-label={`Next image of ${product.title}`}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-slate-200 text-slate-800 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity shadow-xs cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-full bg-slate-950/55 backdrop-blur-[2px]">
              {images.map((imgUrl, idx) => (
                <button
                  key={`${imgUrl.slice(0, 32)}_${idx}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveImgIdx(idx);
                  }}
                  aria-label={`View photo ${idx + 1} of ${images.length}`}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    idx === safeIdx ? 'w-4 bg-white' : 'w-1.5 bg-white/55 hover:bg-white/80'
                  }`}
                />
              ))}
            </div>
          </>
        )}

        <div className="absolute top-3 right-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onShare(product)}
            aria-label={`Share ${product.title}`}
            title="Share Product"
            className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 border bg-white/95 border-slate-200 text-slate-700 hover:text-blue-700 hover:bg-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleWishlist(product)}
            aria-label={isWishlisted ? `Remove ${product.title} from saved` : `Save ${product.title}`}
            className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer ${
              isWishlisted
                ? 'bg-rose-600 border-rose-600 text-white'
                : 'bg-white/95 border-slate-200 text-slate-600 hover:text-rose-600 hover:bg-white'
            }`}
          >
            <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      <div className="p-5 flex-1 flex flex-col">
        {/* Zero-pill metadata */}
        <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1.5 truncate">
          <span className="font-medium text-slate-700 truncate">{product.brand}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{product.category}</span>
        </div>

        <button
          type="button"
          onClick={() => onSelect(product)}
          className="text-left cursor-pointer"
        >
          <h3 className="text-base font-semibold text-slate-900 leading-snug line-clamp-2 group-hover:text-blue-700 transition-colors">
            {product.title}
          </h3>
        </button>

        <div className="flex items-center gap-2 text-xs text-slate-500 mt-2">
          {product.ratingCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-slate-800 font-medium tabular-nums">
              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
              {product.ratingAvg.toFixed(1)}
              <span className="text-slate-400 font-normal">({product.ratingCount})</span>
            </span>
          ) : (
            <span>New Listing</span>
          )}
          <span aria-hidden="true">·</span>
          <span className="truncate">Sold by {product.sellerStoreName}</span>
        </div>

        <div className="mt-auto pt-4 flex items-end justify-between gap-3 border-t border-slate-100">
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-bold text-slate-950 tabular-nums">
                {formatCurrency(product.price)}
              </span>
              {product.mrp > product.price && (
                <span className="text-xs text-slate-400 line-through tabular-nums">
                  {formatCurrency(product.mrp)}
                </span>
              )}
            </div>
            <div className="text-xs mt-0.5 tabular-nums">
              {outOfStock ? (
                <span className="text-rose-700 font-medium">Out of Stock</span>
              ) : discountPct > 0 ? (
                <span className="text-emerald-700 font-medium">
                  Save {discountPct}% · {product.stock} left
                </span>
              ) : (
                <span className="text-slate-500">In Stock ({product.stock})</span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={outOfStock}
            onClick={() => onAddToCart(product)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed min-h-[38px]"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>{outOfStock ? 'Unavailable' : 'Add'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
