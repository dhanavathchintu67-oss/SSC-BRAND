import type { ProductCategory } from '../types/marketplace';
import { FIELD_LIMITS } from '../types/marketplace';

export const BRAND_IMAGES = {
  heroFlagship: '/src/assets/images/hero_ssc_flagship_1796391851797.jpg',
  electronics: '/src/assets/images/cat_electronics_1796391852209.jpg',
  fashion: '/src/assets/images/cat_fashion_1796391853491.jpg',
  homeLiving: '/src/assets/images/cat_home_living_1796391854084.jpg',
  beautyCare: '/src/assets/images/cat_beauty_wellness_1796391854599.jpg',
  sportsOutdoors: '/src/assets/images/cat_sports_outdoors_1796392788968.jpg',
  booksEssentials: '/src/assets/images/cat_books_essentials_1796392790129.jpg',
  smartwatchSteel: '/src/assets/images/prod_smartwatch_steel_1796392789924.jpg',
  sneakersMinimal: '/src/assets/images/prod_sneakers_minimal_1796392791191.jpg',
  ceramicLamp: '/src/assets/images/prod_ceramic_lamp_1796392790959.jpg',
  wirelessHeadphones: '/src/assets/images/prod_wireless_headphones_1796392791156.jpg',
} as const;

export const STUDIO_IMAGE_PRESETS: { label: string; category: ProductCategory; url: string }[] = [
  {
    label: 'Wireless Studio Headphones',
    category: 'Electronics',
    url: BRAND_IMAGES.wirelessHeadphones,
  },
  {
    label: 'Steel Chronograph Watch',
    category: 'Electronics',
    url: BRAND_IMAGES.smartwatchSteel,
  },
  {
    label: 'Electronics Desk Kit',
    category: 'Electronics',
    url: BRAND_IMAGES.electronics,
  },
  {
    label: 'Minimalist Leather Sneakers',
    category: 'Fashion',
    url: BRAND_IMAGES.sneakersMinimal,
  },
  {
    label: 'Apparel & Leather Bag',
    category: 'Fashion',
    url: BRAND_IMAGES.fashion,
  },
  {
    label: 'Sandstone Ceramic Lamp',
    category: 'Home & Living',
    url: BRAND_IMAGES.ceramicLamp,
  },
  {
    label: 'Home & Brass Kettle Set',
    category: 'Home & Living',
    url: BRAND_IMAGES.homeLiving,
  },
  {
    label: 'Botanical Skincare Set',
    category: 'Beauty & Care',
    url: BRAND_IMAGES.beautyCare,
  },
  {
    label: 'Sports Flask & Cork Mat',
    category: 'Sports & Outdoors',
    url: BRAND_IMAGES.sportsOutdoors,
  },
  {
    label: 'Hardcover Books & Pen',
    category: 'Books & Essentials',
    url: BRAND_IMAGES.booksEssentials,
  },
];

export const CATEGORY_DETAILS: Record<
  ProductCategory,
  {
    subtitle: string;
    imageUrl: string;
    accentTone: string;
  }
> = {
  Electronics: {
    subtitle: 'Audio, precision computing & wearables',
    imageUrl: BRAND_IMAGES.electronics,
    accentTone: 'bg-slate-100 text-slate-800',
  },
  Fashion: {
    subtitle: 'Structured apparel, footwear & leather',
    imageUrl: BRAND_IMAGES.fashion,
    accentTone: 'bg-stone-100 text-stone-800',
  },
  'Home & Living': {
    subtitle: 'Lighting, ceramics & kitchenware',
    imageUrl: BRAND_IMAGES.homeLiving,
    accentTone: 'bg-neutral-100 text-neutral-800',
  },
  'Beauty & Care': {
    subtitle: 'Botanical serums & daily essentials',
    imageUrl: BRAND_IMAGES.beautyCare,
    accentTone: 'bg-amber-50/70 text-stone-800',
  },
  'Sports & Outdoors': {
    subtitle: 'Training gear & hydration kit',
    imageUrl: BRAND_IMAGES.sportsOutdoors,
    accentTone: 'bg-slate-100 text-slate-800',
  },
  'Books & Essentials': {
    subtitle: 'Editions, stationery & workspace tools',
    imageUrl: BRAND_IMAGES.booksEssentials,
    accentTone: 'bg-zinc-100 text-zinc-800',
  },
};

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDate(
  ts:
    | { toDate?: () => Date; seconds?: number; nanoseconds?: number }
    | string
    | number
    | null
    | undefined,
): string {
  if (!ts) return 'Just now';
  let date: Date | null = null;
  if (typeof ts === 'number' || typeof ts === 'string') {
    date = new Date(ts);
  } else if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else if (typeof ts.seconds === 'number') {
    date = new Date(ts.seconds * 1000);
  }
  if (!date || Number.isNaN(date.getTime())) return 'Just now';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function sanitizeString(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export const MAX_PRODUCT_GALLERY_IMAGES = 5;

export function isSupportedProductImageInput(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^blob:/i.test(trimmed) || /^javascript:/i.test(trimmed)) return false;
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(trimmed)) return true;
  if (trimmed.startsWith('/')) return true;
  return /^https?:\/\/.+/i.test(trimmed);
}

function collectImageStrings(value: unknown, out: string[]): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectImageStrings(item, out);
    }
    return;
  }
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  if (!trimmed) return;
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) {
            out.push(item.trim());
          }
        }
        return;
      }
    } catch {
      // Treat as literal string if not valid JSON
    }
  }
  out.push(trimmed);
}

export function parseProductImages(
  imageUrl?: string | null,
  extraImages?: unknown,
): string[] {
  const collected: string[] = [];
  collectImageStrings(imageUrl, collected);
  collectImageStrings(extraImages, collected);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of collected) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function getPrimaryProductImage(
  imageUrl?: string | null,
  extraImages?: unknown,
): string {
  return parseProductImages(imageUrl, extraImages)[0] || '';
}

export function serializeProductImages(images: string[]): string {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of images) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
    if (cleaned.length >= MAX_PRODUCT_GALLERY_IMAGES) break;
  }
  if (cleaned.length === 0) return '';
  if (cleaned.length === 1) return cleaned[0];
  return JSON.stringify(cleaned);
}

/**
 * Compresses an uploaded image file client-side to fit within Firestore document limits.
 */
export async function compressProductPhotoFile(
  file: File,
  maxDataUrlLength: number = FIELD_LIMITS.imageUrlMax,
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the selected image.'));
    image.src = dataUrl;
  });

  const dimensionSteps =
    maxDataUrlLength < 90000
      ? [
          { maxWidth: 720, maxHeight: 540, qualities: [0.78, 0.64, 0.5] },
          { maxWidth: 520, maxHeight: 390, qualities: [0.68, 0.52, 0.4] },
        ]
      : [
          { maxWidth: 900, maxHeight: 675, qualities: [0.84, 0.72, 0.58] },
          { maxWidth: 640, maxHeight: 480, qualities: [0.7, 0.56, 0.42] },
        ];

  for (const step of dimensionSteps) {
    const scale = Math.min(1, step.maxWidth / img.width, step.maxHeight / img.height);
    const targetWidth = Math.max(1, Math.round(img.width * scale));
    const targetHeight = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    for (const quality of step.qualities) {
      const compressed = canvas.toDataURL('image/jpeg', quality);
      if (compressed.length <= maxDataUrlLength) {
        return compressed;
      }
    }
  }

  throw new Error(
    'Image is still too large after compression. Please choose a smaller photo or use an https:// image URL.',
  );
}
