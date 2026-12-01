"use client";

import { useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { X } from "lucide-react";

type Props = Omit<ComponentPropsWithoutRef<"input">, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel?: string;
  wrapperClassName?: string;
  leading?: ReactNode;
};

export function SearchField({ value, onValueChange, clearLabel = "검색어 지우기", wrapperClassName, leading, ...inputProps }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return <span className={wrapperClassName ? `clearable-search ${wrapperClassName}` : "clearable-search"}>
    {leading}
    <input {...inputProps} ref={input} type="search" value={value} onChange={event => onValueChange(event.target.value)} />
    {value && <button type="button" className="search-clear-button" aria-label={clearLabel} onClick={() => {
      onValueChange("");
      input.current?.focus();
    }}><X aria-hidden size={15} /></button>}
  </span>;
}
