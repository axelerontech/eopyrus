export function ToastHost({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) return null;
  return (
    <div class="toast-host" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} class={`toast ${toast.tone || "info"}`}>
          <div>{toast.message}</div>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
