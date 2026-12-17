"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

export function ResearchEntry({ name, folder = false, metadata, description, tags, published, columns, className = "", ...buttonProps }: ComponentProps<"button"> & {
  name: string;
  folder?: boolean;
  metadata: ReactNode;
  description?: string;
  tags?: string[];
  published?: boolean;
  columns?: { author: string; updatedAt?: string | null };
}) {
  const date = columns?.updatedAt ? new Date(columns.updatedAt) : null;
  return <button type="button" {...buttonProps} className={`research-kifu-open ${columns ? "research-kifu-column-entry" : ""} ${className}`}>
    <span className={`research-kifu-icon${folder ? " research-kifu-folder" : ""}`} aria-hidden="true">{folder ? "" : "▤"}</span>
    <span className="research-kifu-content">
      <strong className="research-kifu-title">{name}</strong>
      {(metadata || published) && <span className="research-kifu-meta">
        {metadata}
        {published && <span className="research-public-badge">公開中</span>}
      </span>}
      {description && <span className="research-kifu-description">{description}</span>}
      {Boolean(tags?.length) && <span className="research-public-tags">
        {tags?.map(tag => <span key={tag}>#{tag}</span>)}
      </span>}
    </span>
    {columns && <><span className="research-kifu-author"><span className="research-column-label">作成者 </span>{columns.author}</span><span className="research-kifu-date"><span className="research-column-label">最終更新日 </span>{date && Number.isFinite(date.getTime()) ? <time dateTime={columns.updatedAt!}>{new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date)}</time> : '—'}</span></>}
  </button>;
}

export function ResearchEntryActions({ name, children, disabled }: {
  name: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      if (rootRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return <div ref={rootRef} className="research-kifu-actions">
    <button ref={triggerRef} type="button" aria-label={`${name}の操作メニュー`} aria-expanded={open} disabled={disabled}
      onClick={() => setOpen(value => !value)}>⋯</button>
    {open && <div className="research-folder-menu" aria-label={`${name}の操作`} onClick={event => {
      if ((event.target as HTMLElement).closest("button")) {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    }}>{children}</div>}
  </div>;
}
