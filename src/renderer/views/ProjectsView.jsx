import { useEffect, useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { formatBytes, formatRelativeTime } from "../lib/format.js";
import { Badge, CopyButton, DiffViewer, EmptyState, LinkChip } from "../components/UiPrimitives.jsx";

const SUBTABS = [
  { id: "overview", label: "Overview" },
  { id: "releases", label: "Release Lines & Promote" },
  { id: "build", label: "Build & Make" },
  { id: "multisig", label: "Multisig" },
  { id: "config", label: "Configuration" },
  { id: "changelog", label: "Changelog" },
];

const ARCH_TARGETS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "win32-x64",
  "win32-arm64",
];

export function ProjectsView({
  projects,
  selectedProjectId,
  onSelectProject,
  onAddProject,
  onProjectsChanged,
  onInspectLink,
  onOpenTerminal,
  notify,
}) {
  const [subtab, setSubtab] = useState("overview");
  const [releaseData, setReleaseData] = useState({ lines: [], releases: [], warnings: [] });
  const [multisigRequests, setMultisigRequests] = useState([]);
  const [busyAction, setBusyAction] = useState(null);

  // Release Line form state
  const [lineForm, setLineForm] = useState({
    label: "",
    kind: "development",
    trustMode: "writable",
    stableLink: "",
    createLink: true,
    vanity: "",
  });
  const [stageProposal, setStageProposal] = useState(null);
  const [stageOptions, setStageOptions] = useState({
    releaseLineId: "",
    directory: "",
    ignore: "",
    skipPackageJson: false,
  });
  const [provisionForm, setProvisionForm] = useState({
    releaseLineId: "",
    sourceVerlink: "",
    targetLink: "",
    productionVerlink: "",
  });
  const [provisionProposal, setProvisionProposal] = useState(null);

  // Build & Make state
  const [buildForm, setBuildForm] = useState({
    targetDirectory: "",
    configPath: "",
    darwinArm64App: "",
    darwinX64App: "",
    linuxX64App: "",
    win32X64App: "",
  });
  const [makeForm, setMakeForm] = useState({ entry: "", host: "", outputPath: "", name: "" });

  // Multisig state
  const [derivedLink, setDerivedLink] = useState(null);
  const [msigForm, setMsigForm] = useState({ sourceVerlink: "", releaseLineId: "" });
  const [msigImportText, setMsigImportText] = useState("");
  const [responseDrafts, setResponseDrafts] = useState({});
  const [commitProposal, setCommitProposal] = useState(null);

  // Config reviewed edit state
  const [configDraft, setConfigDraft] = useState({
    version: "",
    upgradeLink: "",
    stageIgnore: "",
  });
  const [editProposal, setEditProposal] = useState(null);

  const project = projects.find((p) => p.id === selectedProjectId) || projects[0] || null;

  useEffect(() => {
    if (!project) return;
    if (project.id !== selectedProjectId) onSelectProject(project.id);
    setConfigDraft({
      version: project.packageVersion || "",
      upgradeLink: project.upgradeLink || "",
      stageIgnore: ((project.stageFilters && project.stageFilters.ignore) || []).join(", "),
    });
    setStageProposal(null);
    setProvisionProposal(null);
    setEditProposal(null);
    setCommitProposal(null);
    setDerivedLink(null);
    void loadProjectDetails(project.id);
  }, [project && project.id]);

  async function loadProjectDetails(projectId) {
    try {
      const [rel, msig] = await Promise.all([
        getApi().listReleaseLines({ projectId }),
        getApi().listMultisigRequests({ projectId }),
      ]);
      setReleaseData(rel || { lines: [], releases: [], warnings: [] });
      setMultisigRequests(msig || []);
      if (rel && rel.lines && rel.lines.length > 0) {
        setStageOptions((prev) => ({
          ...prev,
          releaseLineId: prev.releaseLineId || rel.lines[0].id,
        }));
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function handleRefreshProject() {
    if (!project) return;
    setBusyAction("refresh");
    try {
      await getApi().refreshProject({ projectId: project.id });
      await onProjectsChanged();
      await loadProjectDetails(project.id);
      notify("Project rescanned.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemoveProject() {
    if (!project) return;
    setBusyAction("remove");
    try {
      await getApi().removeProject({ projectId: project.id });
      await onProjectsChanged();
      notify(`Removed ${project.name} from Eopyrus (files on disk untouched).`, "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateReleaseLine(event) {
    event.preventDefault();
    if (!project || !lineForm.label.trim()) return;
    setBusyAction("create-line");
    try {
      await getApi().createReleaseLine({
        projectId: project.id,
        label: lineForm.label.trim(),
        kind: lineForm.kind,
        trustMode: lineForm.trustMode,
        stableLink: lineForm.stableLink.trim() || null,
        createLink: !lineForm.stableLink.trim() && lineForm.createLink,
        vanity: lineForm.vanity.trim() || null,
      });
      setLineForm({ label: "", kind: "development", trustMode: "writable", stableLink: "", createLink: true, vanity: "" });
      await loadProjectDetails(project.id);
      notify("Release line created.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemoveLine(id) {
    setBusyAction(`del-line-${id}`);
    try {
      await getApi().removeReleaseLine({ id });
      await loadProjectDetails(project.id);
      notify("Release line removed.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePrepareStage(lineId) {
    if (!project) return;
    setBusyAction("prepare-stage");
    try {
      const proposal = await getApi().prepareStage({
        projectId: project.id,
        releaseLineId: lineId || stageOptions.releaseLineId || null,
        directory: stageOptions.directory.trim() || null,
        ignore: stageOptions.ignore.trim() || null,
        skipPackageJson: stageOptions.skipPackageJson,
      });
      setStageProposal(proposal);
      notify("Stage dry-run complete. Review the diff before publishing.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmProposal(token, clearFn, successMessage) {
    setBusyAction("confirm-proposal");
    try {
      await getApi().confirmProposal({ token });
      clearFn(null);
      await onProjectsChanged();
      if (project) await loadProjectDetails(project.id);
      notify(successMessage, "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRejectProposal(token, clearFn) {
    try {
      await getApi().rejectProposal({ token });
    } catch {
      // Ignore already expired token.
    }
    clearFn(null);
    notify("Proposal discarded.", "info");
  }

  async function handlePrepareProvision(event) {
    event.preventDefault();
    if (!project) return;
    setBusyAction("prepare-provision");
    try {
      const proposal = await getApi().prepareProvision({
        projectId: project.id,
        releaseLineId: provisionForm.releaseLineId || null,
        sourceVerlink: provisionForm.sourceVerlink.trim(),
        targetLink: provisionForm.targetLink.trim(),
        productionVerlink: provisionForm.productionVerlink.trim(),
      });
      setProvisionProposal(proposal);
      notify("Provision dry-run ready for review.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBuildProject(event) {
    event.preventDefault();
    if (!project) return;
    setBusyAction("build");
    try {
      const targets = {};
      if (buildForm.darwinArm64App.trim()) targets["darwin-arm64-app"] = buildForm.darwinArm64App.trim();
      if (buildForm.darwinX64App.trim()) targets["darwin-x64-app"] = buildForm.darwinX64App.trim();
      if (buildForm.linuxX64App.trim()) targets["linux-x64-app"] = buildForm.linuxX64App.trim();
      if (buildForm.win32X64App.trim()) targets["win32-x64-app"] = buildForm.win32X64App.trim();
      await getApi().buildProject({
        projectId: project.id,
        targetDirectory: buildForm.targetDirectory.trim() || null,
        configPath: buildForm.configPath.trim() || null,
        targets,
      });
      await onProjectsChanged();
      notify("Deployment folder built.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleMakeProject(event) {
    event.preventDefault();
    if (!project) return;
    setBusyAction("make");
    try {
      await getApi().makeProject({
        projectId: project.id,
        entry: makeForm.entry.trim() || null,
        host: makeForm.host || null,
        outputPath: makeForm.outputPath.trim() || null,
        name: makeForm.name.trim() || null,
      });
      await onProjectsChanged();
      notify("CLI executable compiled with pear make.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeriveMultisig() {
    if (!project) return;
    setBusyAction("msig-derive");
    try {
      const res = await getApi().deriveMultisigLink({ projectId: project.id });
      setDerivedLink(res);
      notify("Derived multisig target link.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateMultisigRequest(event) {
    event.preventDefault();
    if (!project || !msigForm.sourceVerlink.trim()) return;
    setBusyAction("msig-create");
    try {
      await getApi().createMultisigRequest({
        projectId: project.id,
        sourceVerlink: msigForm.sourceVerlink.trim(),
        releaseLineId: msigForm.releaseLineId || null,
      });
      setMsigForm({ sourceVerlink: "", releaseLineId: "" });
      await loadProjectDetails(project.id);
      notify("Multisig request created.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportMultisigRequest(event) {
    event.preventDefault();
    if (!msigImportText.trim()) return;
    setBusyAction("msig-import");
    try {
      await getApi().importMultisigRequest({
        projectId: project ? project.id : null,
        document: msigImportText.trim(),
      });
      setMsigImportText("");
      if (project) await loadProjectDetails(project.id);
      notify("Imported portable multisig request.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportResponse(requestId) {
    const response = (responseDrafts[requestId] || "").trim();
    if (!response) return;
    setBusyAction(`msig-resp-${requestId}`);
    try {
      const res = await getApi().importMultisigResponse({ requestId, response });
      setResponseDrafts((prev) => ({ ...prev, [requestId]: "" }));
      if (project) await loadProjectDetails(project.id);
      notify(res.verifyNote || "Cosigner response imported.", res.quorumMet ? "success" : "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePrepareCommit(requestId) {
    setBusyAction(`msig-commit-${requestId}`);
    try {
      const proposal = await getApi().prepareMultisigCommit({ requestId });
      setCommitProposal(proposal);
      notify("Quorum verified! Review before committing live.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteMultisig(id) {
    try {
      await getApi().deleteMultisigRequest({ id });
      if (project) await loadProjectDetails(project.id);
      notify("Multisig request deleted.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function handlePrepareConfigEdit(event) {
    event.preventDefault();
    if (!project) return;
    setBusyAction("prepare-edit");
    try {
      const ignoreList = configDraft.stageIgnore
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const proposal = await getApi().prepareProjectEdit({
        projectId: project.id,
        kind: "project-config",
        input: {
          version: configDraft.version.trim() || undefined,
          upgradeLink: configDraft.upgradeLink.trim() || undefined,
          stageIgnore: ignoreList,
        },
      });
      setEditProposal(proposal);
      notify("Configuration diff ready for review.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateCiWorkflow() {
    if (!project) return;
    setBusyAction("prepare-ci");
    try {
      const proposal = await getApi().prepareProjectEdit({
        projectId: project.id,
        kind: "ci-workflow",
        input: {},
      });
      setEditProposal(proposal);
      notify("Generated pear-ci workflow diff for review.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusyAction(null);
    }
  }

  async function pickPath(kind, setter) {
    try {
      const picked = kind === "file" ? await getApi().selectFile() : await getApi().selectDirectory();
      if (picked && picked.path) setter(picked.path);
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  if (projects.length === 0) {
    return (
      <EmptyState
        title="No Pear* projects added"
        description="Select a local project directory containing package.json to inspect its configuration, build multi-arch deployments, manage release lines, and coordinate multisig sign-offs."
        action={
          <button type="button" class="btn btn-primary" onClick={onAddProject}>
            + Add Project Directory
          </button>
        }
      />
    );
  }

  return (
    <div class="split-view">
      {/* Left rail: Tracked projects */}
      <div class="card stack-sm">
        <div class="row-between">
          <strong>Projects ({projects.length})</strong>
          <button type="button" class="btn btn-primary btn-sm" onClick={onAddProject}>
            + Add
          </button>
        </div>
        <div class="stack-sm">
          {projects.map((item) => (
            <button
              key={item.id}
              type="button"
              class={`list-item ${project && item.id === project.id ? "active" : ""}`}
              onClick={() => onSelectProject(item.id)}
            >
              <div class="row-between">
                <strong>{item.productName || item.name}</strong>
                {item.packageVersion ? <Badge>v{item.packageVersion}</Badge> : null}
              </div>
              <div class="field-hint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.detected && item.detected.templateShape ? item.detected.templateShape : item.name}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Right pane: Active project workspace */}
      {project ? (
        <div class="stack">
          <div class="card stack-sm">
            <div class="row-between">
              <div>
                <div class="row" style={{ gap: "8px" }}>
                  <h2 class="card-title" style={{ margin: 0, fontSize: "17px" }}>
                    {project.productName || project.name}
                  </h2>
                  {project.packageVersion ? <Badge tone="ok">v{project.packageVersion}</Badge> : null}
                  {project.detected && project.detected.templateShape ? (
                    <Badge tone="info">{project.detected.templateShape}</Badge>
                  ) : null}
                  {project.detected && project.detected.ciManaged ? <Badge>pear-ci</Badge> : null}
                </div>
                <div class="mono text-muted" style={{ marginTop: "3px" }}>{project.canonicalPath}</div>
              </div>
              <div class="row">
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => onOpenTerminal({ projectId: project.id })}
                >
                  Open in Terminal
                </button>
                <button type="button" class="btn btn-sm" onClick={handleRefreshProject} disabled={busyAction === "refresh"}>
                  {busyAction === "refresh" ? "Scanning…" : "Rescan"}
                </button>
                <button type="button" class="btn btn-danger btn-sm" onClick={handleRemoveProject} disabled={busyAction === "remove"}>
                  Remove
                </button>
              </div>
            </div>

            <div class="tab-bar" role="tablist">
              {SUBTABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={subtab === tab.id}
                  class={`tab-btn ${subtab === tab.id ? "active" : ""}`}
                  onClick={() => setSubtab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* SUBTAB: OVERVIEW */}
          {subtab === "overview" ? (
            <div class="stack">
              {project.upgradePlaceholder ? (
                <div class="alert alert-warn row-between">
                  <div>
                    <strong>Placeholder upgrade link detected (<span class="mono">{project.upgradeLink}</span>).</strong>{" "}
                    Pear apps fail on startup until replaced with a real link from <span class="mono">pear touch</span>.
                  </div>
                  <button type="button" class="btn btn-sm" onClick={() => setSubtab("config")}>
                    Set Upgrade Link →
                  </button>
                </div>
              ) : null}

              {releaseData.warnings && releaseData.warnings.length > 0 ? (
                <div class="alert alert-warn stack-sm">
                  <strong>Release Readiness Notices</strong>
                  {releaseData.warnings.map((w) => (
                    <div key={w.code}>• {w.message}</div>
                  ))}
                </div>
              ) : null}

              <div class="grid-2">
                <div class="card stack-sm">
                  <h3 class="card-title">Project Metadata</h3>
                  <div>
                    <div class="field-label">Description</div>
                    <div class="text-secondary">{project.description || "No description in package.json"}</div>
                  </div>
                  <div>
                    <div class="field-label">Primary Upgrade Link</div>
                    <LinkChip link={project.upgradeLink} onInspect={onInspectLink} notify={notify} />
                  </div>
                  {project.upgradeChannels ? (
                    <div class="stack-sm">
                      <div class="field-label">Upgrade Channels</div>
                      {Object.entries(project.upgradeChannels).map(([channel, link]) => (
                        <div key={channel} class="row-between">
                          <Badge tone="info">{channel}</Badge>
                          <LinkChip link={link} onInspect={onInspectLink} notify={notify} />
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div>
                    <div class="field-label">Architecture Targets</div>
                    <div class="row">
                      {(project.architectureTargets || []).length > 0 ? (
                        project.architectureTargets.map((t) => <Badge key={t}>{t}</Badge>)
                      ) : (
                        <span class="text-muted">None detected yet</span>
                      )}
                    </div>
                  </div>
                </div>

                <div class="card stack-sm">
                  <h3 class="card-title">Detected Pear* Ecosystem Stack</h3>
                  <div class="row">
                    {project.detected && project.detected.hasPearRuntime ? <Badge tone="ok">pear-runtime OTA</Badge> : null}
                    {project.detected && project.detected.hasBareWorker ? <Badge tone="info">workers/main.js</Badge> : null}
                    {project.detected && project.detected.binEntry ? <Badge>bin: {project.detected.binEntry}</Badge> : null}
                  </div>
                  <div>
                    <div class="field-label">Packages in package.json</div>
                    <div class="row">
                      {((project.detected && project.detected.ecosystemPackages) || []).length > 0 ? (
                        project.detected.ecosystemPackages.map((pkg) => (
                          <Badge key={pkg} tone="ok">{pkg}</Badge>
                        ))
                      ) : (
                        <span class="text-muted">No Holepunch packages detected in dependencies</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div class="field-label">Project-Local CLI Tools (node_modules/.bin)</div>
                    <div class="row">
                      {((project.detected && project.detected.localTools) || []).length > 0 ? (
                        project.detected.localTools.map((tool) => (
                          <Badge key={tool} tone="info">{tool}</Badge>
                        ))
                      ) : (
                        <span class="text-muted">None installed locally</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div class="field-label">Build Scripts</div>
                    <div class="row">
                      {((project.detected && project.detected.buildScripts) || []).length > 0 ? (
                        project.detected.buildScripts.map((script) => (
                          <Badge key={script}>{script}</Badge>
                        ))
                      ) : (
                        <span class="text-muted">No build scripts found</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* SUBTAB: RELEASE LINES & PROMOTE */}
          {subtab === "releases" ? (
            <div class="stack">
              {stageProposal ? (
                <div class="card stack-sm" style={{ borderColor: "var(--pear-border)" }}>
                  <div class="row-between">
                    <div>
                      <h3 class="card-title">Review Stage Dry-Run</h3>
                      <div class="card-subtitle">
                        Target: <span class="mono">{stageProposal.link}</span> · Directory: <span class="mono">{stageProposal.stageDir}</span>
                      </div>
                    </div>
                    <div class="row">
                      <Badge tone="ok">+{stageProposal.summary.additions} add</Badge>
                      <Badge tone="info">~{stageProposal.summary.changes} change</Badge>
                      <Badge tone="danger">-{stageProposal.summary.deletions} del</Badge>
                    </div>
                  </div>

                  {stageProposal.findings && stageProposal.findings.length > 0 ? (
                    <div class="alert alert-warn stack-sm">
                      <strong>Suspicious Content Scanner ({stageProposal.findings.length})</strong>
                      {stageProposal.findings.map((f, idx) => (
                        <div key={idx}>
                          <Badge tone={f.severity === "high" ? "danger" : "warn"}>{f.code}</Badge>{" "}
                          <span class="mono">{f.path}</span> — {f.message}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div class="table-wrap" style={{ maxHeight: "220px", overflowY: "auto" }}>
                    <table class="table">
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Path</th>
                          <th>Size</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stageProposal.diff.length === 0 ? (
                          <tr>
                            <td colSpan={3} class="text-muted">No file changes detected by dry-run.</td>
                          </tr>
                        ) : (
                          stageProposal.diff.slice(0, 100).map((entry, i) => (
                            <tr key={i}>
                              <td>
                                <Badge tone={entry.action === "add" ? "ok" : entry.action === "delete" ? "danger" : "info"}>
                                  {entry.action}
                                </Badge>
                              </td>
                              <td class="mono">{entry.path}</td>
                              <td>{formatBytes(entry.bytes)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div class="row" style={{ justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      class="btn"
                      onClick={() => handleRejectProposal(stageProposal.token, setStageProposal)}
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      class="btn btn-primary"
                      disabled={busyAction === "confirm-proposal"}
                      onClick={() => handleConfirmProposal(stageProposal.token, setStageProposal, "Stage published live!")}
                    >
                      {busyAction === "confirm-proposal" ? "Publishing…" : "Publish Live Stage"}
                    </button>
                  </div>
                </div>
              ) : null}

              <div class="card stack-sm">
                <h3 class="card-title">Release Lines</h3>
                {releaseData.lines.length === 0 ? (
                  <EmptyState
                    title="No release lines configured"
                    description="Create development, preview, RC, or production release lines below."
                  />
                ) : (
                  <div class="table-wrap">
                    <table class="table">
                      <thead>
                        <tr>
                          <th>Line</th>
                          <th>Stable Link</th>
                          <th>Latest Versioned</th>
                          <th>Last Stage</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {releaseData.lines.map((line) => (
                          <tr key={line.id}>
                            <td>
                              <strong>{line.label}</strong>
                              <div class="row" style={{ gap: "4px", marginTop: "3px" }}>
                                <Badge>{line.kind}</Badge>
                                <Badge tone={line.trustMode === "multisig" ? "warn" : "info"}>{line.trustMode}</Badge>
                              </div>
                            </td>
                            <td>
                              <LinkChip link={line.stableLink} onInspect={onInspectLink} notify={notify} />
                            </td>
                            <td>
                              <LinkChip link={line.latestVersionedLink} onInspect={onInspectLink} notify={notify} />
                            </td>
                            <td>
                              {line.lastStage && line.lastStage.observedAt
                                ? formatRelativeTime(line.lastStage.observedAt)
                                : "Never"}
                            </td>
                            <td>
                              <div class="row" style={{ gap: "6px" }}>
                                {line.stableLink ? (
                                  <button
                                    type="button"
                                    class="btn btn-primary btn-sm"
                                    disabled={busyAction === "prepare-stage"}
                                    onClick={() => handlePrepareStage(line.id)}
                                  >
                                    Stage Preview
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  class="btn btn-danger btn-sm"
                                  onClick={() => handleRemoveLine(line.id)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <hr class="divider" />
                <div class="grid-3">
                  <div class="field">
                    <label class="field-label">Stage Directory Override (optional)</label>
                    <input
                      class="input input-mono"
                      placeholder={project.deploymentDirectory || project.canonicalPath}
                      value={stageOptions.directory}
                      onInput={(e) => setStageOptions({ ...stageOptions, directory: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field">
                    <label class="field-label">Extra Ignore Paths</label>
                    <input
                      class="input input-mono"
                      placeholder=".env,*.log"
                      value={stageOptions.ignore}
                      onInput={(e) => setStageOptions({ ...stageOptions, ignore: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field" style={{ justifyContent: "flex-end" }}>
                    <label class="checkbox-row">
                      <input
                        type="checkbox"
                        checked={stageOptions.skipPackageJson}
                        onChange={(e) => setStageOptions({ ...stageOptions, skipPackageJson: e.currentTarget.checked })}
                      />
                      Skip package.json check (Pear 3.8+)
                    </label>
                  </div>
                </div>
              </div>

              <div class="grid-2">
                <form class="card stack-sm" onSubmit={handleCreateReleaseLine}>
                  <h3 class="card-title">New Release Line</h3>
                  <div class="grid-2">
                    <div class="field">
                      <label class="field-label">Label</label>
                      <input
                        class="input"
                        required
                        placeholder="e.g. dev, stage-rc, production"
                        value={lineForm.label}
                        onInput={(e) => setLineForm({ ...lineForm, label: e.currentTarget.value })}
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">Kind</label>
                      <select
                        class="select"
                        value={lineForm.kind}
                        onChange={(e) => setLineForm({ ...lineForm, kind: e.currentTarget.value })}
                      >
                        <option value="development">development</option>
                        <option value="preview">preview</option>
                        <option value="rc">rc</option>
                        <option value="prerelease">prerelease</option>
                        <option value="production">production</option>
                        <option value="custom">custom</option>
                      </select>
                    </div>
                  </div>
                  <div class="grid-2">
                    <div class="field">
                      <label class="field-label">Trust Mode</label>
                      <select
                        class="select"
                        value={lineForm.trustMode}
                        onChange={(e) => setLineForm({ ...lineForm, trustMode: e.currentTarget.value })}
                      >
                        <option value="writable">writable</option>
                        <option value="provisioned">provisioned</option>
                        <option value="multisig">multisig</option>
                      </select>
                    </div>
                    <div class="field">
                      <label class="field-label">Existing Stable Link (optional)</label>
                      <input
                        class="input input-mono"
                        placeholder="pear://..."
                        value={lineForm.stableLink}
                        onInput={(e) => setLineForm({ ...lineForm, stableLink: e.currentTarget.value })}
                      />
                    </div>
                  </div>
                  {!lineForm.stableLink.trim() ? (
                    <div class="row-between">
                      <label class="checkbox-row">
                        <input
                          type="checkbox"
                          checked={lineForm.createLink}
                          onChange={(e) => setLineForm({ ...lineForm, createLink: e.currentTarget.checked })}
                        />
                        Generate new writable link via <span class="mono">pear touch</span>
                      </label>
                      {lineForm.createLink ? (
                        <input
                          class="input input-mono"
                          style={{ width: "160px" }}
                          placeholder="Vanity prefix (opt)"
                          value={lineForm.vanity}
                          onInput={(e) => setLineForm({ ...lineForm, vanity: e.currentTarget.value })}
                        />
                      ) : null}
                    </div>
                  ) : null}
                  <div>
                    <button type="submit" class="btn btn-primary" disabled={busyAction === "create-line"}>
                      {busyAction === "create-line" ? "Creating…" : "Create Release Line"}
                    </button>
                  </div>
                </form>

                <form class="card stack-sm" onSubmit={handlePrepareProvision}>
                  <h3 class="card-title">Block-Sync Provision</h3>
                  <p class="card-subtitle">Sync a versioned source build against production onto a staging target.</p>
                  <div class="field">
                    <label class="field-label">Source Versioned Link</label>
                    <input
                      class="input input-mono"
                      required
                      placeholder="pear://0.<len>.<key>"
                      value={provisionForm.sourceVerlink}
                      onInput={(e) => setProvisionForm({ ...provisionForm, sourceVerlink: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field">
                    <label class="field-label">Target Writable Link</label>
                    <input
                      class="input input-mono"
                      required
                      placeholder="pear://<key>"
                      value={provisionForm.targetLink}
                      onInput={(e) => setProvisionForm({ ...provisionForm, targetLink: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field">
                    <label class="field-label">Production Versioned Link</label>
                    <input
                      class="input input-mono"
                      required
                      placeholder="pear://0.<len>.<key>"
                      value={provisionForm.productionVerlink}
                      onInput={(e) => setProvisionForm({ ...provisionForm, productionVerlink: e.currentTarget.value })}
                    />
                  </div>
                  <div>
                    <button type="submit" class="btn" disabled={busyAction === "prepare-provision"}>
                      {busyAction === "prepare-provision" ? "Running Dry-Run…" : "Preview Provision"}
                    </button>
                  </div>
                  {provisionProposal ? (
                    <div class="card-muted stack-sm">
                      <strong>Provision Dry-Run Ready</strong>
                      <div class="card-subtitle">
                        +{provisionProposal.summary.additions} add · ~{provisionProposal.summary.changes} change · -{provisionProposal.summary.deletions} del
                      </div>
                      <div class="row">
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          onClick={() => handleConfirmProposal(provisionProposal.token, setProvisionProposal, "Provision completed!")}
                        >
                          Run Live Provision
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => handleRejectProposal(provisionProposal.token, setProvisionProposal)}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  ) : null}
                </form>
              </div>
            </div>
          ) : null}

          {/* SUBTAB: BUILD & MAKE */}
          {subtab === "build" ? (
            <div class="stack">
              <div class="grid-2">
                <form class="card stack-sm" onSubmit={handleBuildProject}>
                  <h3 class="card-title">pear build — Multi-Platform Deployment</h3>
                  <p class="card-subtitle">
                    Defaults to a sibling folder outside the repo (<span class="mono">../{project.name}-deployment-v{project.packageVersion || "0.0.0"}</span>) so builds never self-inflate.
                  </p>
                  <div class="field">
                    <label class="field-label">Target Directory (external folder recommended)</label>
                    <div class="row">
                      <input
                        class="input input-mono"
                        placeholder={`../${project.name}-deployment-v${project.packageVersion || "0.0.0"}`}
                        value={buildForm.targetDirectory}
                        onInput={(e) => setBuildForm({ ...buildForm, targetDirectory: e.currentTarget.value })}
                      />
                      <button type="button" class="btn btn-sm" onClick={() => pickPath("dir", (p) => setBuildForm({ ...buildForm, targetDirectory: p }))}>
                        Browse
                      </button>
                    </div>
                  </div>
                  <div class="field">
                    <label class="field-label">pear.json Config (optional / mobile)</label>
                    <div class="row">
                      <input
                        class="input input-mono"
                        placeholder="./pear.json"
                        value={buildForm.configPath}
                        onInput={(e) => setBuildForm({ ...buildForm, configPath: e.currentTarget.value })}
                      />
                      <button type="button" class="btn btn-sm" onClick={() => pickPath("file", (p) => setBuildForm({ ...buildForm, configPath: p }))}>
                        Browse
                      </button>
                    </div>
                  </div>
                  <div class="grid-2">
                    <div class="field">
                      <label class="field-label">--darwin-arm64-app</label>
                      <input
                        class="input input-mono"
                        placeholder="Path to .app"
                        value={buildForm.darwinArm64App}
                        onInput={(e) => setBuildForm({ ...buildForm, darwinArm64App: e.currentTarget.value })}
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">--linux-x64-app</label>
                      <input
                        class="input input-mono"
                        placeholder="Path to app"
                        value={buildForm.linuxX64App}
                        onInput={(e) => setBuildForm({ ...buildForm, linuxX64App: e.currentTarget.value })}
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">--darwin-x64-app</label>
                      <input
                        class="input input-mono"
                        placeholder="Path to .app"
                        value={buildForm.darwinX64App}
                        onInput={(e) => setBuildForm({ ...buildForm, darwinX64App: e.currentTarget.value })}
                      />
                    </div>
                    <div class="field">
                      <label class="field-label">--win32-x64-app</label>
                      <input
                        class="input input-mono"
                        placeholder="Path to app dir"
                        value={buildForm.win32X64App}
                        onInput={(e) => setBuildForm({ ...buildForm, win32X64App: e.currentTarget.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <button type="submit" class="btn btn-primary" disabled={busyAction === "build"}>
                      {busyAction === "build" ? "Building…" : "Run pear build"}
                    </button>
                  </div>
                </form>

                <form class="card stack-sm" onSubmit={handleMakeProject}>
                  <h3 class="card-title">pear make / bare-build — Standalone Bare CLI</h3>
                  <p class="card-subtitle">
                    Compile a Bare CLI entrypoint ({project.detected && project.detected.binEntry ? project.detected.binEntry : "index.js"}) into a standalone native binary.
                  </p>
                  <div class="field">
                    <label class="field-label">Entrypoint (optional)</label>
                    <div class="row">
                      <input
                        class="input input-mono"
                        placeholder={(project.detected && project.detected.binEntry) || "index.js"}
                        value={makeForm.entry}
                        onInput={(e) => setMakeForm({ ...makeForm, entry: e.currentTarget.value })}
                      />
                      <button type="button" class="btn btn-sm" onClick={() => pickPath("file", (p) => setMakeForm({ ...makeForm, entry: p }))}>
                        Browse
                      </button>
                    </div>
                  </div>
                  <div class="grid-2">
                    <div class="field">
                      <label class="field-label">Host Target</label>
                      <select
                        class="select"
                        value={makeForm.host}
                        onChange={(e) => setMakeForm({ ...makeForm, host: e.currentTarget.value })}
                      >
                        <option value="">Current Host</option>
                        {ARCH_TARGETS.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    <div class="field">
                      <label class="field-label">Executable Name</label>
                      <input
                        class="input"
                        placeholder={project.name}
                        value={makeForm.name}
                        onInput={(e) => setMakeForm({ ...makeForm, name: e.currentTarget.value })}
                      />
                    </div>
                  </div>
                  <div class="field">
                    <label class="field-label">Output Directory</label>
                    <input
                      class="input input-mono"
                      placeholder="./dist"
                      value={makeForm.outputPath}
                      onInput={(e) => setMakeForm({ ...makeForm, outputPath: e.currentTarget.value })}
                    />
                  </div>
                  <div class="row">
                    <button type="submit" class="btn btn-primary" disabled={busyAction === "make"}>
                      {busyAction === "make" ? "Compiling…" : "Run pear make"}
                    </button>
                    {project.detected && (project.detected.templateShape === "pear-bare" || project.detected.binEntry) ? (
                      <button
                        type="button"
                        class="btn"
                        onClick={() =>
                          onOpenTerminal({
                            projectId: project.id,
                            hintCommand: `bare-build --standalone ${makeForm.host ? `--host ${makeForm.host} ` : ""}--out ./out/make ${makeForm.entry.trim() || project.detected.binEntry || "bin.mjs"}`,
                          })
                        }
                      >
                        bare-build in Terminal
                      </button>
                    ) : null}
                  </div>
                </form>
              </div>

              <div class="card stack-sm">
                <h3 class="card-title">Detected Build Artifacts</h3>
                {(project.buildArtifacts || []).length === 0 ? (
                  <div class="text-muted">No deployment or by-arch/ outputs detected yet.</div>
                ) : (
                  <div class="table-wrap">
                    <table class="table">
                      <thead>
                        <tr>
                          <th>Target / Output</th>
                          <th>Platform</th>
                          <th>Arch</th>
                          <th>Size</th>
                          <th>Relative Path</th>
                        </tr>
                      </thead>
                      <tbody>
                        {project.buildArtifacts.map((art, idx) => (
                          <tr key={idx}>
                            <td><strong>{art.name}</strong></td>
                            <td><Badge>{art.platform}</Badge></td>
                            <td><Badge tone="info">{art.architecture}</Badge></td>
                            <td>{formatBytes(art.bytes)}</td>
                            <td class="mono text-secondary">{art.path}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {/* SUBTAB: MULTISIG */}
          {subtab === "multisig" ? (
            <div class="stack">
              <div class="card stack-sm">
                <div class="row-between">
                  <div>
                    <h3 class="card-title">Multisig Policy (pear.json)</h3>
                    <div class="card-subtitle">
                      {project.multisig
                        ? `Quorum ${project.multisig.quorum || "?"} of ${(project.multisig.publicKeys || []).length} signers${project.multisig.namespace ? ` · ${project.multisig.namespace}` : ""}`
                        : "No multisig policy detected in pear.json yet."}
                    </div>
                  </div>
                  <div class="row">
                    <button type="button" class="btn btn-sm" onClick={handleDeriveMultisig} disabled={busyAction === "msig-derive"}>
                      Derive Target Link
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => onOpenTerminal({ projectId: project.id, hintCommand: "pear multisig keys" })}
                    >
                      Manage Keys in Terminal
                    </button>
                  </div>
                </div>
                {derivedLink && derivedLink.link ? (
                  <div class="row">
                    <span class="field-label">Derived Multisig Link:</span>
                    <LinkChip link={derivedLink.link} onInspect={onInspectLink} notify={notify} />
                  </div>
                ) : null}
                <div class="field-hint">
                  Note: <span class="mono">pear multisig request/verify/commit</span> require at least 2 other peers (remote machines or Blind Peers) seeding the source link. Editing <span class="mono">pear.json#multisig</span> derives a new production link.
                </div>
              </div>

              <div class="grid-2">
                <form class="card stack-sm" onSubmit={handleCreateMultisigRequest}>
                  <h3 class="card-title">Create Signing Request</h3>
                  <div class="field">
                    <label class="field-label">Source Versioned Link</label>
                    <input
                      class="input input-mono"
                      required
                      placeholder="pear://0.<len>.<key>"
                      value={msigForm.sourceVerlink}
                      onInput={(e) => setMsigForm({ ...msigForm, sourceVerlink: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field">
                    <label class="field-label">Target Release Line (optional)</label>
                    <select
                      class="select"
                      value={msigForm.releaseLineId}
                      onChange={(e) => setMsigForm({ ...msigForm, releaseLineId: e.currentTarget.value })}
                    >
                      <option value="">None</option>
                      {releaseData.lines.map((l) => (
                        <option key={l.id} value={l.id}>{l.label} ({l.kind})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <button type="submit" class="btn btn-primary" disabled={busyAction === "msig-create"}>
                      Create Request
                    </button>
                  </div>
                </form>

                <form class="card stack-sm" onSubmit={handleImportMultisigRequest}>
                  <h3 class="card-title">Import Portable Request JSON</h3>
                  <textarea
                    class="textarea"
                    placeholder='Paste JSON exported from another maintainer ("pyrus-multisig-request/v1")…'
                    value={msigImportText}
                    onInput={(e) => setMsigImportText(e.currentTarget.value)}
                  />
                  <div>
                    <button type="submit" class="btn" disabled={busyAction === "msig-import"}>
                      Import Request
                    </button>
                  </div>
                </form>
              </div>

              {commitProposal ? (
                <div class="card stack-sm" style={{ borderColor: "var(--pear-border)" }}>
                  <h3 class="card-title">Ready to Commit Multisig Release</h3>
                  <div class="card-subtitle">
                    Quorum verified for <span class="mono">{commitProposal.request.sourceVerlink}</span>.
                  </div>
                  <div class="row">
                    <button
                      type="button"
                      class="btn btn-primary"
                      onClick={() => handleConfirmProposal(commitProposal.token, setCommitProposal, "Multisig release committed live!")}
                    >
                      Commit Live
                    </button>
                    <button
                      type="button"
                      class="btn"
                      onClick={() => handleRejectProposal(commitProposal.token, setCommitProposal)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              <div class="stack-sm">
                {multisigRequests.map((req) => (
                  <div key={req.id} class="card stack-sm">
                    <div class="row-between">
                      <div class="row">
                        <Badge tone={req.committed ? "ok" : req.verified ? "info" : "warn"}>
                          {req.committed
                            ? "Committed"
                            : req.verified
                              ? "Quorum Verified"
                              : `${req.responses.length}/${req.quorum || "?"} Signatures`}
                        </Badge>
                        <span class="mono text-muted">fp:{String(req.fingerprint || "").slice(0, 12)}</span>
                      </div>
                      <div class="row">
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={async () => {
                            await getApi().copyMultisigRequest({ id: req.id });
                            notify("Portable request JSON copied.", "success");
                          }}
                        >
                          Copy JSON
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={async () => {
                            const res = await getApi().exportMultisigRequest({ id: req.id });
                            if (!res.canceled) notify("Exported request JSON.", "success");
                          }}
                        >
                          Export…
                        </button>
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          onClick={() => onOpenTerminal({ projectId: project.id, hintCommand: req.signCommand })}
                        >
                          Sign in Pear Terminal
                        </button>
                        <button
                          type="button"
                          class="btn btn-danger btn-sm"
                          onClick={() => handleDeleteMultisig(req.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    <div class="row-between">
                      <div>
                        <div class="field-label">Source Versioned Link</div>
                        <LinkChip link={req.sourceVerlink} onInspect={onInspectLink} notify={notify} />
                      </div>
                      <div>
                        <div class="field-label">Target Link</div>
                        <LinkChip link={req.targetLink} onInspect={onInspectLink} notify={notify} />
                      </div>
                    </div>

                    {!req.committed ? (
                      <div class="row">
                        <input
                          class="input input-mono"
                          style={{ flex: 1 }}
                          placeholder="Paste cosigner response string from pear multisig sign…"
                          value={responseDrafts[req.id] || ""}
                          onInput={(e) => setResponseDrafts({ ...responseDrafts, [req.id]: e.currentTarget.value })}
                        />
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => handleImportResponse(req.id)}
                          disabled={busyAction === `msig-resp-${req.id}`}
                        >
                          Add Response
                        </button>
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          disabled={req.responses.length === 0 || (req.quorum && req.responses.length < req.quorum)}
                          onClick={() => handlePrepareCommit(req.id)}
                        >
                          Verify & Commit
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* SUBTAB: CONFIGURATION */}
          {subtab === "config" ? (
            <div class="stack">
              <form class="card stack-sm" onSubmit={handlePrepareConfigEdit}>
                <div class="row-between">
                  <div>
                    <h3 class="card-title">Reviewed package.json Configuration</h3>
                    <p class="card-subtitle">Edit multiple fields together and review the exact unified diff before writing.</p>
                  </div>
                  <button type="button" class="btn btn-sm" onClick={handleGenerateCiWorkflow}>
                    Generate pear-ci Workflow…
                  </button>
                </div>

                <div class="grid-2">
                  <div class="field">
                    <label class="field-label">Package Version (SemVer)</label>
                    <input
                      class="input input-mono"
                      value={configDraft.version}
                      onInput={(e) => setConfigDraft({ ...configDraft, version: e.currentTarget.value })}
                    />
                  </div>
                  <div class="field">
                    <label class="field-label">Primary pear.upgrade Link</label>
                    <input
                      class="input input-mono"
                      placeholder="pear://..."
                      value={configDraft.upgradeLink}
                      onInput={(e) => setConfigDraft({ ...configDraft, upgradeLink: e.currentTarget.value })}
                    />
                  </div>
                </div>
                <div class="field">
                  <label class="field-label">pear.stage.ignore (comma-separated)</label>
                  <input
                    class="input input-mono"
                    placeholder=".env, coverage, *.log"
                    value={configDraft.stageIgnore}
                    onInput={(e) => setConfigDraft({ ...configDraft, stageIgnore: e.currentTarget.value })}
                  />
                </div>
                <div>
                  <button type="submit" class="btn btn-primary" disabled={busyAction === "prepare-edit"}>
                    Preview Diff
                  </button>
                </div>
              </form>

              {editProposal ? (
                <div class="card stack-sm" style={{ borderColor: "var(--pear-border)" }}>
                  <div class="row-between">
                    <strong>Proposed Edit: <span class="mono">{editProposal.path}</span></strong>
                    <div class="row">
                      <button type="button" class="btn btn-sm" onClick={() => handleRejectProposal(editProposal.token, setEditProposal)}>
                        Discard
                      </button>
                      <button
                        type="button"
                        class="btn btn-primary btn-sm"
                        onClick={() => handleConfirmProposal(editProposal.token, setEditProposal, `Updated ${editProposal.path}.`)}
                      >
                        Apply Edit
                      </button>
                    </div>
                  </div>
                  <DiffViewer unified={editProposal.diff && editProposal.diff.unified} />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* SUBTAB: CHANGELOG */}
          {subtab === "changelog" ? (
            <div class="card stack-sm">
              <h3 class="card-title">Local CHANGELOG.md</h3>
              {project.changelogStatus && project.changelogStatus.path ? (
                <div class="stack-sm">
                  <div class="row">
                    <Badge tone={project.changelogStatus.valid ? "ok" : "warn"}>
                      {project.changelogStatus.valid ? "Valid SemVer Headings" : "Needs Formatting"}
                    </Badge>
                    <Badge tone={project.changelogStatus.hasCurrentVersion ? "ok" : "warn"}>
                      {project.changelogStatus.hasCurrentVersion
                        ? `Includes v${project.packageVersion}`
                        : `Missing entry for v${project.packageVersion || "?"}`}
                    </Badge>
                  </div>
                  <div class="field-label">Detected Versions</div>
                  <div class="row">
                    {(project.changelogStatus.versions || []).map((v) => (
                      <Badge key={v}>v{v}</Badge>
                    ))}
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No CHANGELOG.md found"
                  description="Add a CHANGELOG.md with ## x.y.z headings so pear changelog can publish release notes."
                />
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
