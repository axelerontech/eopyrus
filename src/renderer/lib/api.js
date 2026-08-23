export function getApi() {
  if (!window.pyrus) {
    throw new Error("Eopyrus preload bridge is unavailable.");
  }
  return window.pyrus;
}

export function unwrapError(error) {
  if (!error) return "An unexpected error occurred.";
  const raw = typeof error === "string" ? error : error.message || String(error);
  // Strip Electron IPC prefix ("Error invoking remote method '...': Error: ...")
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(?:[A-Za-z]*Error:\s*)?/u, "");
  return cleaned || "Operation failed.";
}

export async function copyToClipboard(text) {
  const api = getApi();
  await api.writeClipboard(String(text || ""));
}
