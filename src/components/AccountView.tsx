import { useEffect, useState, type FormEvent } from 'react';
import { Check, LogOut, Shield, Store, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { saveUserPrivateProfile } from '../services/marketplaceService';
import type { PortalView } from '../types/marketplace';

interface AccountViewProps {
  onNavigate: (view: PortalView) => void;
}

export function AccountView({ onNavigate }: AccountViewProps) {
  const {
    firebaseUser,
    userAccount,
    privateProfile,
    sellerStore,
    isAdmin,
    refreshSellerStore,
    signInWithGoogle,
    signOut,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('India');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (firebaseUser) {
      void refreshSellerStore(false);
    } else {
      setDisplayName('');
      setPhone('');
      setAddressLine1('');
      setCity('');
      setStateName('');
      setPostalCode('');
      setCountry('India');
    }
  }, [firebaseUser, refreshSellerStore]);

  useEffect(() => {
    setDisplayName(userAccount?.displayName || '');
    setPhone(privateProfile?.phone || '');
    setAddressLine1(privateProfile?.addressLine1 || '');
    setCity(privateProfile?.city || '');
    setStateName(privateProfile?.state || '');
    setPostalCode(privateProfile?.postalCode || '');
    setCountry(privateProfile?.country || 'India');
  }, [firebaseUser?.uid, userAccount, privateProfile]);

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <User className="w-10 h-10 text-slate-300 mx-auto" />
        <h1 className="text-2xl font-bold font-display text-slate-900">SSC BRAND Account</h1>
        <p className="text-sm text-slate-600">
          Sign in to access your Buyer profile, Seller storefront tools, or Admin console.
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

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser.email) return;
    setSaving(true);
    setSavedNotice(false);
    try {
      await saveUserPrivateProfile(firebaseUser.uid, firebaseUser.email, {
        displayName,
        phone,
        addressLine1,
        city,
        state: stateName,
        postalCode,
        country,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-blue-700 capitalize">
            Account Role: {userAccount?.role || 'buyer'}
            {sellerStore ? ` · Seller Storefront: ${sellerStore.status}` : ''}
          </p>
          <h1 className="text-2xl font-bold font-display text-slate-950">
            {userAccount?.displayName || firebaseUser.displayName}
          </h1>
          <p className="text-sm text-slate-500">{firebaseUser.email}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('seller')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 text-slate-800 hover:bg-slate-50 text-xs font-semibold rounded-lg cursor-pointer"
          >
            <Store className="w-4 h-4" />
            <span>Seller Hub</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              <span>Admin Console</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
      >
        <div>
          <h2 className="text-lg font-bold font-display text-slate-900">
            Private Contact & Default Shipping Address
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Stored securely in your isolated private Firestore profile — never exposed publicly.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
            <input
              type="text"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
            <input
              type="tel"
              maxLength={24}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Street Address</label>
          <input
            type="text"
            maxLength={200}
            value={addressLine1}
            onChange={(e) => setAddressLine1(e.target.value)}
            placeholder="House no., street, locality"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
          />
        </div>

        <div className="grid sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
            <input
              type="text"
              maxLength={80}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
            <input
              type="text"
              maxLength={80}
              value={stateName}
              onChange={(e) => setStateName(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Postal Code</label>
            <input
              type="text"
              maxLength={20}
              value={postalCode}
              onChange={(e) => setPostalCode(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Country</label>
            <input
              type="text"
              maxLength={60}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-700 focus:bg-white"
            />
          </div>
        </div>

        <div className="flex items-center gap-4 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <Check className="w-4 h-4" />
              Profile updated
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
