"use client";

import { useEffect } from "react";

export function useAccountingInputViewport(active: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const mobile = window.matchMedia("(max-width: 1024px)");
    const style = document.documentElement.style;
    let frame = 0;

    function reset() {
      style.removeProperty("--accounting-visible-height");
      style.removeProperty("--accounting-visible-top");
      style.removeProperty("--accounting-covered-bottom");
    }

    function update() {
      if (!viewport || !mobile.matches || viewport.scale !== 1) {
        reset();
        return;
      }
      style.setProperty("--accounting-visible-height", viewport.height + "px");
      style.setProperty("--accounting-visible-top", viewport.offsetTop + "px");
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      style.setProperty("--accounting-covered-bottom", covered + "px");
    }

    function onResize() {
      update();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!mobile.matches || !viewport || viewport.scale !== 1 ||
            !(field instanceof HTMLElement) || !field.matches("input, textarea") ||
            !field.closest(".accounting-office, .cash-dialog, .tax-modal")) return;
        const rect = field.getBoundingClientRect();
        const header = field.closest(".cash-dialog, .tax-modal")?.querySelector(":scope > header");
        const top = Math.max(viewport.offsetTop, header?.getBoundingClientRect().bottom ?? 0);
        if (rect.top < top || rect.bottom > viewport.offsetTop + viewport.height) {
          field.scrollIntoView({ block: "center", inline: "nearest" });
        }
      });
    }

    update();
    viewport.addEventListener("resize", onResize);
    viewport.addEventListener("scroll", update);
    mobile.addEventListener("change", onResize);
    return () => {
      viewport.removeEventListener("resize", onResize);
      viewport.removeEventListener("scroll", update);
      mobile.removeEventListener("change", onResize);
      cancelAnimationFrame(frame);
      reset();
    };
  }, [active]);
}
