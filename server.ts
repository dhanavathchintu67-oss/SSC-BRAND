import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
  idToken: string;
}

interface AuthedRequest extends Request {
  authUser?: AuthenticatedUser;
  rawBody?: string;
}

interface CashfreeOrderResponse {
  cf_order_id?: string | number;
  order_id: string;
  order_amount: number;
  order_currency: string;
  order_status: string;
  payment_session_id?: string;
  message?: string;
}

interface CashfreePaymentRecord {
  cf_payment_id?: string | number;
  order_id?: string;
  payment_status?: string;
  payment_amount?: number;
  payment_currency?: string;
  payment_group?: string;
  payment_message?: string;
  payment_time?: string;
  error_details?: {
    error_description?: string;
    error_reason?: string;
  } | null;
}

interface VerifiedWebhookEntry {
  orderId: string;
  eventType: string;
  cfPaymentId?: string;
  paymentGroup?: string;
  orderStatus?: string;
  paymentStatus?: string;
  amount?: number;
  receivedAt: number;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const CASHFREE_API_VERSION = '2025-01-01';
const BOOTSTRAP_ADMIN_EMAIL = 'dhanavathchintu67@gmail.com';
const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000;
const ADMIN_MAX_FAILED_ATTEMPTS = 5;
const ADMIN_LOCKOUT_MS = 15 * 60 * 1000;

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(configPath, 'utf-8'),
) as FirebaseAppletConfig;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const ADMIN_SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function getEnvAdminPassword(): string {
  return process.env.ADMIN_PASSWORD?.trim() || '';
}

const RAW_CASHFREE_ENV = process.env.CASHFREE_ENV?.trim().toLowerCase() || '';
const IS_CASHFREE_PRODUCTION_ENV = RAW_CASHFREE_ENV === 'production';
const CASHFREE_ENV: 'production' | 'sandbox' | 'unconfigured' =
  RAW_CASHFREE_ENV === 'production'
    ? 'production'
    : RAW_CASHFREE_ENV === 'sandbox'
      ? 'sandbox'
      : 'unconfigured';

// Production-only credentials (Sandbox secrets remain preserved in storage but are never used)
const PROD_APP_ID = process.env.CASHFREE_PRODUCTION_APP_ID?.trim() || '';
const PROD_SECRET_KEY = process.env.CASHFREE_PRODUCTION_SECRET_KEY?.trim() || '';
const SANDBOX_APP_ID = process.env.CASHFREE_SANDBOX_APP_ID?.trim() || '';
const SANDBOX_SECRET_KEY = process.env.CASHFREE_SANDBOX_SECRET_KEY?.trim() || '';
const LEGACY_APP_ID = process.env.CASHFREE_APP_ID?.trim() || '';
const LEGACY_SECRET_KEY = process.env.CASHFREE_SECRET_KEY?.trim() || '';

const CASHFREE_APP_ID = IS_CASHFREE_PRODUCTION_ENV ? PROD_APP_ID : '';
const CASHFREE_SECRET_KEY = IS_CASHFREE_PRODUCTION_ENV ? PROD_SECRET_KEY : '';
const CASHFREE_BASE_URL = 'https://api.cashfree.com/pg';
const SESSION_CACHE_TTL_MS = 10 * 60 * 1000;
const CASHFREE_WEBHOOK_MAX_AGE_MS = 15 * 60 * 1000;

function isCashfreeConfigured(): boolean {
  return Boolean(IS_CASHFREE_PRODUCTION_ENV && CASHFREE_APP_ID && CASHFREE_SECRET_KEY);
}

function looksLikeSandboxCredentials(appId: string, secretKey: string): boolean {
  const upperAppId = appId.toUpperCase();
  return (
    secretKey.startsWith('cfsk_ma_test_') ||
    secretKey.startsWith('cfsk_ma_sandbox_') ||
    upperAppId.startsWith('TEST') ||
    upperAppId.includes('SANDBOX')
  );
}

function getCashfreeEnvironmentMismatchError(): string | null {
  if (!IS_CASHFREE_PRODUCTION_ENV) {
    return RAW_CASHFREE_ENV === 'sandbox'
      ? 'Cashfree Sandbox checkout is disabled. Update CASHFREE_ENV=production in Google AI Studio Settings → Secrets to activate Live Production payments.'
      : `Cashfree Live Production requires CASHFREE_ENV=production (current value: "${RAW_CASHFREE_ENV || 'unset'}").`;
  }

  if (!PROD_APP_ID || !PROD_SECRET_KEY) {
    return 'Cashfree Production credentials are missing. Set CASHFREE_PRODUCTION_APP_ID and CASHFREE_PRODUCTION_SECRET_KEY in server secrets.';
  }
  if (looksLikeSandboxCredentials(PROD_APP_ID, PROD_SECRET_KEY)) {
    return 'Sandbox Cashfree credentials cannot be used in Production. Provide live Cashfree Production credentials.';
  }
  if (
    (SANDBOX_APP_ID && PROD_APP_ID === SANDBOX_APP_ID) ||
    (SANDBOX_SECRET_KEY && PROD_SECRET_KEY === SANDBOX_SECRET_KEY) ||
    (LEGACY_SECRET_KEY &&
      LEGACY_SECRET_KEY.startsWith('cfsk_ma_test_') &&
      PROD_SECRET_KEY === LEGACY_SECRET_KEY) ||
    (LEGACY_APP_ID &&
      (LEGACY_APP_ID.toUpperCase().startsWith('TEST') ||
        LEGACY_APP_ID.toUpperCase().includes('SANDBOX')) &&
      PROD_APP_ID === LEGACY_APP_ID)
  ) {
    return 'Production secrets must not reuse Sandbox credentials. Replace with live Cashfree Production credentials.';
  }
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (
    configuredAppUrl &&
    !configuredAppUrl.includes('MY_APP_URL') &&
    !configuredAppUrl.toLowerCase().startsWith('https://')
  ) {
    return 'Cashfree Production requires an HTTPS APP_URL.';
  }
  return null;
}

function getCashfreeConfigurationError(): string | null {
  const mismatch = getCashfreeEnvironmentMismatchError();
  if (mismatch) return mismatch;
  if (!isCashfreeConfigured()) {
    return 'Cashfree Live Production is not configured. Set CASHFREE_ENV=production, CASHFREE_PRODUCTION_APP_ID, and CASHFREE_PRODUCTION_SECRET_KEY in server secrets.';
  }
  return null;
}

// In-memory idempotency & concurrency guards
const sessionCache = new Map<
  string,
  {
    uid: string;
    cfOrderId: string;
    paymentSessionId: string;
    orderAmount: number;
    environment: 'production';
    createdAt: number;
  }
>();
const inFlightSessions = new Map<string, Promise<unknown>>();
const inFlightVerifications = new Map<string, Promise<unknown>>();
const processedWebhookKeys = new Set<string>();
const verifiedWebhookStore = new Map<string, VerifiedWebhookEntry>();

function getAppBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured) && !configured.includes('MY_APP_URL')) {
    return configured.replace(/\/+$/, '');
  }
  const protoHeader = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = protoHeader === 'https' || protoHeader === 'http' ? protoHeader : req.protocol;
  const hostHeader = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const host = hostHeader || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function normalizePhoneForCashfree(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return '9999999999';
}

