import { useState } from "preact/hooks";
import { copyToClipboard } from "../lib/api.js";
import { shortLink } from "../lib/format.js";

export function Badge({ tone = "neutral", children }) {
  const toneClass =
    tone === "ok"
      ? "badge-ok"
      : tone === "info"
        ? "badge-info"
        : tone === "warn"
          ? "badge-warn"
          : tone === "danger"
            ? "badge-danger"
            : "";
  return <span class={`badge ${toneClass}`}>{children}</span>;
}

export function CopyButton({ text, label = "Copy", notify }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (!text) return;
    try {
      await copyToClipboard(text);
      setCopied(true);
      if (notify) notify("Copied to clipboard.", "success");
      setTimeout(() => setCopied(false), 1600);
    } catch {
      if (notify) notify("Could not copy to clipboard.", "error");
    }
  }

  return (
    <button
      type="button"
      class="btn btn-sm"
      onClick={handleCopy}
      disabled={!text}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

export function LinkChip({ link, onInspect, notify }) {
  if (!link) return <span class="text-muted">—</span>;
  return (
    <span class="link-chip" title={link}>
      <span class="link-chip-text">{shortLink(link)}</span>
      <CopyButton text={link} label="Copy" notify={notify} />
      {onInspect ? (
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onClick={() => onInspect(link)}
        >
          Inspect
        </button>
      ) : null}
    </span>
  );
}

export function MetricCard({ label, value, detail }) {
  return (
    <div class="metric-card">
      <div class="metric-label">{label}</div>
      <div class="metric-value">{value}</div>
      {detail ? <div class="metric-detail">{detail}</div> : null}
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div class="empty-state">
      <strong>{title}</strong>
      {description ? <div class="card-subtitle">{description}</div> : null}
      {action ? <div style={{ marginTop: "6px" }}>{action}</div> : null}
    </div>
  );
}

export function DiffViewer({ unified }) {
  if (!unified) return null;
  const lines = String(unified).split("\n");
  return (
    <div class="diff-viewer">
      {lines.map((line, index) => {
        const cls =
          line.startsWith("+++") || line.startsWith("---")
            ? "meta"
            : line.startsWith("+")
              ? "add"
              : line.startsWith("-")
                ? "del"
                : "";
        return (
          <div key={index} class={`diff-line ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }) {
  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="modal-panel">
        <div class="row-between">
          <h2 class="card-title" style={{ margin: 0, fontSize: "16px" }}>
            {title}
          </h2>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>
        {children}
        {footer ? <div class="row" style={{ justifyContent: "flex-end" }}>{footer}</div> : null}
      </div>
    </div>
  );
}
