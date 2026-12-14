import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Share2, X } from 'lucide-react';
import { buildProductSharePayload } from '../lib/share';
import type { Product } from '../types/marketplace';
import { ProductImage } from './ProductImage';

interface ShareProductModalProps {
  product: Product | null;
  onClose: () => void;
}

async function copyTextSafe(value: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ShareProductModal({ product, onClose }: ShareProductModalProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'link' | 'instagram' | null>(null);

  useEffect(() => {
    setFeedback(null);
    setCopiedMode(null);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  if (!product) return null;

  const shareData = buildProductSharePayload(product);
  const canUseNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleCopyLink = async () => {
    const ok = await copyTextSafe(shareData.url);
    if (ok) {
      setCopiedMode('link');
      setFeedback('Product link copied to clipboard.');
      setTimeout(() => setCopiedMode((prev) => (prev === 'link' ? null : prev)), 2500);
    } else {
      setFeedback('Copy failed. Please copy the product URL shown above manually.');
    }
  };

  const handleNativeShare = async () => {
    if (!canUseNativeShare) return;
    try {
      await navigator.share({
        title: shareData.title,
        text: shareData.text,
        url: shareData.url,
      });
      setFeedback('Shared via device share sheet.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      await handleCopyLink();
    }
  };

  const handleInstagramShare = async () => {
    const copied = await copyTextSafe(shareData.fullCaption);
    if (copied) {
      setCopiedMode('instagram');
      setFeedback(
        'Product title, price, description & link copied for Instagram. Paste it into your Instagram Story, Bio, or Direct message.',
      );
    }
    if (canUseNativeShare) {
      try {
        await navigator.share({
          title: shareData.title,
          text: shareData.text,
          url: shareData.url,
        });
      } catch {
        // User dismissed or native share unavailable; clipboard copy already succeeded
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-product-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="w-4 h-4 text-blue-700" />
            <h2
              id="share-product-heading"
              className="text-base font-bold font-display text-slate-950"
            >
              Share Product
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Shared Product Preview */}
          <div className="flex items-start gap-3.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="w-16 h-16 rounded-lg overflow-hidden bg-white border border-slate-200 shrink-0">
              <ProductImage
                src={product.imageUrl}
                alt={product.title}
                category={product.category}
                compact
              />
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <p className="text-sm font-semibold text-slate-900 line-clamp-1">
                {product.title}
              </p>
              <p className="text-sm font-bold text-blue-700 tabular-nums">
                {shareData.priceText}
              </p>
              <p className="text-xs text-slate-500 line-clamp-2">
                {shareData.shortDescription}
              </p>
            </div>
          </div>

          {/* Direct Permanent URL */}
          <div className="space-y-1.5">
            <label
              htmlFor="share-product-url-input"
              className="block text-xs font-medium text-slate-600"
            >
              Direct Product URL
            </label>
            <div className="flex items-center gap-2">
              <input
                id="share-product-url-input"
                type="text"
                readOnly
                value={shareData.url}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
              >
                {copiedMode === 'link' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Share Destinations: WhatsApp, Instagram, Facebook, Copy Link (+ Native Web Share API) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <a
              href={shareData.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center justify-center gap-1.5 px-3 py-3 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/70 text-emerald-900 text-xs font-semibold transition-colors text-center"
            >
              <ExternalLink className="w-4 h-4 text-emerald-700" />
              <span>WhatsApp</span>
            </a>

            <button
              type="button"
              onClick={() => void handleInstagramShare()}
              className="flex flex-col items-center justify-center gap-1.5 px-3 py-3 rounded-xl border border-pink-200 bg-pink-50/70 hover:bg-pink-100/70 text-pink-900 text-xs font-semibold transition-colors text-center cursor-pointer"
            >
              {copiedMode === 'instagram' ? (
                <Check className="w-4 h-4 text-pink-700" />
              ) : (
                <Share2 className="w-4 h-4 text-pink-700" />
              )}
              <span>Instagram</span>
            </button>

            <a
              href={shareData.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center justify-center gap-1.5 px-3 py-3 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 text-blue-900 text-xs font-semibold transition-colors text-center"
            >
              <ExternalLink className="w-4 h-4 text-blue-700" />
              <span>Facebook</span>
            </a>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="flex flex-col items-center justify-center gap-1.5 px-3 py-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-900 text-xs font-semibold transition-colors text-center cursor-pointer"
            >
              {copiedMode === 'link' ? (
                <Check className="w-4 h-4 text-emerald-700" />
              ) : (
                <Copy className="w-4 h-4 text-slate-700" />
              )}
              <span>{copiedMode === 'link' ? 'Copied!' : 'Copy Link'}</span>
            </button>
          </div>

          {canUseNativeShare && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>Share via Device Apps (Web Share)</span>
            </button>
          )}

          {feedback && (
            <div
              role="status"
              className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-2"
            >
              <span>{feedback}</span>
              {copiedMode === 'instagram' && (
                <a
                  href="https://www.instagram.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-pink-800 underline shrink-0"
                >
                  Open Instagram
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
