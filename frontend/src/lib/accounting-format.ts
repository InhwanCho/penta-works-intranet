export function minute(v: unknown) { return v ? String(v).replace("T", " ").slice(0, 16) : "아직 없음"; }

export function connectionReason(value?: string | null) {
  const reason = value?.trim();
  return !reason || reason === "적요 직접 확인" || reason === "적요 확인" ? "—" : reason;
}

export function suggestedBankWorkDate(description: string) {
  const match = /^(?:무한로지스|건승라이프|엠티코리아)(20\d{6}|\d{6})$/.exec(description.replace(/\s+/g, ""));
  if (!match) return "";
  const digits = match[1].length === 6 ? "20" + match[1] : match[1];
  const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}
