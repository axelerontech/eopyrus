import { useEffect, useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { formatBytes, formatRelativeTime } from "../lib/format.js";
import { Badge, CopyButton, EmptyState, LinkChip } from "../components/UiPrimitives.jsx";

export function ApplicationsView({
  applications,
  initialLink,
  onClearInitialLink,
  onReloadApplications,
  onOpenTerminal,
  notify,
}) {
  const [linkInput, setLinkInput] = useState(initialLink || "");
  const [inspectResult, setInspectResult] = useState(null);
  const [inspectTab, setInspectTab] = useState("summary");
  const [contentData, setContentData] = useState(null);
  const [manifestData, setManifestData] = useState(undefined);
  const [changelogData, setChangelogData] = useState(undefined);
  const [contentSearch, setContentSearch] = useState("");
  const [installProposal, setInstallProposal] = useState(null);
  const [resetProposal, setResetProposal] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (initialLink) {
      setLinkInput(initialLink);
      void runInspect(initialLink);
      if (onClearInitialLink) onClearInitialLink();
    }
  }, [initialLink]);

  async function runInspect(targetLink) {
    const link = (targetLink ?? linkInput).trim();
    if (!link) return;
    setBusy("inspect");
    setInstallProposal(null);
    setContentData(null);
    setManifestData(undefined);
    setChangelogData(undefined);
    try {
      // Single fast pear info call; manifest, changelog, and files lazy-load on tab click.
      const result = await getApi().inspectLink({ link, includeManifest: false, includeChangelog: false });
      setInspectResult(result);
      if (result && result.info && result.info.manifest) setManifestData(result.info.manifest);
      if (result && result.changelog) setChangelogData(result.changelog);
      setInspectTab("summary");
      notify("Link inspected.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function loadManifestLazy() {
    if (!inspectResult || manifestData !== undefined) return;
    setBusy("manifest");
    try {
      const res = await getApi().inspectLink({ link: inspectResult.link, onlyManifest: true });
      setManifestData((res && res.manifest) || null);
      if (res && res.appType) {
        setInspectResult((prev) =>
          prev ? { ...prev, info: { ...prev.info, appType: res.appType } } : prev,
        );
      }
    } catch (err) {
      setManifestData(null);
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function loadChangelogLazy() {
    if (!inspectResult || changelogData !== undefined) return;
    setBusy("changelog");
    try {
      const res = await getApi().inspectLink({ link: inspectResult.link, onlyChangelog: true });
      setChangelogData((res && res.changelog) || { entries: [], empty: true });
    } catch (err) {
      setChangelogData({ entries: [], empty: true });
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function loadDriveFiles(offset = 0) {
    if (!inspectResult) return;
    setBusy("content");
    try {
      const res = await getApi().listContent({
        link: inspectResult.link,
        search: contentSearch,
        offset,
        limit: 100,
      });
      setContentData(res);
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleExportContent() {
    if (!inspectResult) return;
    setBusy("export");
    try {
      const res = await getApi().exportContent({ link: inspectResult.link });
      if (!res.canceled) notify(`Exported files to ${res.destination}.`, "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handlePrepareInstall() {
    if (!inspectResult) return;
    setBusy("prepare-install");
    try {
      const proposal = await getApi().prepareInstall({ link: inspectResult.link });
      setInstallProposal(proposal);
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmInstall() {
    if (!installProposal) return;
    setBusy("confirm-install");
    try {
      await getApi().confirmProposal({ token: installProposal.token });
      setInstallProposal(null);
      await onReloadApplications();
      notify("Application installed!", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handlePrepareReset(app) {
    setBusy(`prep-reset-${app.id}`);
    try {
      const proposal = await getApi().prepareApplicationReset({
        id: app.id,
        link: app.link,
        name: app.name,
      });
      setResetProposal(proposal);
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmReset() {
    if (!resetProposal) return;
    setBusy("confirm-reset");
    try {
      const res = await getApi().confirmApplicationReset({ token: resetProposal.token });
      setResetProposal(null);
      if (res && res.reset) {
        notify("Local cores cleared.", "success");
        await onReloadApplications();
      } else {
        notify("Local core reset cancelled.", "info");
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleOpenApp(id) {
    try {
      await getApi().openApplication({ id });
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function handleRevealApp(id) {
    try {
      await getApi().revealApplication({ id });
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  const info = inspectResult && inspectResult.info;

  const installedApps = applications.filter((a) => a.source !== "corestore");
  const corestoreApps = applications.filter((a) => a.source === "corestore");

  return (
    <div class="stack">
      {/* Link & Content Explorer */}
      <div class="card stack-sm">
        <h2 class="card-title">Pear Link & Content Explorer</h2>
        <p class="card-subtitle">
          Inspect metadata, platform targets, multisig policies, changelogs, and drive files before installing or mirroring any <span class="mono">pear://</span> link.
        </p>

        <form
          class="row"
          onSubmit={(e) => {
            e.preventDefault();
            void runInspect();
          }}
        >
          <input
            class="input input-mono"
            style={{ flex: 1 }}
            placeholder="pear://<key> or pear://<fork>.<length>.<key>"
            value={linkInput}
            onInput={(e) => setLinkInput(e.currentTarget.value)}
          />
          <button type="submit" class="btn btn-primary" disabled={busy === "inspect"}>
            {busy === "inspect" ? "Inspecting…" : "Inspect Link"}
          </button>
        </form>

        {busy === "inspect" ? (
          <div class="alert alert-info">
            Querying Pear sidecar &amp; Hyperswarm DHT for drive metadata… Remote or cold drives can take several seconds while discovering peers.
          </div>
        ) : null}

        {inspectResult && info ? (
          <div class="stack-sm" style={{ marginTop: "8px" }}>
            <div class="card-muted row-between">
              <div class="stack-sm" style={{ gap: "4px" }}>
                <div class="row">
                  <strong style={{ fontSize: "15px" }}>{info.productName || info.name || "Pear Drive"}</strong>
                  {info.version ? <Badge tone="ok">v{info.version}</Badge> : null}
                  {info.appType ? <Badge tone="info">{info.appType}</Badge> : null}
                  {info.writable === true ? <Badge tone="warn">Writable</Badge> : null}
                  {inspectResult.hostSupported === true ? (
                    <Badge tone="ok">Supports {inspectResult.hostTarget}</Badge>
                  ) : inspectResult.hostSupported === false ? (
                    <Badge tone="danger">No build for {inspectResult.hostTarget}</Badge>
                  ) : null}
                </div>
                <div class="row">
                  <LinkChip link={info.verlink || inspectResult.link} notify={notify} />
                  {info.length != null ? (
                    <span class="field-hint">
                      Length {info.length} · DB {formatBytes(info.byteLength)}
                      {info.blobs ? ` · Blobs ${formatBytes(info.blobs.byteLength)}` : ""}
                    </span>
                  ) : null}
                </div>
              </div>
              <div class="row">
                <button type="button" class="btn btn-primary btn-sm" onClick={handlePrepareInstall} disabled={busy === "prepare-install"}>
                  Install App…
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onClick={() => onOpenTerminal({ hintCommand: `pear info ${inspectResult.link}` })}
                >
                  Open in Terminal
                </button>
              </div>
            </div>

            {installProposal ? (
              <div class="card stack-sm" style={{ borderColor: "var(--pear-border)" }}>
                <h3 class="card-title">Confirm Application Install</h3>
                {installProposal.warnings.map((w, idx) => (
                  <div key={idx} class="alert alert-warn">{w.message}</div>
                ))}
                <div class="row-between">
                  <div class="field-hint">
                    Host target: <span class="mono">{installProposal.hostTarget}</span>
                    {installProposal.matchedTarget && installProposal.matchedTarget.size
                      ? ` · Download size ~${formatBytes(installProposal.matchedTarget.size)}`
                      : ""}
                  </div>
                  <div class="row">
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => {
                        void getApi().rejectProposal({ token: installProposal.token }).catch(() => {});
                        setInstallProposal(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      class="btn btn-primary btn-sm"
                      disabled={busy === "confirm-install"}
                      onClick={handleConfirmInstall}
                    >
                      {busy === "confirm-install" ? "Installing…" : "Install Application"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div class="tab-bar">
              {[
                { id: "summary", label: "Summary" },
                { id: "targets", label: `Targets (${(info.targets || []).length})` },
                { id: "files", label: "Drive Files" },
                { id: "manifest", label: "Manifest & Keys" },
                { id: "changelog", label: "Changelog" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class={`tab-btn ${inspectTab === t.id ? "active" : ""}`}
                  onClick={() => {
                    setInspectTab(t.id);
                    if (t.id === "files" && !contentData) void loadDriveFiles(0);
                    if (t.id === "manifest" && manifestData === undefined) void loadManifestLazy();
                    if (t.id === "changelog" && changelogData === undefined) void loadChangelogLazy();
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {inspectTab === "summary" ? (
              <div class="grid-2">
                <div class="card-muted stack-sm">
                  <div class="field-label">Upgrade Links</div>
                  {info.upgradeChannels ? (
                    Object.entries(info.upgradeChannels).map(([ch, l]) => (
                      <div key={ch} class="row-between">
                        <Badge tone="info">{ch}</Badge>
                        <LinkChip link={l} notify={notify} />
                      </div>
                    ))
                  ) : (
                    <LinkChip link={info.upgradeLink} notify={notify} />
                  )}
                </div>
                <div class="card-muted stack-sm">
                  <div class="field-label">Multisig Policy</div>
                  {info.multisig ? (
                    <div class="stack-sm">
                      <div>Quorum: <strong>{info.multisig.quorum}</strong> of {(info.multisig.publicKeys || []).length} signers</div>
                      {(info.multisig.publicKeys || []).map((k) => (
                        <div key={k} class="row-between">
                          <span class="mono text-secondary" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{k}</span>
                          <CopyButton text={k} notify={notify} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span class="text-muted">Single-writer or non-multisig drive</span>
                  )}
                </div>
              </div>
            ) : null}

            {inspectTab === "targets" ? (
              (info.targets || []).length === 0 ? (
                <div class="text-muted">No platform targets reported in drive metadata.</div>
              ) : (
                <div class="table-wrap">
                  <table class="table">
                    <thead>
                      <tr>
                        <th>Platform Target</th>
                        <th>Size</th>
                        <th>Host Match</th>
                      </tr>
                    </thead>
                    <tbody>
                      {info.targets.map((t) => (
                        <tr key={t.platform}>
                          <td class="mono"><strong>{t.platform}</strong></td>
                          <td>{formatBytes(t.size)}</td>
                          <td>
                            {t.platform === inspectResult.hostTarget ? (
                              <Badge tone="ok">Current Host</Badge>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}

            {inspectTab === "files" ? (
              <div class="stack-sm">
                <div class="row-between">
                  <div class="row" style={{ flex: 1 }}>
                    <input
                      class="input"
                      style={{ maxWidth: "320px" }}
                      placeholder="Filter files by path…"
                      value={contentSearch}
                      onInput={(e) => setContentSearch(e.currentTarget.value)}
                    />
                    <button type="button" class="btn btn-sm" onClick={() => loadDriveFiles(0)} disabled={busy === "content"}>
                      {busy === "content" ? "Loading…" : "Filter"}
                    </button>
                  </div>
                  <button type="button" class="btn btn-sm" onClick={handleExportContent} disabled={busy === "export"}>
                    Export Files…
                  </button>
                </div>
                {contentData ? (
                  <div class="table-wrap" style={{ maxHeight: "260px", overflowY: "auto" }}>
                    <table class="table">
                      <thead>
                        <tr>
                          <th>Path ({contentData.totalEntries})</th>
                          <th>Size</th>
                        </tr>
                      </thead>
                      <tbody>
                        {contentData.entries.map((entry, idx) => (
                          <tr key={idx}>
                            <td class="mono">{entry.path}</td>
                            <td>{formatBytes(entry.bytes)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div class="text-muted">Loading file list…</div>
                )}
              </div>
            ) : null}

            {inspectTab === "manifest" ? (
              <div class="stack-sm">
                <div class="grid-3">
                  <div class="card-muted">
                    <div class="field-label">Project Key</div>
                    <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{info.keys && info.keys.project || "—"}</div>
                  </div>
                  <div class="card-muted">
                    <div class="field-label">Content / Blobs Key</div>
                    <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{(info.blobs && info.blobs.key) || (info.keys && info.keys.content) || "—"}</div>
                  </div>
                  <div class="card-muted">
                    <div class="field-label">Discovery Key</div>
                    <div class="mono text-secondary" style={{ wordBreak: "break-all" }}>{info.keys && info.keys.discovery || "—"}</div>
                  </div>
                </div>
                <pre class="code-block">
                  {busy === "manifest"
                    ? "Loading manifest from drive…"
                    : JSON.stringify(manifestData || info.manifest || { note: "No manifest returned" }, null, 2)}
                </pre>
              </div>
            ) : null}

            {inspectTab === "changelog" ? (
              busy === "changelog" ? (
                <div class="text-muted">Loading published changelog…</div>
              ) : changelogData && changelogData.entries && changelogData.entries.length > 0 ? (
                <div class="stack-sm">
                  {changelogData.entries.map((entry, idx) => (
                    <div key={idx} class="card-muted">
                      <div class="row-between">
                        <strong>v{entry.version || "entry"}</strong>
                        <span class="text-muted">{entry.date || ""}</span>
                      </div>
                      <div class="text-secondary" style={{ marginTop: "4px", whiteSpace: "pre-wrap" }}>{entry.notes}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div class="text-muted">No published changelog entries found for this link.</div>
              )
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Reset Local Data Confirmation Preview */}
      {resetProposal ? (
        <div class="card stack-sm" style={{ borderColor: "var(--danger-border)" }}>
          <h3 class="card-title">Clear Local Corestore Data — {resetProposal.appLabel}</h3>
          <div class="alert alert-danger">
            Matched <strong>{resetProposal.matchedCores.length}</strong> local core(s) totaling{" "}
            <strong>{formatBytes(resetProposal.totalBytes)}</strong>.
            {resetProposal.hasWritable
              ? " Includes WRITABLE cores — unpublished local drive data could be lost!"
              : " Clicking Continue opens the native typed confirmation window."}
          </div>
          <div class="row" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => {
                void getApi().rejectProposal({ token: resetProposal.token }).catch(() => {});
                setResetProposal(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-danger btn-sm"
              disabled={busy === "confirm-reset"}
              onClick={handleConfirmReset}
            >
              Continue to Confirmation…
            </button>
          </div>
        </div>
      ) : null}

      {/* Installed Applications Library */}
      <div class="card stack-sm">
        <div class="row-between">
          <div>
            <h2 class="card-title">Installed Pear Applications ({installedApps.length})</h2>
            <p class="card-subtitle">Installed desktop bundles and CLI apps (Electron, Bare, native) enriched with local Corestore usage.</p>
          </div>
          <button type="button" class="btn btn-sm" onClick={onReloadApplications}>
            Rescan Apps
          </button>
        </div>

        {installedApps.length === 0 ? (
          <EmptyState
            title="No installed OS applications found"
            description="Inspect a pear:// link above to install an application, or check cached pear:// apps in Corestore below."
          />
        ) : (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Application</th>
                  <th>Location &amp; Pear Link</th>
                  <th>Local Storage</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {installedApps.map((app) => (
                  <tr key={app.id}>
                    <td>
                      <strong>{app.name}</strong>
                      <div class="row" style={{ gap: "5px", marginTop: "3px" }}>
                        {app.version ? <Badge tone="ok">v{app.version}</Badge> : null}
                        {app.channel ? <Badge tone="info">{app.channel}</Badge> : null}
                        {app.runtimeKind ? <Badge>{app.runtimeKind}</Badge> : null}
                      </div>
                      {app.bundleId ? <div class="mono text-muted">{app.bundleId}</div> : null}
                    </td>
                    <td>
                      <div class="mono text-secondary">{app.installPath || "—"}</div>
                      {app.link ? (
                        <div style={{ marginTop: "4px" }}>
                          <LinkChip
                            link={app.link}
                            onInspect={(link) => {
                              setLinkInput(link);
                              void runInspect(link);
                            }}
                            notify={notify}
                          />
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {app.coreBytes != null ? (
                        <div>
                          <strong>{formatBytes(app.coreBytes)}</strong>
                          {app.coreLength != null ? <div class="field-hint">len {app.coreLength}</div> : null}
                        </div>
                      ) : (
                        <span class="text-muted">Not in Corestore</span>
                      )}
                    </td>
                    <td>
                      <div class="row" style={{ gap: "6px" }}>
                        <button type="button" class="btn btn-primary btn-sm" disabled={!app.installPath || app.exists === false} onClick={() => handleOpenApp(app.id)}>
                          Open
                        </button>
                        <button type="button" class="btn btn-sm" disabled={!app.installPath || app.exists === false} onClick={() => handleRevealApp(app.id)}>
                          Reveal
                        </button>
                        <button
                          type="button"
                          class="btn btn-danger btn-sm"
                          disabled={busy === `prep-reset-${app.id}`}
                          onClick={() => handlePrepareReset(app)}
                        >
                          Clear Cores
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cached & Staged pear:// Apps & Drives in Corestore */}
      <div class="card stack-sm">
        <div class="row-between">
          <div>
            <h2 class="card-title">Local Corestore pear:// Apps &amp; Drives ({corestoreApps.length})</h2>
            <p class="card-subtitle">
              All non-bundle <span class="mono">pear://</span> apps cached or staged locally (Bare CLIs, TUIs, mobile bundles, and standalone drives).
            </p>
          </div>
        </div>

        {corestoreApps.length === 0 ? (
          <div class="text-muted">No additional pear:// drives found in Corestore.</div>
        ) : (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>App / Drive</th>
                  <th>Pear Link</th>
                  <th>Local Storage</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {corestoreApps.map((app) => (
                  <tr key={app.id}>
                    <td>
                      <strong>{app.name}</strong>
                      <div class="row" style={{ gap: "5px", marginTop: "3px" }}>
                        {app.writable ? <Badge tone="warn">Writable</Badge> : <Badge>Cached</Badge>}
                        {app.runtimeKind && app.runtimeKind !== "pear" ? <Badge tone="info">{app.runtimeKind}</Badge> : null}
                      </div>
                    </td>
                    <td>
                      <LinkChip
                        link={app.link}
                        onInspect={(link) => {
                          setLinkInput(link);
                          void runInspect(link);
                        }}
                        notify={notify}
                      />
                    </td>
                    <td>
                      <strong>{formatBytes(app.coreBytes)}</strong>
                      {app.coreLength != null ? <div class="field-hint">len {app.coreLength}</div> : null}
                    </td>
                    <td>
                      <div class="row" style={{ gap: "6px" }}>
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          onClick={() => {
                            setLinkInput(app.link);
                            void runInspect(app.link);
                          }}
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => onOpenTerminal({ hintCommand: `pear install ${app.link}` })}
                        >
                          Terminal
                        </button>
                        <button
                          type="button"
                          class="btn btn-danger btn-sm"
                          disabled={busy === `prep-reset-${app.id}`}
                          onClick={() => handlePrepareReset(app)}
                        >
                          Clear Cores
                        </button>
                      </div>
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
