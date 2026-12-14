import { useEffect, useRef, useState } from 'react';
import {
  Menu,
  MoreHorizontal,
  Package,
  ShieldCheck,
  ShoppingBag,
  Store,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { PortalView } from '../types/marketplace';

interface NavbarProps {
  activeView: PortalView;
  onNavigate: (view: PortalView) => void;
  onOpenCart: () => void;
  cartCount: number;
  liveProductsCount: number;
  verifiedSellersCount: number;
}

export function Navbar({
  activeView,
  onNavigate,
  onOpenCart,
  cartCount,
  liveProductsCount,
  verifiedSellersCount,
}: NavbarProps) {
  const { firebaseUser, userAccount, isAdmin, isSigningIn, signInWithGoogle } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const navItems: { id: PortalView; label: string; show: boolean }[] = [
    { id: 'storefront', label: 'Shop', show: true },
    { id: 'orders', label: 'Orders', show: Boolean(firebaseUser) },
    { id: 'wishlist', label: 'Saved', show: Boolean(firebaseUser) },
  ];

  const handleNav = (view: PortalView) => {
    onNavigate(view);
    setMobileMenuOpen(false);
    setMoreMenuOpen(false);
  };

  const handleNavigateToCatalog = () => {
    setMoreMenuOpen(false);
    setMobileMenuOpen(false);
    if (activeView !== 'storefront') {
      onNavigate('storefront');
      setTimeout(() => {
        document.getElementById('ssc-catalog')?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
    } else {
      document.getElementById('ssc-catalog')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreMenuOpen]);

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[72px] sm:h-[84px] flex items-center justify-between gap-3 sm:gap-8">
        {/* Zone 1: Official SSC BRAND STORE Logo */}
        <button
          type="button"
          onClick={() => handleNav('storefront')}
          aria-label="SSC BRAND STORE Home"
          className="shrink-0 flex items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded-md"
        >
          <img
            src="/assets/aistudio/SSC_Brand_Store_Banner_c7472d9d.png"
            alt="SSC BRAND STORE — Shop Smart. Shop SSC."
            width={720}
            height={405}
            loading="eager"
            decoding="async"
            className="h-14 sm:h-[68px] lg:h-[74px] w-auto object-contain select-none"
          />
        </button>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          {navItems
            .filter((item) => item.show)
            .map((item) => {
              const isActive =
                activeView === item.id || (item.id === 'storefront' && activeView === 'product');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'text-slate-950 border-blue-700 font-semibold'
                      : 'border-transparent hover:text-slate-950 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
        </nav>

        {/* Zone 3: Primary Action Group (Cart + Account + Three-Dot Overflow Menu) */}
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenCart}
            aria-label="Open shopping bag"
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
          >
            <ShoppingBag className="w-4 h-4" />
            <span className="tabular-nums">Bag ({cartCount})</span>
          </button>

          {firebaseUser ? (
            <button
              type="button"
              onClick={() => handleNav('account')}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] max-w-[180px]"
            >
              <User className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {userAccount?.displayName || firebaseUser.displayName || 'Account'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={isSigningIn}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
            >
              <span>{isSigningIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}

          {/* Top Three-Dot (⋯) Menu: Seller Hub, Admin, Live Products, Verified Sellers */}
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen((v) => !v);
                setMobileMenuOpen(false);
              }}
              aria-label="More marketplace options"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors cursor-pointer ${
                moreMenuOpen || activeView === 'seller' || activeView === 'admin'
                  ? 'border-blue-700 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950'
              }`}
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>

            {moreMenuOpen && (
              <div
                role="menu"
                aria-label="Marketplace directory and portals"
                className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-xl shadow-lg py-2 z-50"
              >
                <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-400">
                  Marketplace Portals
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleNav('seller')}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 text-sm transition-colors cursor-pointer ${
                    activeView === 'seller'
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Store className="w-4 h-4 text-slate-500" />
                    <span>Seller Hub</span>
                  </span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleNav('admin')}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 text-sm transition-colors cursor-pointer ${
                      activeView === 'admin'
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-slate-500" />
                      <span>Admin</span>
                    </span>
                  </button>
                )}

                <div className="my-1.5 border-t border-slate-100" />

                <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-400">
                  Live Storefront Directory
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleNavigateToCatalog}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-950 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Package className="w-4 h-4 text-slate-500" />
                    <span>Live Products</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {liveProductsCount}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleNavigateToCatalog}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-950 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Users className="w-4 h-4 text-slate-500" />
                    <span>Verified Sellers</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {verifiedSellersCount}
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen((v) => !v);
              setMoreMenuOpen(false);
            }}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
          {navItems
            .filter((item) => item.show)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                  activeView === item.id
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {item.label}
              </button>
            ))}

          <div className="pt-2 border-t border-slate-100">
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => handleNav('account')}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium bg-slate-900 text-white cursor-pointer"
              >
                <span>Account ({userAccount?.role || 'buyer'})</span>
                <User className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void signInWithGoogle();
                }}
                disabled={isSigningIn}
                className="w-full px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-700 text-white cursor-pointer"
              >
                {isSigningIn ? 'Signing in...' : 'Sign In with Google'}
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
