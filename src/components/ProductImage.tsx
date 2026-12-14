import { useEffect, useRef, useState } from 'react';
import { Package } from 'lucide-react';
import { getPrimaryProductImage } from '../lib/assets';

interface ProductImageProps {
  src?: string;
  alt: string;
  category?: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
  compact?: boolean;
  objectFit?: 'cover' | 'contain';
}

export function ProductImage({
  src,
  alt,
  category,
  className = '',
  sizes,
  priority = false,
  compact = false,
  objectFit = 'cover',
}: ProductImageProps) {
  const resolvedSrc = getPrimaryProductImage(src);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    const el = imgRef.current;
    if (el && el.complete) {
      setLoaded(el.naturalWidth > 0);
      if (el.naturalWidth === 0 && resolvedSrc) {
        setFailed(true);
      }
    } else {
      setLoaded(false);
    }
  }, [resolvedSrc]);

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`w-full h-full bg-gradient-to-br from-slate-100 via-stone-50 to-slate-200 flex flex-col items-center justify-center text-center select-none ${
          compact ? 'p-1.5' : 'p-4 sm:p-6'
        } ${className}`}
        role="img"
        aria-label={alt}
      >
        <Package
          className={`text-slate-400 stroke-[1.5] ${compact ? 'w-5 h-5' : 'w-8 h-8 mb-2'}`}
        />
        {!compact && (
          <>
            <p className="text-xs font-medium text-slate-600 line-clamp-2 max-w-[180px]">{alt}</p>
            {category && <span className="text-[11px] text-slate-400 mt-1">{category}</span>}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full overflow-hidden">
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-slate-100 animate-pulse"
        />
      )}
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        sizes={sizes}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(e) => {
          if (e.currentTarget.naturalWidth === 0) {
            setFailed(true);
          } else {
            setLoaded(true);
          }
        }}
        onError={() => {
          setFailed(true);
          setLoaded(false);
        }}
        className={`w-full h-full ${
          objectFit === 'contain' ? 'object-contain' : 'object-cover'
        } transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
      />
    </div>
  );
}