function getFirestoreBaseUrl(): string {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

function fullDocName(relPath: string): string {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${relPath}`;
}

function decodeFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] })?.values || [];
    return arr.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields =
      (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(docJson: {
  fields?: Record<string, Record<string, unknown>>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function firestoreGetDoc(
  relPath: string,
  idToken: string,
): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${getFirestoreBaseUrl()}/${relPath}`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore read failed (${res.status}): ${text}`);
  }
  const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  return decodeFirestoreDoc(json);
}

const PUBLIC_DOC_CACHE_TTL_MS = 15 * 60 * 1000;
const PUBLIC_DOC_CACHE_MAX_ENTRIES = 200;
const publicDocCache = new Map<
  string,
  { data: Record<string, unknown> | null; cachedAt: number }
>();

function setPublicDocCache(relPath: string, data: Record<string, unknown> | null, now: number): void {
  if (publicDocCache.size >= PUBLIC_DOC_CACHE_MAX_ENTRIES && !publicDocCache.has(relPath)) {
    const oldestKey = publicDocCache.keys().next().value;
    if (oldestKey) publicDocCache.delete(oldestKey);
  }
  publicDocCache.set(relPath, { data, cachedAt: now });
}

async function firestoreGetPublicDoc(relPath: string): Promise<Record<string, unknown> | null> {
  const now = Date.now();
  const cached = publicDocCache.get(relPath);
  if (cached && now - cached.cachedAt < PUBLIC_DOC_CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const res = await fetch(`${getFirestoreBaseUrl()}/${relPath}`);
    if (res.status === 404) {
      setPublicDocCache(relPath, null, now);
      return null;
    }
    if (!res.ok) {
      return cached ? cached.data : null;
    }
    const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const decoded = decodeFirestoreDoc(json);
    setPublicDocCache(relPath, decoded, now);
    return decoded;
  } catch {
    return cached ? cached.data : null;
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyProductTitleServer(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'product';
}

function formatInrServer(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function extractPrimaryProductImageServer(rawImageUrl: unknown): string {
  if (typeof rawImageUrl !== 'string') return '';
  const trimmed = rawImageUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        const first = parsed.find((item) => typeof item === 'string' && item.trim().length > 0);
        return typeof first === 'string' ? first.trim() : '';
      }
    } catch {
      // Fall back to raw string
    }
  }
  return trimmed;
}

function resolveProductOgImageUrl(productId: string, imageUrl: string, baseUrl: string): string {
  const primary = extractPrimaryProductImageServer(imageUrl);
  if (!primary) {
    return `${baseUrl}/src/assets/images/hero_ssc_flagship_1796391851797.jpg`;
  }
  if (primary.startsWith('data:image/')) {
    return `${baseUrl}/api/products/${encodeURIComponent(productId)}/og-image`;
  }
  if (primary.startsWith('/')) {
    return `${baseUrl}${primary}`;
  }
  if (/^https?:\/\//i.test(primary)) {
    return primary;
  }
  return `${baseUrl}/src/assets/images/hero_ssc_flagship_1796391851797.jpg`;
}

function injectProductSeoHead(
  templateHtml: string,
  product: Record<string, unknown>,
  baseUrl: string,
): string {
  const productId = String(product.id || '');
  const titleRaw = String(product.title || 'SSC BRAND Product');
  const brandRaw = String(product.brand || 'SSC BRAND');
  const priceNum = Number(product.price || 0);
  const stockNum = Number(product.stock || 0);
  const priceText = formatInrServer(priceNum);
  const rawDesc = String(product.description || 'Shop Smart. Shop SSC.')
    .replace(/\s+/g, ' ')
    .trim();
  const shortDesc = `${priceText} · ${rawDesc}`.slice(0, 160);
  const pageTitle = `${titleRaw} (${priceText}) | SSC BRAND`;
  const canonicalUrl = `${baseUrl}/product/${encodeURIComponent(productId)}/${slugifyProductTitleServer(titleRaw)}`;
  const ogImageUrl = resolveProductOgImageUrl(
    productId,
    String(product.imageUrl || ''),
    baseUrl,
  );

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: titleRaw,
    description: rawDesc,
    image: ogImageUrl,
    brand: {
      '@type': 'Brand',
      name: brandRaw,
    },
    sku: productId,
    offers: {
      '@type': 'Offer',
      url: canonicalUrl,
      priceCurrency: 'INR',
      price: priceNum,
      availability:
        stockNum > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
    },
  }).replace(/</g, '\\u003c');

  const metaTags = [
    `<title>${escapeHtmlAttr(pageTitle)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(shortDesc)}" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="SSC BRAND" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(shortDesc)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(titleRaw)}" />`,
    `<meta property="product:price:amount" content="${escapeHtmlAttr(String(priceNum))}" />`,
    `<meta property="product:price:currency" content="INR" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(shortDesc)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<script id="ssc-product-jsonld" type="application/ld+json">${jsonLd}</script>`,
  ].join('\n    ');

  const stripped = templateHtml
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, '');

  return stripped.replace('</head>', `    ${metaTags}\n  </head>`);
}

async function firestoreCommitWrites(
  writes: Record<string, unknown>[],
  idToken: string,
): Promise<void> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore commit failed (${res.status}): ${text}`);
  }
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
    return;
  }
  const idToken = match[1].trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'A verified email account is required for payments.' });
      return;
    }
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email || '',
      name: (decoded.name as string | undefined) || decoded.email?.split('@')[0] || 'SSC Customer',
      idToken,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
}

// --- Admin Authentication Helpers (scrypt + HMAC-SHA256 Sessions + Rate Limiting) ---

interface AdminSessionPayload {
  uid: string;
  email: string;
  sv: number;
  iat: number;
  exp: number;
  jti: string;
}

const revokedAdminJtis = new Set<string>();
const adminFailedAttempts = new Map<string, { count: number; lockedUntil: number }>();

function hashAdminPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `${salt}:${derived}`;
}

