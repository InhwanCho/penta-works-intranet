"use client";

import { useLayoutEffect, useId, useRef, type ReactNode } from "react";
import { useOfficePathname, useOfficeTabActive } from "./office-tab-context";
import { X } from "lucide-react";

export function CashDialog({ title, onClose, children, wide = false, closeDisabled = false, backLabel="이전" }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean; closeDisabled?: boolean; backLabel?: string;
}) {
  const active=useOfficeTabActive();
  const showBack=useOfficePathname()!=="/accounting/financing";
  const ref = useRef<HTMLDialogElement>(null);
  const backdropDown = useRef(false);
  const titleId = useId();
  // Close before React removes the dialog so the browser restores focus to its opener.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if(active)dialog?.showModal();
    return () => dialog?.close();
  }, [active]);
  useLayoutEffect(()=>{
    const entry=history.state?.accountingStep;
    function preventBusyExit(event:PopStateEvent){
      if(!entry||entry.values[entry.owner]===event.state?.accountingStep?.values?.[entry.owner])return;
      const dialog=ref.current;
      if(!dialog?.open||(!closeDisabled&&!dialog.querySelector('form[aria-busy="true"]')))return;
      event.stopImmediatePropagation();
      history.forward();
    }
    window.addEventListener("popstate",preventBusyExit,true);
    return ()=>window.removeEventListener("popstate",preventBusyExit,true);
  },[closeDisabled]);
  function close() {
    if (!closeDisabled && !ref.current?.querySelector('form[aria-busy="true"]')) onClose();
  }
  function outsideDialog(clientX: number, clientY: number) {
    const rect = ref.current?.getBoundingClientRect();
    return !!rect && (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom);
  }
  return <dialog ref={ref} aria-labelledby={titleId} className={`cash-dialog${wide ? " cash-dialog-wide" : ""}`}
    onCancel={e => { e.preventDefault(); close(); }}
    onPointerDown={e => { backdropDown.current = e.target === e.currentTarget && outsideDialog(e.clientX, e.clientY); }}
    onClick={e => { if (backdropDown.current && e.target === e.currentTarget && outsideDialog(e.clientX, e.clientY)) close(); backdropDown.current = false; }}>
    <header>{showBack&&<button type="button" className="accounting-layer-back" disabled={closeDisabled} onClick={close}>← {backLabel}</button>}<h2 id={titleId}>{title}</h2><button type="button" className="modal-close-button" aria-label="닫기" disabled={closeDisabled} onClick={close}><X aria-hidden /></button></header>
    <div className="cash-dialog-body">{children}</div>
  </dialog>;
}
