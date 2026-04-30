const DEFAULT_API_BASE_URL = "http://localhost:8080";
const TOKEN_KEY = "nekoflow.worker.accessToken";
const REFRESH_TOKEN_KEY = "nekoflow.worker.refreshToken";
const USER_KEY = "nekoflow.worker.user";

export interface WorkerUser {
  id: string;
  name?: string | null;
  email: string;
  roles: string[];
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  userId: string;
  name: string | null;
  email: string;
  roles: string[];
}

export class WorkerApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "WorkerApiError";
    this.status = status;
    this.body = body;
  }
}

export function apiBaseUrl() {
  return (import.meta.env.VITE_NEKOFLOW_API_URL || DEFAULT_API_BASE_URL).replace(/\/$/, "");
}

export function getStoredToken() {
  if (!hasStorage()) return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): WorkerUser | null {
  if (!hasStorage()) return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WorkerUser;
  } catch {
    return null;
  }
}

export function clearAuth() {
  if (!hasStorage()) return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function login(email: string, password: string) {
  const response = await request<LoginResponse>("/api/v1/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  const user: WorkerUser = {
    id: response.userId,
    name: response.name,
    email: response.email,
    roles: response.roles ?? [],
  };
  if (hasStorage()) {
    localStorage.setItem(TOKEN_KEY, response.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, response.refreshToken);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }
  return user;
}

export async function loadMe() {
  const user = await request<WorkerUser>("/api/v1/auth/me");
  if (hasStorage()) localStorage.setItem(USER_KEY, JSON.stringify(user));
  return user;
}

export async function logout() {
  const refreshToken = hasStorage() ? localStorage.getItem(REFRESH_TOKEN_KEY) : null;
  try {
    if (refreshToken) {
      await request("/api/v1/auth/logout", {
        method: "POST",
        body: { refreshToken },
      });
    }
  } finally {
    clearAuth();
  }
}

export const workerApi = {
  dashboard: () => request<Record<string, number>>("/api/v1/admin/worker/dashboard"),
  pingSeek: () => request<Record<string, unknown>>("/api/v1/admin/worker/seek/ping", { method: "POST" }),
  syncSeek: () => request<Record<string, unknown>>("/api/v1/admin/worker/seek/sync", { method: "POST" }),
  seekVideos: (params: { search?: string; page?: number; size?: number } = {}) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/seek/videos?${query(params)}`),
  importOptions: (params: { search?: string; status?: string } = {}) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/import/options?${query(params)}`),
  importSelected: (ids: string[]) =>
    request<Record<string, unknown>>("/api/v1/admin/worker/import", { method: "POST", body: { ids } }),
  queue: (params: { status?: string; search?: string; page?: number; size?: number } = {}) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/queue?${query(params)}`),
  parseQueue: (body: Record<string, unknown> = {}) =>
    request<Record<string, unknown>>("/api/v1/admin/worker/queue/parse", { method: "POST", body }),
  approve: (id: string) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/queue/${id}/approve`, { method: "POST" }),
  publish: (id: string) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/queue/${id}/publish`, { method: "POST" }),
  publishMany: (ids?: string[]) =>
    request<Record<string, unknown>>("/api/v1/admin/worker/queue/publish", { method: "POST", body: ids ? { ids } : {} }),
  logs: () => request<Record<string, unknown>>("/api/v1/admin/worker/logs"),
  sources: () => request<unknown[]>("/api/v1/admin/worker/sources"),
  createSource: (body: Record<string, unknown>) =>
    request<Record<string, unknown>>("/api/v1/admin/worker/sources", { method: "POST", body }),
  updateSource: (id: string, body: Record<string, unknown>) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/sources/${id}`, { method: "PUT", body }),
  deleteSource: (id: string) =>
    request<Record<string, unknown>>(`/api/v1/admin/worker/sources/${id}`, { method: "DELETE" }),
  pollSources: (body: Record<string, unknown> = {}) =>
    request<Record<string, unknown>>("/api/v1/admin/worker/sources/poll", { method: "POST", body }),
};

async function request<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.auth !== false) {
    const token = getStoredToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const body = await readBody(response);
  if (!response.ok) {
    const message = bodyMessage(body) ?? `HTTP ${response.status}`;
    throw new WorkerApiError(message, response.status, body);
  }
  return body as T;
}

async function readBody(response: Response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function bodyMessage(body: unknown) {
  if (!body) return null;
  if (typeof body === "string") return body;
  if (typeof body === "object" && "message" in body && typeof body.message === "string") {
    return body.message;
  }
  if (typeof body === "object" && "error" in body && typeof body.error === "string") {
    return body.error;
  }
  return null;
}

function query(params: Record<string, string | number | undefined>) {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") sp.set(key, String(value));
  }
  return sp.toString();
}

function hasStorage() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}
