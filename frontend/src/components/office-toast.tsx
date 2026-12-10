"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CircleCheck, CircleAlert, TriangleAlert, X } from "lucide-react";

export function useOfficeToast<T>(duration = 10_000) {
  const [toast, setToast] = useState<T | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(timer);
  }, [toast, duration]);
  return [toast, setToast] as const;
}

const icons = { success: CircleCheck, warning: TriangleAlert, failure: CircleAlert };

export function OfficeToast({ tone, children, onClose }: {
  tone: keyof typeof icons;
  children: ReactNode;
  onClose: () => void;
}) {
  const Icon = icons[tone];
  return (
    <div className="office-toast" data-tone={tone}>
      <Icon className="office-toast-icon" aria-hidden="true" />
      <div role={tone === "success" ? "status" : "alert"}>{children}</div>
      <button type="button" aria-label="알림 닫기" onClick={onClose}><X aria-hidden="true" /></button>
    </div>
  );
}
