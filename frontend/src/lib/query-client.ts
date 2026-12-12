import { QueryClient } from "@tanstack/react-query";

export function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: {
    staleTime: 5 * 60_000, gcTime: 60 * 60_000,
    retry: (count, error) => count < 1 && !("status" in error && Number(error.status) < 500),
    refetchOnWindowFocus: true,
    refetchOnMount: query => {
      const [scope, path] = query.queryKey;
      // Reuse loaded accounting views when navigating. Invalidation still refreshes saved changes.
      if (scope === "api" && typeof path === "string" && path.startsWith("/accounting/")) {
        return query.state.isInvalidated;
      }
      return true;
    },
  } } });
}
let browserClient: QueryClient | undefined;
export function getQueryClient() {
  if (typeof window === "undefined") return createQueryClient();
  return browserClient ??= createQueryClient();
}
export const apiKey = (path: string) => ["api", path] as const;
export const bankTransactionCacheTime = 60 * 60_000;
export const isBankTransactionQuery = (path: string) => path.split("?")[0] === "/accounting/bank-transactions";
export function staleTime(path: string) {
  if (path.startsWith("/accounting/tax-invoices/delivery-check?")) return 0;
  if (path === "/accounting/status" || path === "/accounting/cash/status") return 30 * 60_000;
  if (isBankTransactionQuery(path)) return bankTransactionCacheTime;
  if (path.startsWith("/accounting/cash?")) return 60_000;
  if (path.startsWith("/research-notes") || path === "/dashboard/recent") return 10_000;
  if (path === "/auth/me" || path === "/notifications") return 30_000;
  if (path === "/dashboard" || path.startsWith("/schedules") || path.startsWith("/service-calendar") || path.startsWith("/service-prep")) return 60_000;
  return 5 * 60_000;
}
