import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { formatCurrency } from '../lib/assets';
import type { Product } from '../types/marketplace';
import { ProductImage } from './ProductImage';

export interface HydratedCartItem {
  product: Product;
  quantity: number;
}

interface CartDrawerProps {
  isOpen: boolean;
  items: HydratedCartItem[];
  onClose: () => void;
  onUpdateQty: (productId: string, nextQty: number) => void;
  onRemove: (productId: string) => void;
  onProceedToCheckout: () => void;
  isSignedIn: boolean;
  onRequestSignIn: () => void;
}

export function CartDrawer({
  isOpen,
  items,
  onClose,
  onUpdateQty,
  onRemove,
  onProceedToCheckout,
  isSignedIn,
  onRequestSignIn,
}: CartDrawerProps) {
  if (!isOpen) return null;

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const shippingFee = subtotal === 0 || subtotal >= 999 ? 0 : 79;
  const total = subtotal + shippingFee;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="relative w-full max-w-md bg-white h-full shadow-2xl flex flex-col border-l border-slate-200"
        aria-label="Shopping Bag"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold font-display text-slate-900">Your SSC Bag</h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {items.reduce((s, i) => s + i.quantity, 0)} items · Free delivery over ₹999
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bag"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {!isSignedIn ? (
            <div className="py-16 text-center space-y-4">
              <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Sign in to sync your bag</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                  Your shopping bag and saved items are securely stored in your SSC BRAND Firebase account.
                </p>
              </div>
              <button
                type="button"
                onClick={onRequestSignIn}
                className="px-4 py-2.5 bg-blue-700 text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                Sign In with Google
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">Your bag is empty</p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                Add products from verified SSC BRAND sellers to proceed to checkout.
              </p>
            </div>
          ) : (
            items.map(({ product, quantity }) => (
              <div
                key={product.id}
                className="flex gap-4 pb-4 border-b border-slate-100 last:border-0"
              >
                <div className="w-20 h-20 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                  <ProductImage
                    src={product.imageUrl}
                    alt={product.title}
                    category={product.category}
                    compact
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-slate-500 truncate">
                    {product.brand} · {product.sellerStoreName}
                  </p>
                  <h3 className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                    {product.title}
                  </h3>
                  <p className="text-sm font-bold text-slate-950 mt-1 tabular-nums">
                    {formatCurrency(product.price * quantity)}
                  </p>
                  <div className="flex items-center justify-between mt-2.5">
                    <div className="inline-flex items-center border border-slate-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(product.id, quantity - 1)}
                        aria-label="Decrease quantity"
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-3 text-xs font-semibold tabular-nums text-slate-900">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        disabled={quantity >= product.stock}
                        onClick={() => onUpdateQty(product.id, quantity + 1)}
                        aria-label="Increase quantity"
                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(product.id)}
                      aria-label={`Remove ${product.title}`}
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {isSignedIn && items.length > 0 && (
          <div className="p-6 border-t border-slate-200 bg-slate-50 space-y-3">
            <div className="flex justify-between text-sm text-slate-600">
              <span>Subtotal</span>
              <span className="tabular-nums font-medium text-slate-900">
                {formatCurrency(subtotal)}
              </span>
            </div>
            <div className="flex justify-between text-sm text-slate-600">
              <span>Delivery Fee</span>
              <span className="tabular-nums font-medium text-slate-900">
                {shippingFee === 0 ? 'Free' : formatCurrency(shippingFee)}
              </span>
            </div>
            <div className="flex justify-between text-base font-bold text-slate-950 pt-2 border-t border-slate-200">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(total)}</span>
            </div>
            <button
              type="button"
              onClick={onProceedToCheckout}
              className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
