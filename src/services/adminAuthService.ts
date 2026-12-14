export interface AdminAuthStatus {
  mode: 'env' | 'stored' | 'unclaimed';
  configured: boolean;
  canChangeInUi: boolean;
  sessionActive: boolean;
  expiresAt: number | null;
}

export interface AdminSessionResult {
  adminToken: string;
  expiresAt: number;
  mode: 'env' | 'stored';
  canChangeInUi: boolean;
}

function authHeaders(idToken: string, adminToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
  };
  if (adminToken) {
    headers['X-Admin-Session'] = `Bearer ${adminToken}`;
  }
  return headers;
}

export async function fetchAdminAuthStatus(
  idToken: string,
  adminToken?: string | null,
): Promise<AdminAuthStatus> {
  const res = await fetch('/api/admin/auth/status', {
    headers: authHeaders(idToken, adminToken),
  });
  const data = (await res.json()) as AdminAuthStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to verify admin authorization.');
  }
  return data;
}

export async function setupAdminPassword(
  idToken: string,
  newPassword: string,
  confirmPassword: string,
): Promise<AdminSessionResult> {
  const res = await fetch('/api/admin/auth/setup', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify({ newPassword, confirmPassword }),
  });
  const data = (await res.json()) as AdminSessionResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to initialize admin password.');
  }
  return data;
}

export async function loginAdminDashboard(
  idToken: string,
  password: string,
): Promise<AdminSessionResult> {
  const res = await fetch('/api/admin/auth/login', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify({ password }),
  });
  const data = (await res.json()) as AdminSessionResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Admin password verification failed.');
  }
  return data;
}

export async function changeAdminPassword(
  idToken: string,
  adminToken: string,
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): Promise<AdminSessionResult> {
  const res = await fetch('/api/admin/auth/change-password', {
    method: 'POST',
    headers: authHeaders(idToken, adminToken),
    body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
  });
  const data = (await res.json()) as AdminSessionResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to update admin password.');
  }
  return data;
}

export async function logoutAdminDashboard(
  idToken: string,
  adminToken: string,
): Promise<void> {
  await fetch('/api/admin/auth/logout', {
    method: 'POST',
    headers: authHeaders(idToken, adminToken),
  });
}
