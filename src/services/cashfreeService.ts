import { load } from '@cashfreepayments/cashfree-js';

export interface CashfreeConfigResponse {
  configured: boolean;
  environment: 'production' | 'sandbox' | 'unconfigured';
  apiVersion?: string;
  configError?: string;
  supportedMethods: string[];
}

export interface CashfreeSessionResponse {
  alreadyPaid?: boolean;
  orderId: string;
  cfOrderId: string;
  paymentSessionId: string;
  orderAmount: number;
  currency: string;
  environment: 'production';
}

export interface CashfreeVerifyResponse {
  outcome: 'SUCCESS' | 'PENDING' | 'FAILED' | 'USER_DROPPED' | 'CANCELLED';
  alreadyProcessed?: boolean;
  environment?: 'production';
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  cfOrderId?: string;
  cfPaymentId?: string;
  paymentGroup?: string;
  totalAmount?: number;
  reason?: string;
}

export async function fetchCashfreeConfig(): Promise<CashfreeConfigResponse> {
  const res = await fetch('/api/payments/cashfree/config');
  if (!res.ok) {
    throw new Error('Unable to inspect Cashfree server configuration.');
  }
  return (await res.json()) as CashfreeConfigResponse;
}

export async function createCashfreeSession(
  idToken: string,
  payload: {
    orderId: string;
    idempotencyKey?: string;
    customerPhone?: string;
  },
): Promise<CashfreeSessionResponse> {
  const res = await fetch('/api/payments/cashfree/create-session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CashfreeSessionResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to create Cashfree payment session.');
  }
  return data;
}

export async function verifyCashfreePayment(
  idToken: string,
  orderId: string,
): Promise<CashfreeVerifyResponse> {
  const res = await fetch('/api/payments/cashfree/verify', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderId }),
  });
  const data = (await res.json()) as CashfreeVerifyResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to verify payment status with Cashfree.');
  }
  return data;
}

export async function cancelUnpaidCashfreeOrder(
  idToken: string,
  orderId: string,
): Promise<{ cancelled: boolean; orderId: string }> {
  const res = await fetch('/api/payments/cashfree/cancel', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderId }),
  });
  const data = (await res.json()) as { cancelled: boolean; orderId: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to cancel unpaid order.');
  }
  return data;
}

export async function launchCashfreeCheckout(
  paymentSessionId: string,
): Promise<{ errorMessage?: string; redirected?: boolean }> {
  const cashfree = await load({ mode: 'production' });
  if (!cashfree) {
    throw new Error('Failed to load Cashfree Production Checkout SDK.');
  }
  const result = await cashfree.checkout({
    paymentSessionId,
    redirectTarget: '_modal',
  });
  if (result && result.error) {
    return {
      errorMessage: result.error.message || 'Payment window closed before completion.',
    };
  }
  return {
    redirected: Boolean(result && result.redirect),
  };
}
