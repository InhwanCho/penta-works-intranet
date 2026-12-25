"use client";

import { useId, useRef, useState, type ReactNode } from "react";

export const photoPdf = "image/jpeg,image/png,image/gif,image/webp,application/pdf";

type Props = {
  title: string;
  buttonText?: string;
  accept: string;
  names?: string[];
  disabled?: boolean;
  required?: boolean;
  multiple?: boolean;
  className?: string;
  children?: ReactNode;
  onFiles: (files: File[]) => void;
};

export function acceptsFile(file: File, accept: string) {
  return accept.split(",").some(type =>
    type.startsWith(".") ? file.name.toLowerCase().endsWith(type) : type === file.type);
}

export function FilePicker({ title, buttonText, accept, names = [], multiple, disabled, required, className = "", children, onFiles }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  function select(list: FileList) {
    const field = input.current;
    if (!field || field.matches(":disabled")) return;
    const files = Array.from(list);
    if (!files.length) return;
    // The form owns the selection. Clear the native value so a removed file can be picked again.
    field.value = "";
    if (!multiple && files.length > 1) return setError("한 번에 파일 1개만 첨부할 수 있습니다.");
    if (files.some(file => !acceptsFile(file, accept))) {
      return setError("지원하지 않는 파일입니다. 허용 형식은 " + accept.replaceAll("image/", "").replaceAll("application/", "").split(",").join(", ") + "입니다.");
    }
    setError("");
    onFiles(files);
  }

  return <div className={`file-picker ${className}`} data-dragging={dragging}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      const blocked = input.current?.matches(":disabled");
      event.dataTransfer.dropEffect = blocked ? "none" : "copy";
      setDragging(!blocked);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
    }}
    onDrop={event => {
      event.preventDefault();
      event.stopPropagation();
      setDragging(false);
      select(event.dataTransfer.files);
    }}>
    <span>{title}</span>
    <div className="file-controls">
      <input id={id} ref={input} type="file" aria-label={title} aria-describedby={id+"-hint"}
        accept={accept} multiple={multiple} disabled={disabled} required={required && !names.length}
        onChange={event => { if (event.target.files) select(event.target.files); }} />
      <label htmlFor={id} className="file-action">{buttonText ?? "파일 선택"}</label>
      <label htmlFor={id} className="file-name" aria-live="polite" title={names.join("\n")}>
        {names.length > 1 ? `${names.length}개 파일 선택됨` : names[0] || "선택된 파일 없음"}
      </label>
    </div>
    <small id={id+"-hint"}>{children && <span className="file-description">{children}</span>}<span className="file-drop-tip">파일을 여기로 끌어다 놓아도 됩니다.</span></small>
    {error && <small role="alert" className="error">{error}</small>}
  </div>;
}
