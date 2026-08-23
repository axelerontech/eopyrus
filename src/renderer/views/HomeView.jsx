import { getApi, unwrapError } from "../lib/api.js";
import { formatRelativeTime, formatSpeed, formatTimestamp } from "../lib/format.js";
import { Badge, EmptyState, MetricCard } from "../components/UiPrimitives.jsx";

export function HomeView({
  runtime,
  projects,
  seeds,
  infraServices,
  applications,
  operations,
  onNavigate,
  onOpenProject,
  onAddProject,
  onOpenTerminal,
  onOpenRuntimeSettings,
  onReloadOperations,
  notify,
}) {
  const runningSeeds = seeds.filter((s) => s.state === "running");
  const runningInfra = infraServices.filter((s) => s.state === "running");
  const runningOps = operations.filter((op) => op.state === "running" || op.state === "queued");
  const availableTools = ((runtime && runtime.companionTools) || []).filter((t) => t.available);

  async function handleCancelOperation(id) {
    try {
      await getApi().cancelOperation({ id });
      notify("Cancellation requested.", "info");
      onReloadOperations();
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  return (
    <div class="stack">
      <div class="card row-between">
        <div class="stack-sm" style={{ gap: "4px" }}>
          <div class="row">
            <h2 class="card-title" style={{ margin: 0 }}>Pear* Ecosystem Control Plane</h2>
            {runtime && runtime.pearAvailable ? (
              <Badge tone="ok">Pear v{runtime.pearVersion}</Badge>
            ) : (
              <Badge tone="danger">Pear Not Detected</Badge>
            )}
            {runtime && runtime.bareVersion ? (
              <Badge tone="info">Bare v{runtime.bareVersion}</Badge>
            ) : null}
          </div>
          <p class="card-subtitle">
            {runtime && runtime.pearAvailable
              ? `${availableTools.length} ecosystem CLI tool(s) ready · Click the runtime indicator anytime to inspect or switch Pear versions.`
              : "Install Pear CLI or select your local executable in Runtime Settings to enable live operations."}
          </p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-primary" onClick={onAddProject}>
            + Add Project
          </button>
          <button type="button" class="btn" onClick={() => onNavigate("applications")}>
            Inspect Link
          </button>
          <button type="button" class="btn" onClick={() => onNavigate("tools")}>
            Tool Wizard
          </button>
          <button type="button" class="btn" onClick={() => onOpenTerminal({})}>
            Open Pear Terminal
          </button>
        </div>
      </div>

      {runtime && !runtime.pearAvailable ? (
        <div class="alert alert-warn row-between">
          <div>
            <strong>Pear executable not found.</strong> Eopyrus searched your PATH and standard OS install paths.
          </div>
          <button type="button" class="btn btn-sm" onClick={onOpenRuntimeSettings}>
            Configure Pear Path
          </button>
        </div>
      ) : null}

      <div class="grid-4">
        <MetricCard
          label="Tracked Projects"
          value={projects.length}
          detail="Local Pear & Bare workspaces"
        />
        <MetricCard
          label="Active Network"
          value={runningSeeds.length + runningInfra.length}
          detail={`${runningSeeds.length} seed(s) · ${runningInfra.length} blind peer/relay`}
        />
        <MetricCard
          label="Pear Apps & Drives"
          value={applications.length}
          detail={`${applications.filter((a) => a.source !== "corestore").length} installed · ${applications.filter((a) => a.source === "corestore").length} in Corestore`}
        />
        <MetricCard
          label="Operations"
          value={runningOps.length > 0 ? `${runningOps.length} active` : operations.length}
          detail={runningOps.length > 0 ? "In-flight tasks" : "Recent recorded runs"}
        />
      </div>

      <div class="grid-2">
        <div class="card stack-sm">
          <div class="row-between">
            <h3 class="card-title" style={{ margin: 0 }}>Projects</h3>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate("projects")}>
              View All →
            </button>
          </div>
          {projects.length === 0 ? (
            <EmptyState
              title="No projects tracked yet"
              description="Add a local Pear or Bare repository to manage release lines, builds, multisig, and config diffs."
              action={
                <button type="button" class="btn btn-primary btn-sm" onClick={onAddProject}>
                  + Add Local Project
                </button>
              }
            />
          ) : (
            <div class="stack-sm">
              {projects.slice(0, 5).map((project) => (
                <button
                  key={project.id}
                  type="button"
                  class="list-item"
                  onClick={() => onOpenProject(project.id)}
                >
                  <div class="row-between">
                    <strong>{project.productName || project.name}</strong>
                    <div class="row" style={{ gap: "6px" }}>
                      {project.packageVersion ? <Badge>v{project.packageVersion}</Badge> : null}
                      {project.detected && project.detected.templateShape ? (
                        <Badge tone="info">{project.detected.templateShape}</Badge>
                      ) : null}
                    </div>
                  </div>
                  <div class="mono text-muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {project.canonicalPath}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div class="card stack-sm">
          <div class="row-between">
            <h3 class="card-title" style={{ margin: 0 }}>Active Network & Infra</h3>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate("network")}>
              Manage Network →
            </button>
          </div>
          {runningSeeds.length === 0 && runningInfra.length === 0 ? (
            <EmptyState
              title="No active background daemons"
              description="Start a Pear seed, blind peer, or blind relay to keep releases online and reachable across NATs."
              action={
                <button type="button" class="btn btn-sm" onClick={() => onNavigate("network")}>
                  Open Network & Infra
                </button>
              }
            />
          ) : (
            <div class="stack-sm">
              {runningSeeds.map((seed) => (
                <div key={seed.id} class="card-muted row-between">
                  <div>
                    <div class="row" style={{ gap: "6px" }}>
                      <span class="status-dot ok" />
                      <strong>{seed.label || seed.name}</strong>
                    </div>
                    <div class="field-hint">
                      {seed.peerCount || 0} peer(s) · ↑ {formatSpeed(seed.uploadSpeed)}
                    </div>
                  </div>
                  <Badge tone="ok">Seeding</Badge>
                </div>
              ))}
              {runningInfra.map((svc) => (
                <div key={svc.id} class="card-muted row-between">
                  <div>
                    <div class="row" style={{ gap: "6px" }}>
                      <span class="status-dot ok" />
                      <strong>{svc.label}</strong>
                    </div>
                    <div class="field-hint">{svc.kind} · {svc.connections || 0} connection(s)</div>
                  </div>
                  <Badge tone="info">Running</Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div class="card stack-sm">
        <div class="row-between">
          <h3 class="card-title" style={{ margin: 0 }}>Recent Operations</h3>
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate("diagnostics")}>
            Full Log →
          </button>
        </div>
        {operations.length === 0 ? (
          <div class="text-muted">No operations recorded yet.</div>
        ) : (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Operation</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th>Details</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {operations.slice(0, 8).map((op) => (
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
                            : op.state === "running" || op.state === "queued"
                              ? "info"
                              : op.state === "cancelled" || op.state === "interrupted"
                                ? "warn"
                                : "danger"
                        }
                      >
                        {op.state}
                      </Badge>
                    </td>
                    <td title={formatTimestamp(op.startedAt)}>{formatRelativeTime(op.startedAt)}</td>
                    <td class="text-secondary">{op.error || op.summary || "—"}</td>
                    <td>
                      {op.state === "running" || op.state === "queued" ? (
                        <button
                          type="button"
                          class="btn btn-danger btn-sm"
                          onClick={() => handleCancelOperation(op.id)}
                        >
                          Cancel
                        </button>
                      ) : null}
                    </td>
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