function verifyAdminPasswordHash(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(expectedHex)) {
    return false;
  }
  const derived = crypto.scryptSync(plainPassword, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyPlaintextConstantTime(submitted: string, expected: string): boolean {
  const hashA = crypto.createHash('sha256').update(submitted).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function issueAdminSessionToken(
  uid: string,
  email: string,
  sessionVersion: number,
): { adminToken: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + ADMIN_SESSION_TTL_MS;
  const payload: AdminSessionPayload = {
    uid,
    email,
    sv: sessionVersion,
    iat: now,
    exp: expiresAt,
    jti: crypto.randomUUID(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return {
    adminToken: `${payloadB64}.${sigB64}`,
    expiresAt,
  };
}

function verifyAdminSessionToken(
  token: string | undefined,
  expectedUid: string,
  minSessionVersion: number,
): AdminSessionPayload | null {
  if (!token) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as AdminSessionPayload;
    if (
      !payload ||
      payload.uid !== expectedUid ||
      typeof payload.exp !== 'number' ||
      payload.exp <= Date.now() ||
      typeof payload.sv !== 'number' ||
      payload.sv < minSessionVersion ||
      !payload.jti ||
      revokedAdminJtis.has(payload.jti)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function extractAdminSessionToken(req: Request): string | undefined {
  const header = req.headers['x-admin-session'];
  if (typeof header !== 'string') return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : header.trim();
}

async function requireAdminIdentity(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const isBootstrap = authUser.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  if (isBootstrap) {
    next();
    return;
  }
  try {
    const adminDoc = await firestoreGetDoc(`admins/${authUser.uid}`, authUser.idToken);
    if (adminDoc && adminDoc.uid === authUser.uid) {
      next();
      return;
    }
  } catch {
    // Non-admin callers are denied cleanly below
  }
  res.status(403).json({
    error: 'Access denied. Buyers and Sellers cannot access the Admin Dashboard.',
  });
}

async function callCashfreeApi<T>(
  endpoint: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {},
): Promise<{ status: number; ok: boolean; data: T }> {
  const mismatchError = getCashfreeEnvironmentMismatchError();
  if (mismatchError) {
    throw new Error(mismatchError);
  }

  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const headers: Record<string, string> = {
    'x-client-id': CASHFREE_APP_ID,
    'x-client-secret': CASHFREE_SECRET_KEY,
    'x-api-version': CASHFREE_API_VERSION,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (options.idempotencyKey) {
    headers['x-idempotency-key'] = options.idempotencyKey;
  }
  const res = await fetch(`${CASHFREE_BASE_URL}${normalizedEndpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let data: T;
  try {
    data = (rawText ? JSON.parse(rawText) : {}) as T;
  } catch {
    data = { message: rawText || res.statusText } as unknown as T;
  }
  return { status: res.status, ok: res.ok, data };
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

function isValidWebhookTimestamp(timestampHeader: string | undefined): boolean {
  if (!timestampHeader) return false;
  const trimmed = timestampHeader.trim();
  if (!/^\d{10,16}$/.test(trimmed)) return false;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) return false;
  const timestampMs = trimmed.length <= 10 ? numeric * 1000 : numeric;
  return Math.abs(Date.now() - timestampMs) <= CASHFREE_WEBHOOK_MAX_AGE_MS;
}

function toPaise(amount: unknown): number {
  const num = Number(amount);
  return Number.isFinite(num) ? Math.round(num * 100) : NaN;
}

function verifyCashfreeWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  timestampHeader: string | undefined,
): boolean {
  if (!CASHFREE_SECRET_KEY || !signatureHeader || !timestampHeader || !rawBody) {
    return false;
  }
  const signedPayload = `${timestampHeader.trim()}${rawBody}`;
  const expectedBase64 = crypto
    .createHmac('sha256', CASHFREE_SECRET_KEY)
    .update(signedPayload)
    .digest('base64');

  const expectedBuf = Buffer.from(expectedBase64, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

function sortCashfreePaymentsNewestFirst(
  payments: CashfreePaymentRecord[],
): CashfreePaymentRecord[] {
  return [...payments].sort((a, b) => {
    const tA = a.payment_time ? Date.parse(a.payment_time) : 0;
    const tB = b.payment_time ? Date.parse(b.payment_time) : 0;
    if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
      return tB - tA;
    }
    const idA = Number(a.cf_payment_id || 0);
    const idB = Number(b.cf_payment_id || 0);
    return idB - idA;
  });
}

function verifyCashfreeSuccessCriteria(params: {
  orderId: string;
  expectedAmount: number;
  storedCfOrderId?: string;
  cfOrder: CashfreeOrderResponse;
  payments: CashfreePaymentRecord[];
}):
  | {
      verified: true;
      cfOrderId: string;
      cfPaymentId: string;
      paymentGroup: string;
    }
  | {
      verified: false;
      mismatchError?: string;
    } {
  const { orderId, expectedAmount, storedCfOrderId, cfOrder, payments } = params;

  if (cfOrder.order_status !== 'PAID') {
    return { verified: false };
  }

  if (cfOrder.order_id !== orderId) {
    return {
      verified: false,
      mismatchError: 'Cashfree order ID does not match this SSC BRAND order.',
    };
  }

  const returnedCfOrderId = cfOrder.cf_order_id ? String(cfOrder.cf_order_id) : '';
  if (storedCfOrderId && returnedCfOrderId && storedCfOrderId !== returnedCfOrderId) {
    return {
      verified: false,
      mismatchError: 'Cashfree gateway reference ID does not match the created session.',
    };
  }

  const expectedPaise = toPaise(expectedAmount);
  if (!Number.isFinite(expectedPaise) || toPaise(cfOrder.order_amount) !== expectedPaise) {
    return {
      verified: false,
      mismatchError: 'Verified Cashfree order amount does not match the order total.',
    };
  }

  if (String(cfOrder.order_currency || '').toUpperCase() !== 'INR') {
    return {
      verified: false,
      mismatchError: 'Verified Cashfree order currency is not INR.',
    };
  }

  const orderedPayments = sortCashfreePaymentsNewestFirst(payments);
  const successPayment = orderedPayments.find(
    (p) =>
      p.payment_status === 'SUCCESS' &&
      Boolean(p.cf_payment_id) &&
      (!p.order_id || p.order_id === orderId) &&
      toPaise(p.payment_amount) === expectedPaise &&
      (!p.payment_currency || String(p.payment_currency).toUpperCase() === 'INR'),
  );

  if (!successPayment) {
    const anySuccess = orderedPayments.find((p) => p.payment_status === 'SUCCESS');
    return {
      verified: false,
      mismatchError: anySuccess
        ? 'Cashfree payment record failed amount, currency, or order ID verification.'
        : 'Cashfree order is marked PAID but no verified SUCCESS payment record was returned.',
    };
  }

  return {
    verified: true,
    cfOrderId: returnedCfOrderId || orderId,
    cfPaymentId: String(successPayment.cf_payment_id),
    paymentGroup: successPayment.payment_group || 'online',
  };
}

function mapCashfreePaymentOutcome(params: {
  orderId: string;
  expectedAmount: number;
  storedCfOrderId?: string;
  cfOrder: CashfreeOrderResponse;
  payments: CashfreePaymentRecord[];
}): {
  outcome: 'SUCCESS' | 'PENDING' | 'FAILED' | 'USER_DROPPED' | 'CANCELLED';
  cfOrderId?: string;
  cfPaymentId?: string;
  paymentGroup?: string;
  reason?: string;
  mismatchError?: string;
} {
  const { orderId, expectedAmount, storedCfOrderId, cfOrder, payments } = params;
  const orderedPayments = sortCashfreePaymentsNewestFirst(payments);

  if (cfOrder.order_status === 'PAID') {
    const check = verifyCashfreeSuccessCriteria({
      orderId,
      expectedAmount,
      storedCfOrderId,
      cfOrder,
      payments: orderedPayments,
    });
    if (check.verified) {
      return {
        outcome: 'SUCCESS',
        cfOrderId: check.cfOrderId,
        cfPaymentId: check.cfPaymentId,
        paymentGroup: check.paymentGroup,
      };
    }
    return {
      outcome: 'FAILED',
      mismatchError: check.mismatchError,
      reason: check.mismatchError || 'Payment verification checks failed.',
    };
  }

  const latest = orderedPayments[0];
  if (latest?.payment_status === 'PENDING') {
    return {
      outcome: 'PENDING',
      cfPaymentId: latest.cf_payment_id ? String(latest.cf_payment_id) : undefined,
      paymentGroup: latest.payment_group,
      reason: 'Bank or UPI settlement is still pending verification.',
    };
  }

  if (latest?.payment_status === 'FAILED') {
    return {
      outcome: 'FAILED',
      cfPaymentId: latest.cf_payment_id ? String(latest.cf_payment_id) : undefined,
      paymentGroup: latest.payment_group,
      reason:
        latest.error_details?.error_description ||
        latest.payment_message ||
        'Payment declined by bank or payment provider.',
    };
  }

  if (latest?.payment_status === 'USER_DROPPED') {
    if (cfOrder.order_status === 'TERMINATED' || cfOrder.order_status === 'EXPIRED') {
      return {
        outcome: 'CANCELLED',
        cfPaymentId: latest.cf_payment_id ? String(latest.cf_payment_id) : undefined,
        reason: 'Payment session expired or was terminated after checkout was closed.',
      };
    }
    return {
      outcome: 'USER_DROPPED',
      cfPaymentId: latest.cf_payment_id ? String(latest.cf_payment_id) : undefined,
      paymentGroup: latest.payment_group,
      reason: 'Checkout was closed before completing payment. No money was deducted.',
    };
  }

  if (
    latest?.payment_status === 'CANCELLED' ||
    cfOrder.order_status === 'TERMINATED' ||
    cfOrder.order_status === 'EXPIRED'
  ) {
    return {
      outcome: 'CANCELLED',
      cfPaymentId: latest?.cf_payment_id ? String(latest.cf_payment_id) : undefined,
      reason: 'Payment was cancelled or the session expired before completion.',
    };
  }

  return {
    outcome: 'PENDING',
    reason: 'Awaiting payment completion in Cashfree Checkout.',
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf.toString('utf8');
      },
    }),
  );

  // Safe public configuration check (never exposes App ID or Secret Key)
  app.get('/api/payments/cashfree/config', (_req: Request, res: Response) => {
    const configError = getCashfreeConfigurationError();
    res.json({
      configured: !configError,
      environment: CASHFREE_ENV,
      apiVersion: CASHFREE_API_VERSION,
      configError: configError || undefined,
      supportedMethods: ['UPI', 'DEBIT_CARD', 'CREDIT_CARD', 'NET_BANKING'],
    });
  });

  // Create Cashfree Payment Session
  app.post(
    '/api/payments/cashfree/create-session',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const configError = getCashfreeConfigurationError();
      if (configError) {
        res.status(503).json({ error: configError });
        return;
      }

      const authUser = req.authUser!;
      const body = (req.body || {}) as {
        orderId?: unknown;
        idempotencyKey?: unknown;
        customerPhone?: unknown;
      };

      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      const idempotencyKey =
        typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim().slice(0, 64) : orderId;
      const customerPhone =
        typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';

      if (!VALID_ID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'Invalid orderId format.' });
        return;
      }

      const cached = sessionCache.get(orderId);
      if (
        cached &&
        cached.uid === authUser.uid &&
        cached.environment === 'production' &&
        Date.now() - cached.createdAt < SESSION_CACHE_TTL_MS
      ) {
        res.json({
          orderId,
          cfOrderId: cached.cfOrderId,
          paymentSessionId: cached.paymentSessionId,
          orderAmount: cached.orderAmount,
          currency: 'INR',
          environment: 'production',
        });
        return;
      }

      if (inFlightSessions.has(orderId)) {
        try {
          const result = await inFlightSessions.get(orderId);
          res.json(result);
        } catch (err) {
          res.status(500).json({
            error: err instanceof Error ? err.message : 'Unable to create payment session.',
          });
        }
        return;
      }

      const work = (async () => {
        const order = await firestoreGetDoc(`orders/${orderId}`, authUser.idToken);
        if (!order) {
          throw new Error('Order record not found.');
        }
        if (order.buyerId !== authUser.uid) {
          throw new Error('Unauthorized order access.');
        }
        if (order.status === 'placed' && order.paymentStatus === 'paid') {
          throw new Error('Order is already paid.');
        }
        if (order.status !== 'awaiting_payment' && order.status !== 'payment_failed') {
          throw new Error(`Order cannot accept payment in state "${String(order.status)}".`);
        }

        const orderItems = Array.isArray(order.items)
          ? (order.items as { productId: string; quantity: number; price: number }[])
          : [];
        if (orderItems.length === 0 || orderItems.length > 20) {
          throw new Error('Order contains invalid items.');
        }

        // Recompute authoritative order amount directly from Firestore product catalog
        let serverSubtotal = 0;
        for (const item of orderItems) {
          if (!VALID_ID_REGEX.test(String(item.productId || ''))) {
            throw new Error('Invalid product reference in order.');
          }
          const prod = await firestoreGetDoc(`products/${item.productId}`, authUser.idToken);
          if (!prod) {
            throw new Error('One or more products in this order are no longer available.');
          }
          const qty = Number(item.quantity);
          const catalogPrice = Number(prod.price);
          const availableStock = Number(prod.stock);
          if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
            throw new Error('Invalid item quantity in order.');
          }
          if (availableStock < qty) {
            throw new Error(`Insufficient stock for ${String(prod.title || item.productId)}.`);
          }
          serverSubtotal += catalogPrice * qty;
        }

        const serverShippingFee = serverSubtotal >= 999 ? 0 : 79;
        const serverTotalAmount = serverSubtotal + serverShippingFee;
        if (Number(order.totalAmount) !== serverTotalAmount) {
          throw new Error('Order total mismatch detected. Please recreate checkout.');
        }

        // Check if order already exists in Cashfree (idempotency across server restarts)
        const existingCf = await callCashfreeApi<CashfreeOrderResponse>(`/orders/${orderId}`);
        if (existingCf.ok && existingCf.data) {
          if (existingCf.data.order_status === 'PAID') {
            return {
              alreadyPaid: true,
              orderId,
              cfOrderId: String(existingCf.data.cf_order_id || order.cfOrderId || orderId),
              paymentSessionId: existingCf.data.payment_session_id || '',
              orderAmount: serverTotalAmount,
              currency: 'INR',
              environment: 'production' as const,
            };
          }
          if (
            existingCf.data.order_status === 'EXPIRED' ||
            existingCf.data.order_status === 'TERMINATED'
          ) {
            throw new Error(
              'This Cashfree payment session has expired. Return to checkout to create a fresh payment attempt.',
            );
          }
          if (
            existingCf.data.order_status === 'ACTIVE' &&
            existingCf.data.payment_session_id &&
            existingCf.data.order_id === orderId &&
            toPaise(existingCf.data.order_amount) === toPaise(serverTotalAmount) &&
            String(existingCf.data.order_currency || '').toUpperCase() === 'INR'
          ) {
            const payload = {
              orderId,
              cfOrderId: String(existingCf.data.cf_order_id || orderId),
              paymentSessionId: existingCf.data.payment_session_id,
              orderAmount: serverTotalAmount,
              currency: 'INR',
              environment: 'production' as const,
            };
            sessionCache.set(orderId, {
              uid: authUser.uid,
              cfOrderId: payload.cfOrderId,
              paymentSessionId: payload.paymentSessionId,
              orderAmount: serverTotalAmount,
              environment: 'production',
              createdAt: Date.now(),
            });
            return payload;
          }
        }

        const baseUrl = getAppBaseUrl(req);
        if (!baseUrl.startsWith('https://')) {
          throw new Error(
            'Cashfree Production requires an HTTPS APP_URL for return_url and webhook notify_url.',
          );
        }
        const CASHFREE_NOTIFY_URL = 'https://ssc-brand.ai.studio/api/payments/cashfree/webhook';
        const cfRes = await callCashfreeApi<CashfreeOrderResponse>('/orders', {
          method: 'POST',
          idempotencyKey: idempotencyKey || orderId,
          body: {
            order_id: orderId,
            order_amount: serverTotalAmount,
            order_currency: 'INR',
            customer_details: {
              customer_id: authUser.uid.slice(0, 50),
              customer_name: String(order.buyerName || authUser.name).slice(0, 80),
              customer_email: authUser.email || 'customer@sscbrand.com',
              customer_phone: normalizePhoneForCashfree(customerPhone),
            },
            order_meta: {
              return_url: `${baseUrl}/?cf_order_id={order_id}`,
              notify_url: CASHFREE_NOTIFY_URL,
              payment_methods: 'upi,cc,dc,nb',
            },
            order_note: `SSC BRAND Order ${String(order.orderNumber || orderId)}`,
          },
        });

        if (!cfRes.ok || !cfRes.data.payment_session_id) {
          throw new Error(cfRes.data?.message || 'Cashfree rejected payment session creation.');
        }

        const cfOrderId = String(cfRes.data.cf_order_id || orderId);
        const paymentSessionId = cfRes.data.payment_session_id;

        // Record session metadata on the awaiting_payment order in Firestore
        await firestoreCommitWrites(
          [
            {
              update: {
                name: fullDocName(`orders/${orderId}`),
                fields: {
                  cfOrderId: { stringValue: cfOrderId },
                  cfPaymentSessionId: { stringValue: paymentSessionId },
                  status: { stringValue: 'awaiting_payment' },
                  paymentStatus: { stringValue: 'pending' },
                },
              },
              updateMask: {
                fieldPaths: ['cfOrderId', 'cfPaymentSessionId', 'status', 'paymentStatus'],
              },
              currentDocument: { exists: true },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
          authUser.idToken,
        );

        sessionCache.set(orderId, {
          uid: authUser.uid,
          cfOrderId,
          paymentSessionId,
          orderAmount: serverTotalAmount,
          environment: 'production',
          createdAt: Date.now(),
        });

        return {
          orderId,
          cfOrderId,
          paymentSessionId,
          orderAmount: serverTotalAmount,
          currency: 'INR',
          environment: 'production' as const,
        };
      })();

      inFlightSessions.set(orderId, work);
      try {
        const result = await work;
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to create Cashfree payment session.',
        });
      } finally {
        inFlightSessions.delete(orderId);
      }
    },
  );

  // Server-Side Payment Verification & Atomic Order Fulfillment Activation
  app.post(
    '/api/payments/cashfree/verify',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const configError = getCashfreeConfigurationError();
      if (configError) {
        res.status(503).json({ error: configError });
        return;
      }

      const authUser = req.authUser!;
      const body = (req.body || {}) as { orderId?: unknown };
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';

      if (!VALID_ID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'Invalid orderId.' });
        return;
      }

      if (inFlightVerifications.has(orderId)) {
        try {
          const existing = await inFlightVerifications.get(orderId);
          res.json(existing);
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Verification failed.',
          });
        }
        return;
      }

      const work = (async () => {
        const order = await firestoreGetDoc(`orders/${orderId}`, authUser.idToken);
        if (!order) {
          throw new Error('Order not found.');
        }
        if (order.buyerId !== authUser.uid) {
          throw new Error('Unauthorized order verification attempt.');
        }

        // Prevent duplicate payment processing
        if (order.status === 'placed' || order.paymentStatus === 'paid') {
          return {
            outcome: 'SUCCESS',
            alreadyProcessed: true,
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'placed',
            paymentStatus: 'paid',
            cfOrderId: order.cfOrderId ? String(order.cfOrderId) : undefined,
            cfPaymentId: order.cfPaymentId ? String(order.cfPaymentId) : undefined,
            paymentGroup: order.cfPaymentGroup ? String(order.cfPaymentGroup) : undefined,
            totalAmount: Number(order.totalAmount || 0),
          };
        }

        if (order.status === 'cancelled') {
          return {
            outcome: 'CANCELLED',
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'cancelled',
            paymentStatus: String(order.paymentStatus || 'cancelled'),
            totalAmount: Number(order.totalAmount || 0),
            reason: String(order.cfFailureReason || 'This order was cancelled.'),
          };
        }

        const [cfOrderRes, cfPaymentsRes] = await Promise.all([
          callCashfreeApi<CashfreeOrderResponse>(`/orders/${orderId}`),
          callCashfreeApi<CashfreePaymentRecord[]>(`/orders/${orderId}/payments`),
        ]);

        if (!cfOrderRes.ok || !cfOrderRes.data) {
          throw new Error(cfOrderRes.data?.message || 'Unable to verify order with Cashfree.');
        }

        if (!cfPaymentsRes.ok || !Array.isArray(cfPaymentsRes.data)) {
          throw new Error('Unable to retrieve payment records from Cashfree.');
        }

        const evaluation = mapCashfreePaymentOutcome({
          orderId,
          expectedAmount: Number(order.totalAmount),
          storedCfOrderId: order.cfOrderId ? String(order.cfOrderId) : undefined,
          cfOrder: cfOrderRes.data,
          payments: cfPaymentsRes.data,
        });

        if (evaluation.mismatchError) {
          throw new Error(evaluation.mismatchError);
        }

        if (evaluation.outcome === 'SUCCESS') {
          const verifiedCfOrderId = evaluation.cfOrderId || String(cfOrderRes.data.cf_order_id || orderId);
          const verifiedCfPaymentId = evaluation.cfPaymentId!;
          const verifiedGroup = evaluation.paymentGroup || 'online';

          const orderItems = Array.isArray(order.items)
            ? (order.items as { productId: string; quantity: number }[])
            : [];

          const writes: Record<string, unknown>[] = [
            {
              update: {
                name: fullDocName(`orders/${orderId}`),
                fields: {
                  status: { stringValue: 'placed' },
                  paymentStatus: { stringValue: 'paid' },
                  cfOrderId: {
                    stringValue: verifiedCfOrderId,
                  },
                  cfPaymentId: {
                    stringValue: verifiedCfPaymentId,
                  },
                  cfPaymentGroup: {
                    stringValue: verifiedGroup,
                  },
                },
              },
              updateMask: {
                fieldPaths: [
                  'status',
                  'paymentStatus',
                  'cfOrderId',
                  'cfPaymentId',
                  'cfPaymentGroup',
                ],
              },
              currentDocument: { exists: true },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ];

          for (const item of orderItems) {
            const prod = await firestoreGetDoc(`products/${item.productId}`, authUser.idToken);
            if (prod) {
              const currentStock = Number(prod.stock || 0);
              const nextStock = Math.max(0, currentStock - Number(item.quantity || 1));
              if (nextStock < currentStock) {
                writes.push({
                  update: {
                    name: fullDocName(`products/${item.productId}`),
                    fields: {
                      stock: { integerValue: String(nextStock) },
                    },
                  },
                  updateMask: { fieldPaths: ['stock'] },
                  currentDocument: { exists: true },
                  updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                });
              }
            }
            writes.push({
              delete: fullDocName(`carts/${authUser.uid}/items/${item.productId}`),
            });
          }

          await firestoreCommitWrites(writes, authUser.idToken);
          sessionCache.delete(orderId);

          return {
            outcome: 'SUCCESS',
            alreadyProcessed: false,
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'placed',
            paymentStatus: 'paid',
            cfOrderId: verifiedCfOrderId,
            cfPaymentId: verifiedCfPaymentId,
            paymentGroup: verifiedGroup,
            totalAmount: Number(order.totalAmount || 0),
          };
        }

        if (evaluation.outcome === 'FAILED') {
          await firestoreCommitWrites(
            [
              {
                update: {
                  name: fullDocName(`orders/${orderId}`),
                  fields: {
                    status: { stringValue: 'payment_failed' },
                    paymentStatus: { stringValue: 'failed' },
                    cfFailureReason: {
                      stringValue: (evaluation.reason || 'Payment failed').slice(0, 300),
                    },
                  },
                },
                updateMask: { fieldPaths: ['status', 'paymentStatus', 'cfFailureReason'] },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            authUser.idToken,
          );

          return {
            outcome: 'FAILED',
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'payment_failed',
            paymentStatus: 'failed',
            cfPaymentId: evaluation.cfPaymentId,
            paymentGroup: evaluation.paymentGroup,
            totalAmount: Number(order.totalAmount || 0),
            reason: evaluation.reason,
          };
        }

        if (evaluation.outcome === 'USER_DROPPED') {
          await firestoreCommitWrites(
            [
              {
                update: {
                  name: fullDocName(`orders/${orderId}`),
                  fields: {
                    status: { stringValue: 'awaiting_payment' },
                    paymentStatus: { stringValue: 'pending' },
                    cfFailureReason: {
                      stringValue: (
                        evaluation.reason ||
                        'Checkout was closed before completing payment.'
                      ).slice(0, 300),
                    },
                  },
                },
                updateMask: { fieldPaths: ['status', 'paymentStatus', 'cfFailureReason'] },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            authUser.idToken,
          );

          return {
            outcome: 'USER_DROPPED',
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'awaiting_payment',
            paymentStatus: 'pending',
            cfPaymentId: evaluation.cfPaymentId,
            paymentGroup: evaluation.paymentGroup,
            totalAmount: Number(order.totalAmount || 0),
            reason: evaluation.reason,
          };
        }

        if (evaluation.outcome === 'CANCELLED') {
          await firestoreCommitWrites(
            [
              {
                update: {
                  name: fullDocName(`orders/${orderId}`),
                  fields: {
                    status: { stringValue: 'cancelled' },
                    paymentStatus: { stringValue: 'cancelled' },
                    cfFailureReason: {
                      stringValue: (evaluation.reason || 'Payment cancelled').slice(0, 300),
                    },
                  },
                },
                updateMask: { fieldPaths: ['status', 'paymentStatus', 'cfFailureReason'] },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            authUser.idToken,
          );

          return {
            outcome: 'CANCELLED',
            environment: 'production' as const,
            orderId,
            orderNumber: String(order.orderNumber || orderId),
            orderStatus: 'cancelled',
            paymentStatus: 'cancelled',
            totalAmount: Number(order.totalAmount || 0),
            reason: evaluation.reason,
          };
        }

        return {
          outcome: 'PENDING',
          environment: 'production' as const,
          orderId,
          orderNumber: String(order.orderNumber || orderId),
          orderStatus: 'awaiting_payment',
          paymentStatus: 'pending',
          cfPaymentId: evaluation.cfPaymentId,
          paymentGroup: evaluation.paymentGroup,
          totalAmount: Number(order.totalAmount || 0),
          reason: evaluation.reason,
        };
      })();

      inFlightVerifications.set(orderId, work);
      try {
        const result = await work;
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to verify payment status.',
        });
      } finally {
        inFlightVerifications.delete(orderId);
      }
    },
  );

  // Explicit Buyer Cancellation of Unpaid Order (guards against cancelling paid orders)
  app.post(
    '/api/payments/cashfree/cancel',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      const body = (req.body || {}) as { orderId?: unknown };
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';

      if (!VALID_ID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'Invalid orderId.' });
        return;
      }

      try {
        const order = await firestoreGetDoc(`orders/${orderId}`, authUser.idToken);
        if (!order || order.buyerId !== authUser.uid) {
          res.status(404).json({ error: 'Order not found.' });
          return;
        }
        if (order.status === 'placed' && order.paymentStatus === 'paid') {
          res.status(409).json({ error: 'Order is already paid and placed.' });
          return;
        }

        if (!getCashfreeConfigurationError()) {
          const cfRes = await callCashfreeApi<CashfreeOrderResponse>(`/orders/${orderId}`);
          if (cfRes.ok && cfRes.data?.order_status === 'PAID') {
            res.status(409).json({
              error: 'Payment already succeeded at Cashfree. Please verify payment instead.',
            });
            return;
          }
        }

        if (order.status === 'awaiting_payment' || order.status === 'payment_failed') {
          await firestoreCommitWrites(
            [
              {
                update: {
                  name: fullDocName(`orders/${orderId}`),
                  fields: {
                    status: { stringValue: 'cancelled' },
                    paymentStatus: { stringValue: 'cancelled' },
                    cfFailureReason: { stringValue: 'Cancelled by customer during checkout.' },
                  },
                },
                updateMask: { fieldPaths: ['status', 'paymentStatus', 'cfFailureReason'] },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            authUser.idToken,
          );
        }

        sessionCache.delete(orderId);
        res.json({ cancelled: true, orderId });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Could not cancel unpaid order.',
        });
      }
    },
  );

  // Cashfree Webhook Endpoint with HTTPS, Timestamp Replay & HMAC-SHA256 Signature Verification
  app.post('/api/payments/cashfree/webhook', async (req: AuthedRequest, res: Response) => {
    const configError = getCashfreeConfigurationError();
    if (configError) {
      res.status(503).json({ error: configError });
      return;
    }

    if (CASHFREE_ENV === 'production' && !isHttpsRequest(req)) {
      res.status(403).json({ error: 'HTTPS is required for Cashfree Production webhooks.' });
      return;
    }

    const signature = req.headers['x-webhook-signature'] as string | undefined;
    const timestamp = req.headers['x-webhook-timestamp'] as string | undefined;
    const rawBody = req.rawBody || '';

    if (!isValidWebhookTimestamp(timestamp)) {
      res.status(401).json({ error: 'Invalid or expired Cashfree webhook timestamp.' });
      return;
    }

    if (!verifyCashfreeWebhookSignature(rawBody, signature, timestamp)) {
      res.status(401).json({ error: 'Invalid Cashfree webhook signature.' });
      return;
    }

    const payload = (req.body || {}) as {
      type?: string;
      data?: {
        order?: { order_id?: string; order_amount?: number };
        payment?: {
          cf_payment_id?: string | number;
          payment_status?: string;
          payment_group?: string;
          payment_amount?: number;
        };
      };
    };

    const eventType = payload.type || 'UNKNOWN';
    const orderId = payload.data?.order?.order_id || '';
    const cfPaymentId = payload.data?.payment?.cf_payment_id
      ? String(payload.data.payment.cf_payment_id)
      : '';
    const paymentStatus = payload.data?.payment?.payment_status || '';
    const paymentGroup = payload.data?.payment?.payment_group || '';
    const dedupeKey = `${eventType}:${orderId}:${cfPaymentId}:${paymentStatus}`;

    if (processedWebhookKeys.has(dedupeKey)) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }
    if (processedWebhookKeys.size > 5000) {
      processedWebhookKeys.clear();
    }
    processedWebhookKeys.add(dedupeKey);

    if (orderId && VALID_ID_REGEX.test(orderId)) {
      if (verifiedWebhookStore.size > 2000) {
        verifiedWebhookStore.clear();
      }
      verifiedWebhookStore.set(orderId, {
        orderId,
        eventType,
        cfPaymentId,
        paymentGroup,
        paymentStatus,
        amount: payload.data?.payment?.payment_amount ?? payload.data?.order?.order_amount,
        receivedAt: Date.now(),
      });

      // Attempt Admin SDK update when project has IAM permissions (standard Blaze/user-owned projects)
      try {
        const dbId = firebaseConfig.firestoreDatabaseId;
        const adminDb =
          dbId && dbId !== '(default)'
            ? getAdminFirestore(adminApp, dbId)
            : getAdminFirestore(adminApp);

        const orderRef = adminDb.collection('orders').doc(orderId);
        const snap = await orderRef.get();
        if (snap.exists) {
          const existing = snap.data() as {
            status?: string;
            paymentStatus?: string;
            totalAmount?: number;
            cfOrderId?: string;
          };
          if (
            eventType === 'PAYMENT_SUCCESS_WEBHOOK' &&
            paymentStatus === 'SUCCESS' &&
            existing.status !== 'placed' &&
            existing.paymentStatus !== 'paid' &&
            existing.status !== 'cancelled'
          ) {
            const [cfOrderRes, cfPaymentsRes] = await Promise.all([
              callCashfreeApi<CashfreeOrderResponse>(`/orders/${orderId}`),
              callCashfreeApi<CashfreePaymentRecord[]>(`/orders/${orderId}/payments`),
            ]);
            if (cfOrderRes.ok && cfOrderRes.data && cfPaymentsRes.ok && Array.isArray(cfPaymentsRes.data)) {
              const verified = verifyCashfreeSuccessCriteria({
                orderId,
                expectedAmount: Number(existing.totalAmount || 0),
                storedCfOrderId: existing.cfOrderId,
                cfOrder: cfOrderRes.data,
                payments: cfPaymentsRes.data,
              });
              if (verified.verified) {
                await orderRef.update({
                  status: 'placed',
                  paymentStatus: 'paid',
                  cfOrderId: verified.cfOrderId,
                  cfPaymentId: verified.cfPaymentId,
                  cfPaymentGroup: verified.paymentGroup,
                  updatedAt: new Date(),
                });
              }
            }
          } else if (
            eventType === 'PAYMENT_FAILED_WEBHOOK' &&
            existing.status === 'awaiting_payment'
          ) {
            await orderRef.update({
              status: 'payment_failed',
              paymentStatus: 'failed',
              cfFailureReason: 'Payment failed (webhook notification).',
              updatedAt: new Date(),
            });
          } else if (
            eventType === 'PAYMENT_USER_DROPPED_WEBHOOK' &&
            existing.status === 'awaiting_payment'
          ) {
            await orderRef.update({
              status: 'awaiting_payment',
              paymentStatus: 'pending',
              cfFailureReason: 'Checkout was closed before completing payment (USER_DROPPED).',
              updatedAt: new Date(),
            });
          }
        }
      } catch {
        // Starter Tier projects without IAM verify payment via /api/payments/cashfree/verify
      }
    }

    res.status(200).json({ received: true });
  });

  // --- Secure Admin Authentication Routes ---

  app.get(
    '/api/admin/auth/status',
    requireFirebaseAuth,
    requireAdminIdentity,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      const token = extractAdminSessionToken(req);
      const envPassword = getEnvAdminPassword();

      if (envPassword) {
        const verified = verifyAdminSessionToken(token, authUser.uid, 1);
        res.json({
          mode: 'env',
          configured: true,
          canChangeInUi: false,
          sessionActive: Boolean(verified),
          expiresAt: verified?.exp || null,
        });
        return;
      }

      try {
        const credDoc = await firestoreGetDoc('adminConfig/credentials', authUser.idToken);
        if (!credDoc || typeof credDoc.passwordHash !== 'string') {
          res.json({
            mode: 'unclaimed',
            configured: false,
            canChangeInUi: true,
            sessionActive: false,
            expiresAt: null,
          });
          return;
        }
        const sv = Number(credDoc.sessionVersion || 1);
        const verified = verifyAdminSessionToken(token, authUser.uid, sv);
        res.json({
          mode: 'stored',
          configured: true,
          canChangeInUi: true,
          sessionActive: Boolean(verified),
          expiresAt: verified?.exp || null,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to check admin credential status.',
        });
      }
    },
  );

  // One-time atomic first-run admin password setup when no env override or stored hash exists
  app.post(
    '/api/admin/auth/setup',
    requireFirebaseAuth,
    requireAdminIdentity,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      if (getEnvAdminPassword()) {
        res.status(409).json({
          error: 'Admin password is already configured via server environment secrets.',
        });
        return;
      }

      const body = (req.body || {}) as { newPassword?: unknown; confirmPassword?: unknown };
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'Admin password must be between 8 and 128 characters.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ error: 'Passwords do not match.' });
        return;
      }

      try {
        const existing = await firestoreGetDoc('adminConfig/credentials', authUser.idToken);
        if (existing) {
          res.status(409).json({ error: 'Admin password has already been initialized.' });
          return;
        }

        const passwordHash = hashAdminPassword(newPassword);
        await firestoreCommitWrites(
          [
            {
              update: {
                name: fullDocName('adminConfig/credentials'),
                fields: {
                  id: { stringValue: 'credentials' },
                  passwordHash: { stringValue: passwordHash },
                  updatedByUid: { stringValue: authUser.uid },
                  sessionVersion: { integerValue: '1' },
                },
              },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
          authUser.idToken,
        );

        const session = issueAdminSessionToken(authUser.uid, authUser.email, 1);
        res.json({
          ...session,
          mode: 'stored',
          canChangeInUi: true,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to save admin password.',
        });
      }
    },
  );

  // Server-side Admin Password Login with scrypt / constant-time comparison and rate limiting
  app.post(
    '/api/admin/auth/login',
    requireFirebaseAuth,
    requireAdminIdentity,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      const now = Date.now();
      const attemptState = adminFailedAttempts.get(authUser.uid);
      if (attemptState && attemptState.lockedUntil > now) {
        const waitSec = Math.ceil((attemptState.lockedUntil - now) / 1000);
        res.status(429).json({
          error: `Too many failed attempts. Try again in ${waitSec} seconds.`,
        });
        return;
      }

      const body = (req.body || {}) as { password?: unknown };
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || password.length > 128) {
        res.status(400).json({ error: 'Enter a valid admin password.' });
        return;
      }

      try {
        const envPassword = getEnvAdminPassword();
        let valid = false;
        let sessionVersion = 1;
        let mode: 'env' | 'stored' = 'stored';

        if (envPassword) {
          mode = 'env';
          valid = verifyPlaintextConstantTime(password, envPassword);
        } else {
          const credDoc = await firestoreGetDoc('adminConfig/credentials', authUser.idToken);
          if (!credDoc || typeof credDoc.passwordHash !== 'string') {
            res.status(409).json({
              error: 'Admin password has not been set up yet. Complete first-run setup.',
            });
            return;
          }
          sessionVersion = Number(credDoc.sessionVersion || 1);
          valid = verifyAdminPasswordHash(password, credDoc.passwordHash);
        }

        if (!valid) {
          const nextCount = (attemptState && attemptState.lockedUntil <= now ? 0 : attemptState?.count || 0) + 1;
          adminFailedAttempts.set(authUser.uid, {
            count: nextCount,
            lockedUntil: nextCount >= ADMIN_MAX_FAILED_ATTEMPTS ? now + ADMIN_LOCKOUT_MS : 0,
          });
          res.status(401).json({ error: 'Invalid admin password.' });
          return;
        }

        adminFailedAttempts.delete(authUser.uid);
        const session = issueAdminSessionToken(authUser.uid, authUser.email, sessionVersion);
        res.json({
          ...session,
          mode,
          canChangeInUi: mode === 'stored',
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to verify admin credentials.',
        });
      }
    },
  );

  // Authenticated Admin Password Rotation (re-hashes with fresh salt and rotates session version)
  app.post(
    '/api/admin/auth/change-password',
    requireFirebaseAuth,
    requireAdminIdentity,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      if (getEnvAdminPassword()) {
        res.status(409).json({
          error:
            'Admin password is managed by the ADMIN_PASSWORD server secret. Update it in Settings → Secrets.',
        });
        return;
      }

      const token = extractAdminSessionToken(req);
      try {
        const credDoc = await firestoreGetDoc('adminConfig/credentials', authUser.idToken);
        if (!credDoc || typeof credDoc.passwordHash !== 'string') {
          res.status(409).json({ error: 'Admin password has not been initialized yet.' });
          return;
        }

        const currentSv = Number(credDoc.sessionVersion || 1);
        const verifiedSession = verifyAdminSessionToken(token, authUser.uid, currentSv);
        if (!verifiedSession) {
          res.status(401).json({ error: 'Active admin session required to change password.' });
          return;
        }

        const body = (req.body || {}) as {
          currentPassword?: unknown;
          newPassword?: unknown;
          confirmPassword?: unknown;
        };
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        const confirmPassword =
          typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

        if (!verifyAdminPasswordHash(currentPassword, credDoc.passwordHash)) {
          res.status(401).json({ error: 'Current admin password is incorrect.' });
          return;
        }
        if (newPassword.length < 8 || newPassword.length > 128) {
          res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
          return;
        }
        if (newPassword !== confirmPassword) {
          res.status(400).json({ error: 'New passwords do not match.' });
          return;
        }
        if (newPassword === currentPassword) {
          res.status(400).json({ error: 'New password must differ from current password.' });
          return;
        }

        const nextPasswordHash = hashAdminPassword(newPassword);
        const nextSv = currentSv + 1;

        await firestoreCommitWrites(
          [
            {
              update: {
                name: fullDocName('adminConfig/credentials'),
                fields: {
                  passwordHash: { stringValue: nextPasswordHash },
                  updatedByUid: { stringValue: authUser.uid },
                  sessionVersion: { integerValue: String(nextSv) },
                },
              },
              updateMask: {
                fieldPaths: ['passwordHash', 'updatedByUid', 'sessionVersion'],
              },
              currentDocument: { exists: true },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
          authUser.idToken,
        );

        revokedAdminJtis.add(verifiedSession.jti);
        const nextSession = issueAdminSessionToken(authUser.uid, authUser.email, nextSv);
        res.json({
          ...nextSession,
          mode: 'stored',
          canChangeInUi: true,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to update admin password.',
        });
      }
    },
  );

  app.post(
    '/api/admin/auth/logout',
    requireFirebaseAuth,
    requireAdminIdentity,
    (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      const token = extractAdminSessionToken(req);
      const verified = verifyAdminSessionToken(token, authUser.uid, 1);
      if (verified) {
        revokedAdminJtis.add(verified.jti);
      }
      res.json({ loggedOut: true });
    },
  );

  // Server-Side Verified Order Confirmation & Shipping Progression (Owner & Approved Sellers)
  app.post(
    '/api/orders/:orderId/shipping',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const authUser = req.authUser!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_ID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'Invalid orderId.' });
        return;
      }

      const body = (req.body || {}) as {
        sellerId?: unknown;
        shippingStatus?: unknown;
        courierName?: unknown;
        trackingId?: unknown;
        notes?: unknown;
        markCodPaid?: unknown;
      };

      const requestedStatus =
        typeof body.shippingStatus === 'string' ? body.shippingStatus.trim() : '';
      const VALID_SHIPPING_STATUSES = [
        'confirmed',
        'packed',
        'shipped',
        'in_transit',
        'delivered',
      ] as const;
      if (
        !VALID_SHIPPING_STATUSES.includes(
          requestedStatus as (typeof VALID_SHIPPING_STATUSES)[number],
        )
      ) {
        res.status(400).json({ error: 'Invalid shippingStatus value.' });
        return;
      }

      const requestedSellerId =
        typeof body.sellerId === 'string' ? body.sellerId.trim() : '';
      if (requestedSellerId && !VALID_ID_REGEX.test(requestedSellerId)) {
        res.status(400).json({ error: 'Invalid sellerId.' });
        return;
      }

      const courierInput =
        typeof body.courierName === 'string' ? body.courierName.trim().slice(0, 80) : '';
      const trackingInput =
        typeof body.trackingId === 'string' ? body.trackingId.trim().slice(0, 80) : '';
      const notesInput =
        typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
      const markCodPaid = body.markCodPaid === true;

      try {
        // Determine Admin / Owner identity
        let isOwnerAdmin =
          authUser.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
        if (!isOwnerAdmin) {
          try {
            const adminDoc = await firestoreGetDoc(`admins/${authUser.uid}`, authUser.idToken);
            if (adminDoc && adminDoc.uid === authUser.uid) {
              isOwnerAdmin = true;
            }
          } catch {
            // Not an admin record
          }
        }

        const order = await firestoreGetDoc(`orders/${orderId}`, authUser.idToken);
        if (!order) {
          res.status(404).json({ error: 'Order not found.' });
          return;
        }

        const sellerIds = Array.isArray(order.sellerIds)
          ? order.sellerIds.map((s) => String(s))
          : [];
        const orderItems = Array.isArray(order.items)
          ? (order.items as Record<string, unknown>[])
          : [];

        const targetSellerId =
          requestedSellerId ||
          (sellerIds.includes(authUser.uid) ? authUser.uid : sellerIds[0] || '');
        if (!targetSellerId || !sellerIds.includes(targetSellerId)) {
          res.status(403).json({ error: 'Seller is not part of this order.' });
          return;
        }

        const actingAsPlatformAdmin = targetSellerId !== authUser.uid || !sellerIds.includes(authUser.uid);
        if (actingAsPlatformAdmin) {
          if (!isOwnerAdmin) {
            res.status(403).json({
              error: 'Sellers can only confirm and manage their own authorized shipments.',
            });
            return;
          }
          // Require an active Admin Console session when managing another seller's shipment
          const adminSessionToken = extractAdminSessionToken(req);
          const envPassword = getEnvAdminPassword();
          let minSv = 1;
          if (!envPassword) {
            const credDoc = await firestoreGetDoc('adminConfig/credentials', authUser.idToken);
            if (credDoc) {
              minSv = Number(credDoc.sessionVersion || 1);
            }
          }
          const verifiedAdminSession = verifyAdminSessionToken(
            adminSessionToken,
            authUser.uid,
            minSv,
          );
          if (!verifiedAdminSession) {
            res.status(401).json({
              error: 'Active Admin Console session required to manage marketplace shipments.',
            });
            return;
          }
        } else if (!isOwnerAdmin) {
          const sellerDoc = await firestoreGetDoc(`sellers/${authUser.uid}`, authUser.idToken);
          if (!sellerDoc || sellerDoc.status !== 'approved') {
            res.status(403).json({ error: 'Only approved sellers can confirm or ship orders.' });
            return;
          }
        }

        // Strict payment and cancellation gates
        const currentOrderStatus = String(order.status || '');
        const paymentMethod = String(order.paymentMethod || '');
        const paymentStatus = String(order.paymentStatus || '');

        if (currentOrderStatus === 'cancelled') {
          res.status(409).json({ error: 'Cancelled orders cannot be shipped.' });
          return;
        }
        if (paymentMethod !== 'COD' && paymentStatus !== 'paid') {
          res.status(409).json({
            error:
              'Online orders require verified Cashfree payment before confirmation or shipping.',
          });
          return;
        }
        if (currentOrderStatus === 'awaiting_payment' || currentOrderStatus === 'payment_failed') {
          res.status(409).json({ error: 'Order payment is not completed yet.' });
          return;
        }

        const existingShipment = await firestoreGetDoc(
          `orders/${orderId}/shipments/${targetSellerId}`,
          authUser.idToken,
        );

        const nextCourier =
          courierInput || (typeof existingShipment?.courierName === 'string' ? existingShipment.courierName.trim() : '');
        const nextTracking =
          trackingInput || (typeof existingShipment?.trackingId === 'string' ? existingShipment.trackingId.trim() : '');
        const nextNotes =
          notesInput !== ''
            ? notesInput
            : typeof existingShipment?.notes === 'string'
              ? existingShipment.notes.trim()
              : '';

        if (
          (requestedStatus === 'shipped' ||
            requestedStatus === 'in_transit' ||
            requestedStatus === 'delivered') &&
          (nextCourier.length < 2 || nextTracking.length < 3)
        ) {
          res.status(400).json({
            error: 'Courier name (min 2 chars) and tracking ID (min 3 chars) are required to mark shipped.',
          });
          return;
        }

        const allowedTransitions: Record<string, string[]> = {
          confirmed: ['confirmed', 'packed'],
          packed: ['packed', 'shipped'],
          shipped: ['shipped', 'in_transit'],
          in_transit: ['in_transit', 'delivered'],
        };

        let enteredStage: string | null = null;
        if (!existingShipment) {
          const isSingleSeller = sellerIds.length === 1;
          const legacyConfirmedBridge =
            isSingleSeller && currentOrderStatus === 'confirmed' && requestedStatus === 'packed';
          const legacyShippedBridge =
            isSingleSeller &&
            currentOrderStatus === 'shipped' &&
            (requestedStatus === 'shipped' || requestedStatus === 'in_transit');

          if (requestedStatus !== 'confirmed' && !legacyConfirmedBridge && !legacyShippedBridge) {
            res.status(409).json({
              error: 'Only confirmed orders can proceed to packing and shipping.',
            });
            return;
          }
          enteredStage = requestedStatus;
        } else {
          const prevShippingStatus = String(existingShipment.shippingStatus || '');
          if (prevShippingStatus === 'delivered') {
            res.status(409).json({ error: 'Delivered shipments are locked and cannot be modified.' });
            return;
          }
          const allowed = allowedTransitions[prevShippingStatus] || [];
          if (!allowed.includes(requestedStatus)) {
            res.status(409).json({
              error: `Invalid shipping transition from "${prevShippingStatus}" to "${requestedStatus}". Stages cannot be skipped.`,
            });
            return;
          }
          if (prevShippingStatus !== requestedStatus) {
            enteredStage = requestedStatus;
          }
        }

        const sellerStoreItem = orderItems.find((i) => String(i.sellerId || '') === targetSellerId);
        const sellerStoreName = String(
          existingShipment?.sellerStoreName ||
            sellerStoreItem?.sellerStoreName ||
            'SSC BRAND Partner',
        )
          .trim()
          .slice(0, 80);

        const shipmentRelPath = `orders/${orderId}/shipments/${targetSellerId}`;
        const shipmentFields: Record<string, unknown> = {
          orderId: { stringValue: orderId },
          sellerId: { stringValue: targetSellerId },
          sellerStoreName: { stringValue: sellerStoreName },
          shippingStatus: { stringValue: requestedStatus },
          updatedByUid: { stringValue: authUser.uid },
        };
        if (nextCourier) {
          shipmentFields.courierName = { stringValue: nextCourier };
        }
        if (nextTracking) {
          shipmentFields.trackingId = { stringValue: nextTracking };
        }
        if (nextNotes) {
          shipmentFields.notes = { stringValue: nextNotes };
        }

        const shipmentTransforms: Record<string, unknown>[] = [
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];
        if (!existingShipment) {
          shipmentTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
        }

        const stageAuditMap: Record<string, { byField: string; atField: string }> = {
          confirmed: { byField: 'confirmedByUid', atField: 'confirmedAt' },
          packed: { byField: 'packedByUid', atField: 'packedAt' },
          shipped: { byField: 'shippedByUid', atField: 'shippedAt' },
          in_transit: { byField: 'inTransitByUid', atField: 'inTransitAt' },
          delivered: { byField: 'deliveredByUid', atField: 'deliveredAt' },
        };

        if (enteredStage && stageAuditMap[enteredStage]) {
          const { byField, atField } = stageAuditMap[enteredStage];
          shipmentFields[byField] = { stringValue: authUser.uid };
          shipmentTransforms.push({ fieldPath: atField, setToServerValue: 'REQUEST_TIME' });
        }

        const writes: Record<string, unknown>[] = [
          existingShipment
            ? {
                update: {
                  name: fullDocName(shipmentRelPath),
                  fields: shipmentFields,
                },
                updateMask: {
                  fieldPaths: Object.keys(shipmentFields),
                },
                currentDocument: { exists: true },
                updateTransforms: shipmentTransforms,
              }
            : {
                update: {
                  name: fullDocName(shipmentRelPath),
                  fields: shipmentFields,
                },
                currentDocument: { exists: false },
                updateTransforms: shipmentTransforms,
              },
        ];

        // Keep parent order status synchronized safely
        let nextParentOrderStatus = currentOrderStatus;
        if (currentOrderStatus === 'placed' && requestedStatus === 'confirmed') {
          nextParentOrderStatus = 'confirmed';
          writes.push({
            update: {
              name: fullDocName(`orders/${orderId}`),
              fields: {
                status: { stringValue: 'confirmed' },
                confirmedByUid: { stringValue: authUser.uid },
              },
            },
            updateMask: { fieldPaths: ['status', 'confirmedByUid'] },
            currentDocument: { exists: true },
            updateTransforms: [
              { fieldPath: 'confirmedAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          });
        } else if (sellerIds.length === 1 && requestedStatus !== currentOrderStatus) {
          nextParentOrderStatus = requestedStatus;
          const orderFields: Record<string, unknown> = {
            status: { stringValue: requestedStatus },
          };
          if (isOwnerAdmin && markCodPaid && paymentMethod === 'COD' && requestedStatus === 'delivered') {
            orderFields.paymentStatus = { stringValue: 'paid' };
          }
          writes.push({
            update: {
              name: fullDocName(`orders/${orderId}`),
              fields: orderFields,
            },
            updateMask: { fieldPaths: Object.keys(orderFields) },
            currentDocument: { exists: true },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }

        await firestoreCommitWrites(writes, authUser.idToken);

        // For multi-seller orders, compute aggregate parent order status from all seller shipments
        if (sellerIds.length > 1) {
          const rank: Record<string, number> = {
            placed: 0,
            confirmed: 1,
            packed: 2,
            shipped: 3,
            in_transit: 4,
            delivered: 5,
          };
          const byRank = ['placed', 'confirmed', 'packed', 'shipped', 'in_transit', 'delivered'];
          try {
            const shipmentStates = await Promise.all(
              sellerIds.map(async (sid) => {
                if (sid === targetSellerId) return requestedStatus;
                const sDoc = await firestoreGetDoc(
                  `orders/${orderId}/shipments/${sid}`,
                  authUser.idToken,
                ).catch(() => null);
                return sDoc ? String(sDoc.shippingStatus || 'placed') : 'placed';
              }),
            );
            const minRank = Math.min(...shipmentStates.map((st) => rank[st] ?? 0));
            const aggregateStatus = byRank[minRank] || currentOrderStatus;
            if (aggregateStatus !== nextParentOrderStatus && rank[aggregateStatus] > (rank[currentOrderStatus] ?? 0)) {
              if (isOwnerAdmin) {
                const aggFields: Record<string, unknown> = {
                  status: { stringValue: aggregateStatus },
                };
                if (markCodPaid && paymentMethod === 'COD' && aggregateStatus === 'delivered') {
                  aggFields.paymentStatus = { stringValue: 'paid' };
                }
                await firestoreCommitWrites(
                  [
                    {
                      update: {
                        name: fullDocName(`orders/${orderId}`),
                        fields: aggFields,
                      },
                      updateMask: { fieldPaths: Object.keys(aggFields) },
                      currentDocument: { exists: true },
                      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                    },
                  ],
                  authUser.idToken,
                );
                nextParentOrderStatus = aggregateStatus;
              } else {
                const dbId = firebaseConfig.firestoreDatabaseId;
                const adminDb =
                  dbId && dbId !== '(default)'
                    ? getAdminFirestore(adminApp, dbId)
                    : getAdminFirestore(adminApp);
                await adminDb.collection('orders').doc(orderId).update({
                  status: aggregateStatus,
                  updatedAt: new Date(),
                });
                nextParentOrderStatus = aggregateStatus;
              }
            }
          } catch {
            // Safe fallback when IAM adminDb is unavailable on Starter Tier
          }
        }

        const updatedShipment = await firestoreGetDoc(shipmentRelPath, authUser.idToken);
        res.json({
          orderId,
          orderStatus: nextParentOrderStatus,
          shipment: updatedShipment,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to update order shipping status.',
        });
      }
    },
  );

  // Public OG/Twitter Share Image Resolver (handles base64 data URIs and asset paths for link crawlers)
  app.get('/api/products/:productId/og-image', async (req: Request, res: Response) => {
    const productId = String(req.params.productId || '').trim();
    if (!VALID_ID_REGEX.test(productId)) {
      res.status(400).send('Invalid product ID.');
      return;
    }

    const product = await firestoreGetPublicDoc(`products/${productId}`);
    if (!product || product.status !== 'active') {
      res.redirect(302, '/src/assets/images/hero_ssc_flagship_1796391851797.jpg');
      return;
    }

    const imageUrl = extractPrimaryProductImageServer(product.imageUrl);
    const dataUriMatch = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(
      imageUrl,
    );
    if (dataUriMatch) {
      const mimeType = dataUriMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUriMatch[1];
      const buffer = Buffer.from(dataUriMatch[2], 'base64');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
      return;
    }

    if (imageUrl.startsWith('/') || /^https?:\/\//i.test(imageUrl)) {
      res.redirect(302, imageUrl);
      return;
    }

    res.redirect(302, '/src/assets/images/hero_ssc_flagship_1796391851797.jpg');
  });

  // Mount Vite Dev Server or Production Static Bundle (with dynamic Product Open Graph SSR meta tags)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    app.get(['/product/:productId', '/product/:productId/:slug'], async (req: Request, res: Response, next: NextFunction) => {
      const productId = String(req.params.productId || '').trim();
      if (!VALID_ID_REGEX.test(productId)) {
        next();
        return;
      }
      try {
        const product = await firestoreGetPublicDoc(`products/${productId}`);
        if (!product || product.status !== 'active') {
          next();
          return;
        }
        const rawHtml = fs.readFileSync(distIndexPath, 'utf-8');
        const injected = injectProductSeoHead(rawHtml, product, getAppBaseUrl(req));
        res.status(200).set({ 'Content-Type': 'text/html' }).end(injected);
      } catch {
        next();
      }
    });
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(distIndexPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.get(['/product/:productId', '/product/:productId/:slug'], async (req: Request, res: Response, next: NextFunction) => {
      const productId = String(req.params.productId || '').trim();
      if (!VALID_ID_REGEX.test(productId)) {
        next();
        return;
      }
      try {
        const product = await firestoreGetPublicDoc(`products/${productId}`);
        if (!product || product.status !== 'active') {
          next();
          return;
        }
        const templatePath = path.resolve(process.cwd(), 'index.html');
        const template = fs.readFileSync(templatePath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const injected = injectProductSeoHead(transformed, product, getAppBaseUrl(req));
        res.status(200).set({ 'Content-Type': 'text/html' }).end(injected);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SSC BRAND server listening on port ${port} (Cashfree: ${CASHFREE_ENV})`);
  });
}

void startServer();
