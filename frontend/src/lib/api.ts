import { apiKey, getQueryClient, staleTime } from "./query-client";
import { isCancelledError } from "@tanstack/react-query";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080/api/v1").replace(/\/$/, "");
const MAX_FILE_SIZE = 50 * 1024 * 1024;

function cookie(name: string) {
  if (typeof document === "undefined") return "";
  return document.cookie.split("; ").find((item) => item.startsWith(`${name}=`))?.split("=")[1] ?? "";
}

export async function csrf() {
  const response = await fetchWithTimeout(`${API_BASE}/auth/csrf`, { credentials: "include" }, 30_000);
  if (!response.ok) throw Object.assign(new Error(await responseError(response)), { status: response.status });
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const client = getQueryClient();
  const method = (options.method ?? "GET").toUpperCase();
  if (method === "GET") {
    const fetch = () => client.fetchQuery({ queryKey: apiKey(path), staleTime: staleTime(path), queryFn: ({ signal }) => request<T>(path, { ...options, signal }) });
    try { return await fetch(); }
    catch (error) {
      // A save can invalidate a shared read while a form is opening. Rejoin the fresh request.
      if (isCancelledError(error)) return fetch();
      throw error;
    }
  }
  const result = await request<T>(path, options);
  if (path.startsWith("/auth/")) {
    await client.cancelQueries(); client.clear();
    if (path === "/auth/login" && result) client.setQueryData(apiKey("/auth/me"), result);
  } else if (path !== "/files") {
    if (method === "PUT" && path.endsWith("/match-rule")) {
      client.setQueryData(apiKey(path), result);
    }
    const resource = path.split("/")[1].split("?")[0];
    const related = new Set([resource, "dashboard", "search", "notifications", ...(resource === "admin" ? ["users", "auth"] : []),
      ...(["repairs", "hospitals", "service-schedules", "work-logs", "workshop-repairs"].includes(resource) ? ["service-calendar", "hospitals", "repairs", "service-schedules"] : []),
      ...(path === "/research-notes/expenses" ? ["accounting"] : []),
      ...(path.startsWith("/accounting/card") ? ["research-notes"] : []),
      ...(resource === "workshop-repairs" ? ["research-notes"] : []),
      ...(resource === "service-prep" ? ["hospitals"] : [])]);
    const filters = { predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[0] === "api" && related.has(String(query.queryKey[1]).split("/")[1].split("?")[0]) };
    // Mark all dependent views stale immediately; background refresh must not delay a successful save.
    void client.invalidateQueries(filters, { cancelRefetch: false });
  }
  return result;
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = options.method ?? "GET";
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) await csrf();
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const token = decodeURIComponent(cookie("XSRF-TOKEN"));
  if (token) headers.set("X-XSRF-TOKEN", token);
  let response: Response;
  try {
    response = await fetchWithTimeout(`${API_BASE}${path}`, { ...options, headers, credentials: "include" }, options.body instanceof FormData || path === "/accounting/bank-transactions/sync" || /^\/accounting\/tax-invoices\/\d+\/(issue|send-nts|schedule|emails)$/.test(path) || /^\/accounting\/tax-invoices\/\d+\/corrections(?:\/|$)/.test(path) ? 180_000 : 30_000);
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") throw new Error("요청 시간이 초과되었습니다. 네트워크 상태를 확인하고 다시 시도해주세요.");
    throw new Error("서버에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.");
  }
  if (response.status === 401 && typeof window !== "undefined" && path !== "/auth/login") {
    const check = await fetchWithTimeout(API_BASE + "/auth/me", {
      credentials: "include", cache: "no-store",
    }, 10_000).catch(() => null);
    if (check?.status === 401 && window.location.pathname !== "/login") {
      getQueryClient().clear();
      window.location.href = "/login";
    } else if (check?.ok && path === "/auth/me") {
      return await check.json() as T;
    }
  }
  if (!response.ok) {
    throw Object.assign(new Error(await responseError(response)), { status: response.status });
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function upload(file: File) {
  if (file.size > MAX_FILE_SIZE) throw new Error("파일은 최대 50MB까지 업로드할 수 있습니다.");
  if (!["image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf"].includes(file.type)) throw new Error("JPG, PNG, GIF, WebP 이미지 또는 PDF 파일만 업로드할 수 있습니다.");
  const form = new FormData();
  form.append("file", file);
  return api<{ id: number; url: string; name: string }>("/files", { method: "POST", body: form });
}

async function fetchWithTimeout(url: string, options: RequestInit, timeout: number) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = window.setTimeout(abort, timeout);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally { window.clearTimeout(timer); options.signal?.removeEventListener("abort", abort); }
}

async function responseError(response: Response) {
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  if (body?.message) return body.message;
  return ({
    400: "입력값을 확인해주세요.", 401: "로그인이 만료되었습니다. 다시 로그인해주세요.",
    403: "이 작업을 수행할 권한이 없습니다.", 404: "요청한 내용을 찾을 수 없습니다.",
    409: "이미 처리되었거나 중복된 요청입니다.", 413: "파일은 최대 50MB까지 업로드할 수 있습니다.",
    415: "지원하지 않는 파일 형식입니다.", 500: "서버에서 오류가 발생했습니다.",
    502: "서버가 일시적으로 응답하지 않습니다.", 503: "서비스를 잠시 사용할 수 없습니다.",
  } as Record<number, string>)[response.status] ?? `요청을 처리하지 못했습니다. (${response.status})`;
}
