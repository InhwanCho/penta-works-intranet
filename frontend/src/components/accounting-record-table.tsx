"use client";

import { Children, Fragment, isValidElement, useCallback, useSyncExternalStore, type ComponentProps, type MouseEventHandler, type ReactElement, type ReactNode } from "react";
import { useAccountingStep } from "./use-accounting-step";
import { usePreferences } from "./preferences-provider";

function useScreenWidth(maxWidth: number) {
  const media = `screen and (max-width: ${maxWidth}px)`;
  const subscribe = useCallback((listener: () => void) => {
    if (!maxWidth) return () => {};
    const query = window.matchMedia(media);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, [maxWidth, media]);
  return useSyncExternalStore(subscribe, () => maxWidth > 0 && window.matchMedia(media).matches, () => false);
}
export function useAccountingCards() {
  return useScreenWidth(1024);
}

type Part = ReactElement<{children?: ReactNode; className?: string; label?: string; colSpan?: number; onDoubleClick?: MouseEventHandler<HTMLElement>; "aria-label"?: string}>;
function elements(children: ReactNode): Part[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<Part["props"]>(child)) return [];
    return child.type === Fragment ? elements(child.props.children) : [child];
  });
}
function heading(content: ReactNode): string {
  return Children.toArray(content).map(child => {
    if (!isValidElement<Part["props"]>(child)) return String(child);
    return child.props.label || (child.type === "input" ? "선택" : heading(child.props.children));
  }).join("");
}

// Both layouts share the same cells, filters and action handlers.
type RecordTableProps = ComponentProps<"table"> & {
  primary: number[];
  /** Wide tables can reuse the field labels on laptops without hiding desktop actions. */
  largeTextCardsUntil?: number;
};

export function AccountingRecordTable({primary, largeTextCardsUntil = 0, children, ...props}: RecordTableProps) {
  const { largeText } = usePreferences();
  const mobile = useAccountingCards();
  const [expanded,setExpanded]=useAccountingStep<string[]|null>(null);
  const laptop = useScreenWidth(largeText ? largeTextCardsUntil : 0);
  if (!mobile && !laptop) return <table {...props}>{children}</table>;
  const sections = elements(children);
  const header = sections.find(section => section.type === "thead");
  const headerRow = elements(header?.props.children).at(-1);
  const columns = elements(headerRow?.props.children);
  const filters = columns.filter(column => {
    const child = column.props.children;
    return isValidElement<Part["props"]>(child) && (child.props.label || child.type === "input");
  });
  return <div className="account-record-list" aria-label={props["aria-label"]}>
    {filters.length > 0 && <details className="account-record-filters"><summary>목록 필터 및 선택</summary><div>{filters.map((column,i) => <div key={i}>{heading(column.props.children) === "선택" ? <label>{column.props.children}전체 선택</label> : column.props.children}</div>)}</div></details>}
    {sections.filter(section => section.type === "tbody" || section.type === "tfoot").map((section, group) =>
      <div className="account-record-grid" data-totals={section.type === "tfoot" || undefined} key={group}>{elements(section.props.children).map(row => {
        const record=group+":"+String(row.key);
        let index = 0;
        const main: ReactNode[] = [], extra: ReactNode[] = [];
        for (const cell of elements(row.props.children)) {
          const start = index;
          index += cell.props.colSpan || 1;
          if (Children.count(cell.props.children) === 0) continue;
          const label = cell.props.colSpan && cell.props.colSpan > 1 ? "" : heading(columns[start]?.props.children);
          const field = <div key={start} className="account-record-field">
            <dt hidden={!label}>{label || "내용"}</dt><dd className={cell.props.className}>{cell.props.children}</dd>
          </div>;
          (!mobile || primary.includes(start) || section.type === "tfoot" || cell.props.colSpan ? main : extra).push(field);
        }
        return <article className="account-record" key={row.key} onDoubleClick={mobile ? undefined : row.props.onDoubleClick}>
          <dl>{main}</dl>
          {extra.length > 0 && <details open={expanded?.includes(record)??false}><summary onClick={event=>{
            if(event.currentTarget.closest('dialog,[role="dialog"]'))return;
            event.preventDefault();
            const next=expanded?.includes(record)?expanded.filter(k=>k!==record):[...(expanded??[]),record];
            setExpanded(next.length?next:null);
          }}>상세</summary><dl>{extra}</dl></details>}
        </article>;
      })}</div>)}
  </div>;
}
