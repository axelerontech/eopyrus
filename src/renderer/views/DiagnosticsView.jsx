import { useEffect, useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { formatBytes, formatRelativeTime, formatTimestamp } from "../lib/format.js";
import { Badge, LinkChip, MetricCard } from "../components/UiPrimitives.jsx";

export function DiagnosticsView({ onInspectLink, onOpenTerminal, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showModules, setShowModules] = useState(false);

  useEffect(() => {
    void loadDiagnostics();
  }, []);

  async function loadDiagnostics() {
    setLoading(true);
    try {
      const result = await getApi().getDiagnostics();
      setData(result);
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleExport() {
    try {
      const res = await getApi().exportDiagnostics();
      if (!res.canceled) notify(`Saved redacted diagnostics to ${res.path}.`, "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function handleClearCoreGroup(group) {
    try {
      const prep = await getApi().prepareApplicationReset({
        link: group.driveLink,
        name: group.name || group.driveLink,
        force: group.writable,
      });
      const res = await getApi().confirmApplicationReset({ token: prep.token });
      if (res && res.reset) {
        notify("Cores cleared.", "success");
        await loadDiagnostics();
      } else {
        notify("Core cleanup cancelled.", "info");
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  if (!data) {
    return (
      <div class="card">
        {loading ? "Collecting Pear runtime and Corestore diagnostics…" : "Click Refresh to load diagnostics."}
      </div>
    );
  }

  const modules = Object.entries((data.versions && data.versions.modules) || {});

  return (
    <div class="stack">
      <div class="card row-between">
        <div>
          <h2 class="card-title">Diagnostics & Corestore Storage</h2>
          <p class="card-subtitle">
            Snapshot collected {formatRelativeTime(data.generatedAt)} · Platform {data.runtime.platform}/{data.runtime.arch}
          </p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm" onClick={loadDiagnostics} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" class="btn btn-sm" onClick={handleExport}>
            Export Redacted JSON…
          </button>
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => onOpenTerminal({ hintCommand: "pear sidecar" })}
          >
            Sidecar Terminal
          </button>
        </div>
      </div>

      {data.errors && data.errors.length > 0 ? (
        <div class="alert alert-warn stack-sm">
          <strong>Runtime Probe Notes</strong>
          {data.errors.map((err, idx) => (
            <div key={idx}>• {err}</div>
          ))}
        </div>
      ) : null}

      <div class="grid-4">
        <MetricCard
          label="Pear Runtime"
          value={data.versions.runtimes.pear || data.runtime.pearVersion || "Unavailable"}
          detail={data.versions.runtimes.bare ? `Bare v${data.versions.runtimes.bare}` : "Bare version unknown"}
        />
        <MetricCard
          label="Total Cores"
          value={data.cores.count}
          detail={`${data.cores.writable} writable · ${data.cores.groups.length} drive group(s)`}
        />
        <MetricCard
          label="Corestore Size"
          value={formatBytes(data.cores.byteLength)}
          detail="Combined metadata + blobs"
        />
        <MetricCard
          label="Active Daemons"
          value={(data.services.activeSeeds || 0) + (data.services.activeInfra || 0)}
          detail={`${data.services.activeSeeds || 0} seed · ${data.services.activeInfra || 0} infra`}
        />
      </div>

      {/* Grouped Corestore Breakdown */}
      <div class="card stack-sm">
        <h3 class="card-title">Corestore Breakdown (Drive + Blobs Paired)</h3>
        {data.cores.groups.length === 0 ? (
          <div class="text-muted">No local Hypercores reported.</div>
        ) : (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Drive / App</th>
                  <th>Writable</th>
                  <th>DB Core</th>
                  <th>Blobs Core</th>
                  <th>Total Size</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.cores.groups.map((group) => (
                  <tr key={group.driveLink}>
                    <td>
                      <strong>{group.name || "Unnamed Drive"}</strong>
                      <div style={{ marginTop: "3px" }}>
                        <LinkChip link={group.driveLink} onInspect={onInspectLink} notify={notify} />
                      </div>
                    </td>
                    <td>
                      {group.writable ? <Badge tone="warn">Writable</Badge> : <Badge>Read-Only</Badge>}
                    </td>
                    <td class="mono text-secondary">
                      {group.dbCore ? `len ${group.dbCore.length} (${formatBytes(group.dbCore.byteLength)})` : "—"}
                    </td>
                    <td class="mono text-secondary">
                      {group.blobsCore ? `len ${group.blobsCore.length} (${formatBytes(group.blobsCore.byteLength)})` : "—"}
                    </td>
                    <td><strong>{formatBytes(group.totalBytes)}</strong></td>
                    <td>
                      <button
                        type="button"
                        class="btn btn-danger btn-sm"
                        onClick={() => handleClearCoreGroup(group)}
                      >
                        Clear
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Versions & Storage Paths */}
      <div class="grid-2">
        <div class="card stack-sm">
          <div class="row-between">
            <h3 class="card-title" style={{ margin: 0 }}>Libraries & Bundled Modules</h3>
            {modules.length > 0 ? (
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setShowModules(!showModules)}>
                {showModules ? "Hide Modules" : `Show ${modules.length} Modules`}
              </button>
            ) : null}
          </div>
          <div class="row">
            {Object.entries(data.versions.libraries || {}).map(([lib, ver]) => (
              <Badge key={lib} tone="info">{lib} {ver}</Badge>
            ))}
            <Badge>Node {data.runtime.nodeVersion}</Badge>
            {data.runtime.electronVersion ? <Badge>Electron {data.runtime.electronVersion}</Badge> : null}
          </div>
          {showModules ? (
            <div class="table-wrap" style={{ maxHeight: "220px", overflowY: "auto" }}>
              <table class="table">
                <thead>
                  <tr>
                    <th>Module</th>
                    <th>Version</th>
                  </tr>
                </thead>
                <tbody>
                  {modules.map(([name, ver]) => (
                    <tr key={name}>
                      <td class="mono">{name}</td>
                      <td class="mono text-secondary">{ver}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        <div class="card stack-sm">
          <h3 class="card-title">Storage Locations</h3>
          <div>
            <div class="field-label">Pear Platform Storage</div>
            <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{data.storage.pearDir || "—"}</div>
          </div>
          <div>
            <div class="field-label">Eopyrus Dashboard Metadata</div>
            <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{data.storage.pyrusDataDir || "—"}</div>
          </div>
          <div>
            <div class="field-label">Active Pear Binary</div>
            <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{data.runtime.pearPath || "Not detected"}</div>
          </div>
        </div>
      </div>

      {/* Operations History */}
      <div class="card stack-sm">
        <h3 class="card-title">Operations Log ({data.operations.length})</h3>
        {data.operations.length === 0 ? (
          <div class="text-muted">No operations recorded.</div>
        ) : (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>State</th>
                  <th>Started</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.operations.map((op) => (
                  <tr key={op.id}>
                    <td>
                      <strong>{op.label || op.kind}</strong>
                      <div class="mono text-muted">{op.kind}</div>
                    </td>
                    <td>
                      <Badge
                        tone={
                          op.state === "succeeded"
                            ? "ok"
                            : op.state === "running"
                              ? "info"
                              : op.state === "failed"
                                ? "danger"
                                : "warn"
                        }
                      >
                        {op.state}
                      </Badge>
                    </td>
                    <td title={formatTimestamp(op.startedAt)}>{formatRelativeTime(op.startedAt)}</td>
                    <td class="text-secondary">{op.error || op.summary || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
