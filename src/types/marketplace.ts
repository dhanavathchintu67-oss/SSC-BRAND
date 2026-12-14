import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'buyer' | 'seller' | 'admin';
export type SellerStatus = 'pending' | 'approved' | 'suspended';
export type ProductStatus = 'active' | 'draft' | 'archived';
export type PaymentMethod = 'COD' | 'UPI' | 'CARD' | 'NETBANKING' | 'CASHFREE';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';
export type ShippingStatus =
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'in_transit'
  | 'delivered';
export type OrderStatus =
  | 'awaiting_payment'
  | 'payment_failed'
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'in_transit'
  | 'delivered'
  | 'cancelled';

export const PRODUCT_CATEGORIES = [
  'Electronics',
  'Fashion',
  'Home & Living',
  'Beauty & Care',
  'Sports & Outdoors',
  'Books & Essentials',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const BOOTSTRAP_ADMIN_EMAIL = 'dhanavathchintu67@gmail.com';

export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Synchronized verbatim with firebase-blueprint.json and firestore.rules
 */
export const FIELD_LIMITS = {
  idMax: 128,
  displayNameMax: 80,
  photoUrlMax: 500,
  emailMax: 160,
  phoneMax: 24,
  addressLineMax: 200,
  cityStateMax: 80,
  postalCodeMax: 20,
  countryMax: 60,
  storeNameMax: 80,
  taglineMax: 160,
  categoryFocusMax: 60,
  taxIdMax: 40,
  productTitleMax: 140,
  brandMax: 60,
  descriptionMax: 2000,
  imageUrlMax: 200000,
  highlightsMaxCount: 8,
  highlightItemMax: 160,
  reviewTitleMax: 100,
  reviewCommentMax: 1000,
  orderMaxItems: 20,
  courierNameMax: 80,
  trackingIdMax: 80,
  shippingNotesMax: 300,
} as const;

export interface UserAccount {
  uid: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserPrivateProfile {
  uid: string;
  email: string;
  phone?: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  updatedAt: Timestamp;
}

export interface SellerStore {
  uid: string;
  storeName: string;
  tagline: string;
  categoryFocus: string;
  status: SellerStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SellerPrivateInfo {
  uid: string;
  businessEmail: string;
  businessPhone: string;
  taxId?: string;
  updatedAt: Timestamp;
}

export interface Product {
  id: string;
  sellerId: string;
  sellerStoreName: string;
  title: string;
  brand: string;
  category: ProductCategory;
  description: string;
  price: number;
  mrp: number;
  stock: number;
  imageUrl: string;
  highlights: string[];
  status: ProductStatus;
  ratingAvg: number;
  ratingCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ProductReview {
  id: string;
  productId: string;
  buyerId: string;
  buyerName: string;
  rating: number;
  title: string;
  comment: string;
  createdAt: Timestamp;
}

export interface CartItemRecord {
  productId: string;
  quantity: number;
  addedAt: Timestamp;
}

export interface WishlistItemRecord {
  productId: string;
  addedAt: Timestamp;
}

export interface ShippingAddress {
  fullName: string;
  phone: string;
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}

export interface OrderItem {
  productId: string;
  sellerId: string;
  sellerStoreName: string;
  title: string;
  imageUrl: string;
  price: number;
  quantity: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  sellerIds: string[];
  items: OrderItem[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  cfOrderId?: string;
  cfPaymentId?: string;
  cfPaymentGroup?: string;
  cfPaymentSessionId?: string;
  cfFailureReason?: string;
  confirmedByUid?: string;
  confirmedAt?: Timestamp | string | number;
  subtotal: number;
  shippingFee: number;
  totalAmount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface OrderShipment {
  orderId: string;
  sellerId: string;
  sellerStoreName: string;
  shippingStatus: ShippingStatus;
  courierName?: string;
  trackingId?: string;
  notes?: string;
  confirmedByUid?: string;
  confirmedAt?: Timestamp | string | number;
  packedByUid?: string;
  packedAt?: Timestamp | string | number;
  shippedByUid?: string;
  shippedAt?: Timestamp | string | number;
  inTransitByUid?: string;
  inTransitAt?: Timestamp | string | number;
  deliveredByUid?: string;
  deliveredAt?: Timestamp | string | number;
  updatedByUid?: string;
  createdAt: Timestamp | string | number;
  updatedAt: Timestamp | string | number;
}

export type PortalView =
  | 'storefront'
  | 'product'
  | 'checkout'
  | 'orders'
  | 'wishlist'
  | 'account'
  | 'seller'
  | 'admin';
