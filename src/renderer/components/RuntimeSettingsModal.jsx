import { useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { Badge, Modal } from "./UiPrimitives.jsx";

export function RuntimeSettingsModal({
  runtime,
  updater,
  onApplyUpdate,
  applyingUpdate,
  onRuntimeUpdated,
  onClose,
  notify,
}) {
  const [busy, setBusy] = useState(false);

  async function handleRefresh() {
    setBusy(true);
    try {
      const updated = await getApi().refreshToolchain();
      onRuntimeUpdated(updated);
      notify("Toolchain refreshed.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectPear() {
    setBusy(true);
    try {
      const res = await getApi().selectPearExecutable();
      if (res && res.runtime) onRuntimeUpdated(res.runtime);
      if (res && !res.canceled) notify("Custom Pear binary selected.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPear() {
    setBusy(true);
    try {
      const res = await getApi().resetPearExecutable();
      if (res && res.runtime) onRuntimeUpdated(res.runtime);
      notify("Switched back to automatic system Pear detection.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const tools = (runtime && runtime.companionTools) || [];

  return (
    <Modal
      title="Pear* Runtime & Ecosystem Toolchain"
      onClose={onClose}
      footer={
        <button type="button" class="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div class="card-muted stack-sm">
        <div class="row-between">
          <div>
            <strong>Active Runtime Profile</strong>
            <div class="card-subtitle">
              {(runtime && runtime.profile && runtime.profile.label) || "Default"} · Uses your installed Pear CLI (never bundles stale runtimes)
            </div>
          </div>
          <Badge tone={runtime && runtime.pearAvailable ? "ok" : "danger"}>
            {runtime && runtime.pearAvailable
              ? `Pear v${runtime.pearVersion || "?"} (${runtime.pearSource || "system"})`
              : "Pear Not Found"}
          </Badge>
        </div>

        <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>
          {runtime && runtime.pearPath ? runtime.pearPath : "No valid Pear executable discovered in PATH or standard OS install folders."}
        </div>

        {runtime && runtime.capabilityReason ? (
          <div class="alert alert-info">{runtime.capabilityReason}</div>
        ) : null}

        {runtime && runtime.unknownSubcommands && runtime.unknownSubcommands.length > 0 ? (
          <div class="alert alert-info">
            Detected newer Pear commands outside Eopyrus&apos;s built-in baseline:{" "}
            <span class="mono">{runtime.unknownSubcommands.join(", ")}</span>. Use{" "}
            <strong>Open Pear Terminal</strong> to run them directly.
          </div>
        ) : null}

        <div class="row">
          <button type="button" class="btn btn-primary btn-sm" onClick={handleSelectPear} disabled={busy || (runtime && runtime.demo)}>
            Select Pear Executable…
          </button>
          <button
            type="button"
            class="btn btn-sm"
            onClick={handleResetPear}
            disabled={busy || (runtime && runtime.demo) || !(runtime && runtime.pearSource === "custom")}
          >
            Reset to System Auto-Detect
          </button>
          <button type="button" class="btn btn-sm" onClick={handleRefresh} disabled={busy}>
            {busy ? "Probing…" : "Re-scan Toolchain"}
          </button>
        </div>
      </div>

      {updater ? (
        <div class="card-muted stack-sm">
          <div class="row-between">
            <div>
              <strong>Eopyrus OTA Self-Updates (pear-runtime)</strong>
              <div class="card-subtitle">
                Current version: <span class="mono">v{updater.currentVersion || "0.1.0"}</span>
              </div>
            </div>
            <Badge tone={updater.status === "ready" || updater.enabled ? "ok" : updater.status === "error" ? "danger" : "neutral"}>
              {updater.status}
            </Badge>
          </div>
          {updater.upgradeLink ? (
            <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>
              Upgrade link: {updater.upgradeLink}
            </div>
          ) : null}
          {updater.reason ? <div class="field-hint">{updater.reason}</div> : null}
          {updater.error ? <div class="alert alert-danger">{updater.error}</div> : null}
          {updater.status === "ready" && onApplyUpdate ? (
            <div>
              <button type="button" class="btn btn-primary btn-sm" disabled={applyingUpdate} onClick={onApplyUpdate}>
                {applyingUpdate ? "Applying…" : "Apply Downloaded Update & Restart"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div class="stack-sm">
        <strong>Detected Ecosystem Tools</strong>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Status</th>
                <th>Source</th>
                <th>Location</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((tool) => (
                <tr key={tool.id}>
                  <td>
                    <strong>{tool.name}</strong>
                    <div class="mono text-muted">{tool.binary}</div>
                  </td>
                  <td>
                    {tool.available ? (
                      <Badge tone="ok">{tool.version ? `v${tool.version}` : "Ready"}</Badge>
                    ) : (
                      <Badge>Not Installed</Badge>
                    )}
                  </td>
                  <td>{tool.source || "—"}</td>
                  <td class="mono text-secondary" style={{ wordBreak: "break-all" }}>
                    {tool.path || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
