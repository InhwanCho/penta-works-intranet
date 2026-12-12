"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function OfficeDrawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const start = useRef<number | null>(null);
  const label = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport || viewport.scale !== 1) return;
      dialog.style.setProperty("--drawer-height", viewport.height + "px");
      dialog.style.setProperty("--drawer-bottom", Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height) + "px");
    }
    resize();
    dialog.showModal();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll:true });
    };
  }, []);
  function dismiss() {
    if (!ref.current?.querySelector('[aria-busy="true"]')) onClose();
  }
  return <dialog ref={ref} className="office-drawer" aria-labelledby={label}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); dismiss(); } }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
    }}>
    <div aria-hidden className="office-drawer-grip"
      onPointerDown={event => { start.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerCancel={() => { start.current = null; }}
      onPointerUp={event => { if (start.current !== null && event.clientY - start.current > 60) dismiss(); start.current = null; }} />
    <header><h2 id={label}>{title}</h2><button type="button" aria-label="닫기" onClick={dismiss}><X size={18} /></button></header>
    <div className="office-drawer-body">{children}</div>
  </dialog>;
}
