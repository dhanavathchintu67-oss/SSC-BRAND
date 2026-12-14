import { formatCurrency, getPrimaryProductImage } from './assets';
import type { Product } from '../types/marketplace';
import { VALID_ID_REGEX } from '../types/marketplace';

const DEFAULT_TITLE = 'SSC BRAND — Shop Smart. Shop SSC.';
const DEFAULT_DESCRIPTION =
  'Shop Smart. Shop SSC. Multi-vendor e-commerce marketplace with Buyer, Seller, and Admin accounts powered by Firebase.';

export function slugifyProductTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'product';
}

export function buildProductPath(product: Pick<Product, 'id' | 'title'>): string {
  const slug = slugifyProductTitle(product.title);
  return `/product/${encodeURIComponent(product.id)}/${slug}`;
}

export function buildProductUrl(
  product: Pick<Product, 'id' | 'title'>,
  originOverride?: string,
): string {
  const origin =
    originOverride ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  return `${origin}${buildProductPath(product)}`;
}

export function parseProductIdFromLocation(pathname: string, search: string): string | null {
  const pathMatch = /^\/product\/([^/]+)(?:\/[^/]*)?\/?$/i.exec(pathname.trim());
  if (pathMatch) {
    const candidate = decodeURIComponent(pathMatch[1]).trim();
    if (candidate.length <= 128 && VALID_ID_REGEX.test(candidate)) {
      return candidate;
    }
  }

  const params = new URLSearchParams(search);
  const queryProduct = params.get('product')?.trim();
  if (queryProduct && queryProduct.length <= 128 && VALID_ID_REGEX.test(queryProduct)) {
    return queryProduct;
  }

  return null;
}

export function buildProductSharePayload(product: Product, originOverride?: string) {
  const url = buildProductUrl(product, originOverride);
  const priceText = formatCurrency(product.price);
  const cleanDescription = product.description.replace(/\s+/g, ' ').trim();
  const shortDescription =
    cleanDescription.length > 140
      ? `${cleanDescription.slice(0, 137)}...`
      : cleanDescription;

  const title = `${product.title} (${priceText}) — SSC BRAND`;
  const text = `${product.title} — ${priceText}\n${shortDescription}`;
  const fullCaption = `${product.title}\nPrice: ${priceText}\n${shortDescription}\n\nShop on SSC BRAND:\n${url}`;

  return {
    url,
    title,
    priceText,
    shortDescription,
    text,
    fullCaption,
    whatsappUrl: `https://wa.me/?text=${encodeURIComponent(fullCaption)}`,
    facebookUrl: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}&quote=${encodeURIComponent(`${product.title} (${priceText}) — ${shortDescription}`)}`,
  };
}

function upsertMetaTag(
  attrName: 'name' | 'property',
  attrValue: string,
  content: string,
): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>(
    `meta[${attrName}="${attrValue}"]`,
  );
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function upsertProductJsonLd(data: Record<string, unknown> | null): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('ssc-product-jsonld');
  if (!data) {
    existing?.remove();
    return;
  }
  let script = existing as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = 'ssc-product-jsonld';
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

function resolveAbsoluteImageUrl(product: Product): string {
  if (typeof window === 'undefined') return '';
  const origin = window.location.origin;
  const primaryImage = getPrimaryProductImage(product.imageUrl);
  if (!primaryImage) {
    return `${origin}/src/assets/images/hero_ssc_flagship_1796391851797.jpg`;
  }
  if (primaryImage.startsWith('data:image/')) {
    return `${origin}/api/products/${encodeURIComponent(product.id)}/og-image`;
  }
  if (primaryImage.startsWith('/')) {
    return `${origin}${primaryImage}`;
  }
  return primaryImage;
}

export function applyProductSeoMetadata(product: Product | null): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  if (!product) {
    document.title = DEFAULT_TITLE;
    upsertMetaTag('name', 'description', DEFAULT_DESCRIPTION);
    upsertMetaTag('property', 'og:type', 'website');
    upsertMetaTag('property', 'og:site_name', 'SSC BRAND');
    upsertMetaTag('property', 'og:title', DEFAULT_TITLE);
    upsertMetaTag('property', 'og:description', DEFAULT_DESCRIPTION);
    upsertMetaTag('property', 'og:url', `${window.location.origin}/`);
    upsertMetaTag(
      'property',
      'og:image',
      `${window.location.origin}/src/assets/images/hero_ssc_flagship_1796391851797.jpg`,
    );
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', DEFAULT_TITLE);
    upsertMetaTag('name', 'twitter:description', DEFAULT_DESCRIPTION);
    upsertMetaTag(
      'name',
      'twitter:image',
      `${window.location.origin}/src/assets/images/hero_ssc_flagship_1796391851797.jpg`,
    );
    upsertCanonicalLink(`${window.location.origin}/`);
    upsertProductJsonLd(null);
    return;
  }

  const priceText = formatCurrency(product.price);
  const title = `${product.title} (${priceText}) | SSC BRAND`;
  const rawDesc = product.description.replace(/\s+/g, ' ').trim();
  const description = `${priceText} · ${rawDesc}`.slice(0, 160);
  const url = buildProductUrl(product);
  const imageUrl = resolveAbsoluteImageUrl(product);

  document.title = title;
  upsertMetaTag('name', 'description', description);
  upsertMetaTag('property', 'og:type', 'product');
  upsertMetaTag('property', 'og:site_name', 'SSC BRAND');
  upsertMetaTag('property', 'og:title', title);
  upsertMetaTag('property', 'og:description', description);
  upsertMetaTag('property', 'og:url', url);
  upsertMetaTag('property', 'og:image', imageUrl);
  upsertMetaTag('property', 'product:price:amount', String(product.price));
  upsertMetaTag('property', 'product:price:currency', 'INR');
  upsertMetaTag('name', 'twitter:card', 'summary_large_image');
  upsertMetaTag('name', 'twitter:title', title);
  upsertMetaTag('name', 'twitter:description', description);
  upsertMetaTag('name', 'twitter:image', imageUrl);
  upsertCanonicalLink(url);

  upsertProductJsonLd({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    description: rawDesc,
    image: imageUrl,
    brand: {
      '@type': 'Brand',
      name: product.brand,
    },
    sku: product.id,
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'INR',
      price: product.price,
      availability:
        product.stock > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
    },
  });
}
