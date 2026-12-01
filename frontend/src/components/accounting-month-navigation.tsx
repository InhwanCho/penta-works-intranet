import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function AccountingMonthNavigation({ label, onMove, children }: {
  label: string;
  onMove: (offset: -1 | 1) => void;
  children: ReactNode;
}) {
  return <div className="accounting-month-navigation" role="group" aria-label={label}>
    <button type="button" aria-label="이전 달" title="이전 달" onClick={() => onMove(-1)}><ChevronLeft aria-hidden /></button>
    {children}
    <button type="button" aria-label="다음 달" title="다음 달" onClick={() => onMove(1)}><ChevronRight aria-hidden /></button>
  </div>;
}
