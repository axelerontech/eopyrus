import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { getApi, unwrapError } from "./lib/api.js";
import { ToastHost } from "./components/ToastHost.jsx";
import { RuntimeSettingsModal } from "./components/RuntimeSettingsModal.jsx";
import { HomeView } from "./views/HomeView.jsx";
import { ProjectsView } from "./views/ProjectsView.jsx";
import { NetworkView } from "./views/NetworkView.jsx";
import { ApplicationsView } from "./views/ApplicationsView.jsx";
import { ToolsWizardView } from "./views/ToolsWizardView.jsx";
import { DiagnosticsView } from "./views/DiagnosticsView.jsx";

const NAV_ITEMS = [
  { id: "home", label: "Home" },
  { id: "projects", label: "Projects" },
  { id: "network", label: "Network & Infra" },
  { id: "applications", label: "Apps & Links" },
  { id: "tools", label: "Tool Wizard" },
  { id: "diagnostics", label: "Diagnostics" },
];

export function App() {
  const [route, setRoute] = useState("home");
  const [runtime, setRuntime] = useState(null);
  const [updater, setUpdater] = useState(null);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [seeds, setSeeds] = useState([]);
  const [infraServices, setInfraServices] = useState([]);
  const [applications, setApplications] = useState([]);
  const [operations, setOperations] = useState([]);
  const [inspectLinkDraft, setInspectLinkDraft] = useState("");
  const [runtimeModalOpen, setRuntimeModalOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [processEvents, setProcessEvents] = useState([]);
  const [activeRunId, setActiveRunId] = useState(null);
  const toastSeq = useRef(0);

  const notify = useCallback((message, tone = "info") => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-3), { id, message: String(message), tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const reloadProjects = useCallback(async () => {
    try {
      const list = await getApi().listProjects();
      setProjects(list || []);
      setSelectedProjectId((current) => {
        if (current && (list || []).some((p) => p.id === current)) return current;
        return list && list[0] ? list[0].id : null;
      });
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }, [notify]);

  const reloadNetwork = useCallback(async () => {
    try {
      const [s, infra] = await Promise.all([
        getApi().listSeeds(),
        getApi().listInfraServices(),
      ]);
      setSeeds(s || []);
      setInfraServices(infra || []);
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }, [notify]);

  const reloadApplications = useCallback(async () => {
    try {
      const list = await getApi().listApplications();
      setApplications(list || []);
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }, [notify]);

  const reloadOperations = useCallback(async () => {
    try {
      const list = await getApi().listOperations();
      setOperations(list || []);
    } catch {
      // Non-fatal background refresh.
    }
  }, []);

  useEffect(() => {
    const api = getApi();
    let mounted = true;

    async function bootstrap() {
      try {
        const [rt, upd, proj, s, infra, apps, ops] = await Promise.all([
          api.getRuntime(),
          api.getUpdaterState().catch(() => null),
          api.listProjects(),
          api.listSeeds(),
          api.listInfraServices(),
          api.listApplications(),
          api.listOperations(),
        ]);
        if (!mounted) return;
        setRuntime(rt);
        setUpdater(upd);
        setProjects(proj || []);
        if (proj && proj[0]) setSelectedProjectId(proj[0].id);
        setSeeds(s || []);
        setInfraServices(infra || []);
        setApplications(apps || []);
        setOperations(ops || []);
      } catch (err) {
        if (mounted) notify(unwrapError(err), "error");
      } finally {
        void api.smokeReady().catch(() => {});
      }
    }

    void bootstrap();

    const offDomain = api.onDomainEvent((event) => {
      if (!mounted || !event) return;
      if (event.type === "runtime-changed" && event.runtime) {
        setRuntime(event.runtime);
      } else if (event.type === "updater-state" && event.updater) {
        setUpdater(event.updater);
      } else if (event.type === "projects-changed") {
        void reloadProjects();
      } else if (event.type === "seed-update" && event.seed) {
        setSeeds((prev) => {
          const exists = prev.some((s) => s.id === event.seed.id);
          return exists
            ? prev.map((s) => (s.id === event.seed.id ? event.seed : s))
            : [event.seed, ...prev];
        });
      } else if (event.type === "infra-update" && event.service) {
        setInfraServices((prev) => {
          const exists = prev.some((s) => s.id === event.service.id);
          return exists
            ? prev.map((s) => (s.id === event.service.id ? event.service : s))
            : [event.service, ...prev];
        });
      } else if (event.type === "operation" && event.operation) {
        setOperations((prev) => {
          const exists = prev.some((op) => op.id === event.operation.id);
          return exists
            ? prev.map((op) => (op.id === event.operation.id ? event.operation : op))
            : [event.operation, ...prev].slice(0, 100);
        });
      } else if (event.type === "applications-changed") {
        void reloadApplications();
      }
    });

    const offProcess = api.onProcessEvent((event) => {
      if (!mounted || !event) return;
      setProcessEvents((prev) => [...prev.slice(-400), event]);
      if (event.type === "exited" || event.type === "cancelled") {
        setActiveRunId((current) => (current === event.runId ? null : current));
      }
    });

    return () => {
      mounted = false;
      offDomain();
      offProcess();
    };
  }, [notify, reloadProjects, reloadApplications]);

  // Global keyboard shortcuts: Cmd/Ctrl+1..6 workspaces, Cmd/Ctrl+, Runtime Settings, Esc closes modal
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape" && runtimeModalOpen) {
        event.preventDefault();
        setRuntimeModalOpen(false);
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey || event.shiftKey) return;
      if (event.key === ",") {
        event.preventDefault();
        setRuntimeModalOpen(true);
        return;
      }
      const num = Number(event.key);
      if (num >= 1 && num <= NAV_ITEMS.length) {
        event.preventDefault();
        setRoute(NAV_ITEMS[num - 1].id);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [runtimeModalOpen]);

  async function handleApplyUpdate() {
    setApplyingUpdate(true);
    try {
      await getApi().applyUpdate();
      notify("Update applied — relaunching Eopyrus…", "success");
      await getApi().relaunchAfterUpdate();
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setApplyingUpdate(false);
    }
  }

  async function handleAddProject() {
    try {
      const res = await getApi().addProject({});
      if (res && res.demoNotice) {
        notify(res.demoNotice, "info");
        return;
      }
      if (res && !res.canceled && res.project) {
        await reloadProjects();
        setSelectedProjectId(res.project.id);
        setRoute("projects");
        notify(`Added ${res.project.productName || res.project.name}.`, "success");
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function handleOpenTerminal(options = {}) {
    try {
      const res = await getApi().openTerminal(options);
      if (res && res.demoMessage) {
        notify(res.demoMessage, "info");
      } else {
        notify("Opened Pear Terminal.", "success");
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  function handleInspectLink(link) {
    setInspectLinkDraft(link);
    setRoute("applications");
  }

  function handleOpenProject(projectId) {
    setSelectedProjectId(projectId);
    setRoute("projects");
  }

  const runningNetCount =
    seeds.filter((s) => s.state === "running").length
    + infraServices.filter((s) => s.state === "running").length;

  const currentNav = NAV_ITEMS.find((item) => item.id === route) || NAV_ITEMS[0];

  return (
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">◉</div>
          <div>
            <div class="brand-name">Eopyrus</div>
            <div class="brand-sub">Eye of Pyrus · Pear / Hyper / Bare</div>
          </div>
        </div>

        <nav class="nav-list" aria-label="Primary workspaces">
          {NAV_ITEMS.map((item, idx) => {
            const count =
              item.id === "projects" && projects.length > 0
                ? projects.length
                : item.id === "network" && runningNetCount > 0
                  ? runningNetCount
                  : null;
            const modLabel = runtime && runtime.platform === "darwin" ? `⌘${idx + 1}` : `^${idx + 1}`;
            return (
              <button
                key={item.id}
                type="button"
                class={`nav-item ${route === item.id ? "active" : ""}`}
                onClick={() => setRoute(item.id)}
                title={`${item.label} (${modLabel})`}
              >
                <span>{item.label}</span>
                <span class="row" style={{ gap: "6px" }}>
                  {count !== null ? <span class="nav-count">{count}</span> : null}
                  <span class="kbd-hint">{modLabel}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div class="sidebar-footer">
          <button
            type="button"
            class="btn"
            style={{ width: "100%" }}
            onClick={() => handleOpenTerminal({ projectId: selectedProjectId })}
          >
            &gt;_ Open Pear Terminal
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            style={{ width: "100%" }}
            onClick={() => setRuntimeModalOpen(true)}
          >
            Runtime &amp; Toolchain Settings
          </button>
        </div>
      </aside>

      <div class="main-column">
        {runtime && runtime.demo ? (
          <div class="demo-banner">
            <strong>Demo Mode</strong> — Exploring simulated Pear v3.8.0 ecosystem data. No real Pear commands are executed.
          </div>
        ) : null}

        {updater && ["scheduled", "updating", "ready", "applying", "applied"].includes(updater.status) ? (
          <div class="update-banner">
            <div>
              <strong>Pear OTA Self-Update:</strong>{" "}
              {updater.status === "scheduled"
                ? `Update detected — scheduled in ~${Math.max(1, Math.round((updater.scheduledDelayMs || 0) / 60000))}m.`
                : updater.status === "updating"
                  ? "Downloading Eopyrus update over Hyperswarm…"
                  : updater.status === "applying"
                    ? "Applying update to application bundle…"
                    : updater.status === "applied"
                      ? "Update applied! Restart Eopyrus to launch the new version."
                      : "A newer version of Eopyrus is downloaded and ready to install."}
            </div>
            {updater.status === "ready" ? (
              <button type="button" class="btn btn-primary btn-sm" disabled={applyingUpdate} onClick={handleApplyUpdate}>
                {applyingUpdate ? "Applying…" : "Apply & Restart"}
              </button>
            ) : updater.status === "applied" ? (
              <button type="button" class="btn btn-primary btn-sm" onClick={() => getApi().relaunchAfterUpdate()}>
                Restart Now
              </button>
            ) : null}
          </div>
        ) : null}

        <header class="topbar">
          <div class="topbar-left">
            <h1 class="topbar-title">{currentNav.label}</h1>
          </div>
          <div class="topbar-actions">
            <button
              type="button"
              class="runtime-pill"
              onClick={() => setRuntimeModalOpen(true)}
              title="Inspect Pear toolchain, Bare version, or select custom Pear executable"
            >
              <span
                class={`status-dot ${
                  runtime && runtime.pearAvailable
                    ? "ok"
                    : runtime === null
                      ? "warn"
                      : "err"
                }`}
              />
              <span>
                {runtime === null
                  ? "Checking Pear…"
                  : runtime.pearAvailable
                    ? `Pear v${runtime.pearVersion || "?"}${runtime.bareVersion ? ` · Bare v${runtime.bareVersion}` : ""}`
                    : "Pear Not Found"}
              </span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => handleOpenTerminal({ projectId: selectedProjectId })}
            >
              Pear Terminal
            </button>
          </div>
        </header>

        <main class="workspace-content">
          {route === "home" ? (
            <HomeView
              runtime={runtime}
              projects={projects}
              seeds={seeds}
              infraServices={infraServices}
              applications={applications}
              operations={operations}
              onNavigate={setRoute}
              onOpenProject={handleOpenProject}
              onAddProject={handleAddProject}
              onOpenTerminal={handleOpenTerminal}
              onOpenRuntimeSettings={() => setRuntimeModalOpen(true)}
              onReloadOperations={reloadOperations}
              notify={notify}
            />
          ) : null}

          {route === "projects" ? (
            <ProjectsView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onAddProject={handleAddProject}
              onProjectsChanged={reloadProjects}
              onInspectLink={handleInspectLink}
              onOpenTerminal={handleOpenTerminal}
              notify={notify}
            />
          ) : null}

          {route === "network" ? (
            <NetworkView
              seeds={seeds}
              infraServices={infraServices}
              onReloadNetwork={reloadNetwork}
              onInspectLink={handleInspectLink}
              notify={notify}
            />
          ) : null}

          {route === "applications" ? (
            <ApplicationsView
              applications={applications}
              initialLink={inspectLinkDraft}
              onClearInitialLink={() => setInspectLinkDraft("")}
              onReloadApplications={reloadApplications}
              onOpenTerminal={handleOpenTerminal}
              notify={notify}
            />
          ) : null}

          {route === "tools" ? (
            <ToolsWizardView
              projects={projects}
              selectedProjectId={selectedProjectId}
              processEvents={processEvents}
              activeRunId={activeRunId}
              onClearProcessOutput={() => setProcessEvents([])}
              onActiveRunChange={setActiveRunId}
              onNavigate={setRoute}
              onOpenTerminal={handleOpenTerminal}
              notify={notify}
            />
          ) : null}

          {route === "diagnostics" ? (
            <DiagnosticsView
              onInspectLink={handleInspectLink}
              onOpenTerminal={handleOpenTerminal}
              notify={notify}
            />
          ) : null}
        </main>
      </div>

      {runtimeModalOpen ? (
        <RuntimeSettingsModal
          runtime={runtime}
          updater={updater}
          onApplyUpdate={handleApplyUpdate}
          applyingUpdate={applyingUpdate}
          onRuntimeUpdated={setRuntime}
          onClose={() => setRuntimeModalOpen(false)}
          notify={notify}
        />
      ) : null}

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
