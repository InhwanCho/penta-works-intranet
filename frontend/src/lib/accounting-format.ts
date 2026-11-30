export function minute(v: unknown) { return v ? String(v).replace("T", " ").slice(0, 16) : "아직 없음"; }

export function connectionReason(value?: string | null) {
  const reason = value?.trim();
  return !reason || reason === "적요 직접 확인" || reason === "적요 확인" ? "—" : reason;
}
