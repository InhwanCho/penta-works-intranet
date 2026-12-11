"use client";

/* eslint-disable @next/next/no-img-element -- Photos use authenticated URLs or local file previews. */
import { useEffect, useRef, useState } from "react";

export type Photo = { src: string; name: string };

export function ResearchPhotos({ photos }: { photos: Photo[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState(false);
  const current = index === null ? undefined : photos[index];
  const open = Boolean(current);
  useEffect(() => {
    const viewer = dialog.current;
    if (!open || !viewer) return;
    viewer.showModal();
    return () => viewer.close();
  }, [open]);

  function show(i: number) {
    setZoom(false);
    setIndex(i);
  }
  function move(step: number) {
    if (index !== null) show((index + step + photos.length) % photos.length);
  }
  return <>
    <div className="rn-photos">{photos.map((photo,i) => <button key={photo.src} type="button" aria-label={photo.name + " 확대 보기"} onClick={() => show(i)}>
      <img src={photo.src} alt="" loading="lazy" /><span>{photo.name}</span>
    </button>)}</div>
    {current && <dialog className="rn-viewer" ref={dialog} aria-label="사진 확대" onCancel={() => setIndex(null)}
      onClick={e => { if (e.target === e.currentTarget) setIndex(null); }}
      onKeyDown={e => {
        if (photos.length > 1 && ["ArrowLeft","ArrowRight"].includes(e.key)) {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}>
      <header><strong>{current.name}</strong><button type="button" autoFocus onClick={() => setIndex(null)}>닫기</button></header>
      <div className="rn-photo-stage" key={current.src}>
        <img src={current.src} alt={current.name} data-zoom={zoom} />
      </div>
      <footer>{photos.length > 1 && <button type="button" onClick={() => move(-1)}>이전 사진</button>}
        <span aria-live="polite">{(index ?? 0) + 1} / {photos.length}</span>
        {photos.length > 1 && <button type="button" onClick={() => move(1)}>다음 사진</button>}
        <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? "화면에 맞춤" : "2배 확대"}</button>
        <a href={current.src} download={current.name}>다운로드</a>
      </footer>
    </dialog>}
  </>;
}
