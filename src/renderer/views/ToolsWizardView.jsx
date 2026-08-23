import { useEffect, useMemo, useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { Badge, CopyButton } from "../components/UiPrimitives.jsx";

function buildPreviewArgv(tool, command, positionals, options) {
  if (!tool || !command) return [];
  const argv = [tool.binary];
  if (command.bareVersionFlag) {
    argv.push("--version");
    return argv;
  }
  if (!command.omitCommandId && !command.bareDefaultEntry) {
    argv.push(command.id);
  }
  for (const opt of command.options || []) {
    if (!opt.beforePositionals) continue;
    const val = options[opt.id];
    if (opt.type === "boolean" && val) argv.push(opt.flag);
  }
  for (const pos of command.positionals || []) {
    const val = positionals[pos.id];
    if (val !== undefined && val !== "") argv.push(String(val));
  }
  for (const opt of command.options || []) {
    if (opt.beforePositionals) continue;
    const val = options[opt.id];
    if (val === undefined || val === "" || val === false) continue;
    if (opt.type === "boolean") {
      if (val) argv.push(opt.flag);
    } else if (opt.repeatable && Array.isArray(val)) {
      for (const item of val) {
        if (item) argv.push(opt.flag, String(item));
      }
    } else {
      argv.push(opt.flag, String(val));
    }
  }
  return argv;
}

function formatCmdPreview(argv) {
  return argv
    .map((part) => (/^[a-zA-Z0-9._/:@=-]+$/u.test(part) ? part : `'${part.replaceAll("'", "'\\''")}'`))
    .join(" ");
}

function riskTone(risk) {
  if (risk === "read") return "ok";
  if (risk === "destructive") return "danger";
  if (risk === "tty") return "warn";
  return "info";
}

export function ToolsWizardView({
  projects,
  selectedProjectId,
  processEvents,
  activeRunId,
  onClearProcessOutput,
  onActiveRunChange,
  onNavigate,
  onOpenTerminal,
  notify,
}) {
  const [tools, setTools] = useState([]);
  const [selectedToolId, setSelectedToolId] = useState("pear");
  const [selectedCommandId, setSelectedCommandId] = useState("info");
  const [search, setSearch] = useState("");
  const [showOptional, setShowOptional] = useState(false);
  const [cwdOverride, setCwdOverride] = useState("");
  const [projectScopeId, setProjectScopeId] = useState(selectedProjectId || "");
  const [positionals, setPositionals] = useState({});
  const [options, setOptions] = useState({});
  const [repeatableDraft, setRepeatableDraft] = useState({});
  const [outputTab, setOutputTab] = useState("terminal");
  const [interactiveNotice, setInteractiveNotice] = useState(null);
  const [running, setRunning] = useState(false);

  const selectedProject = projects.find((p) => p.id === projectScopeId) || null;

  useEffect(() => {
    void loadTools(projectScopeId || null);
  }, [projectScopeId]);

  async function loadTools(projectId) {
    try {
      const list = await getApi().listTools({ projectId });
      setTools(list || []);
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  const activeTool = useMemo(
    () => tools.find((t) => t.id === selectedToolId) || tools[0] || null,
    [tools, selectedToolId],
  );

  const filteredCommands = useMemo(() => {
    if (!activeTool) return [];
    const q = search.trim().toLowerCase();
    return activeTool.commands.filter(
      (c) => !q || c.id.toLowerCase().includes(q) || c.label.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
    );
  }, [activeTool, search]);

  const activeCommand = useMemo(() => {
    if (!activeTool) return null;
    return activeTool.commands.find((c) => c.id === selectedCommandId) || activeTool.commands[0] || null;
  }, [activeTool, selectedCommandId]);

  useEffect(() => {
    if (!activeCommand) return;
    const defaultPos = {};
    const defaultOpts = {};
    for (const p of activeCommand.positionals || []) {
      if (p.default !== undefined) defaultPos[p.id] = p.default;
    }
    for (const o of activeCommand.options || []) {
      if (o.default !== undefined) defaultOpts[o.id] = o.default;
    }
    if (activeTool && activeTool.supportsJson && (activeCommand.options || []).some((o) => o.id === "json")) {
      defaultOpts.json = true;
    }
    setPositionals(defaultPos);
    setOptions(defaultOpts);
    setRepeatableDraft({});
    setInteractiveNotice(null);
    setShowOptional(false);
  }, [activeTool && activeTool.id, activeCommand && activeCommand.id]);

  // Collect known Pear links from projects for quick-fill autocomplete
  const knownLinks = useMemo(() => {
    const set = new Set();
    for (const p of projects) {
      if (p.upgradeLink) set.add(p.upgradeLink);
      if (p.upgradeChannels) {
        for (const l of Object.values(p.upgradeChannels)) set.add(l);
      }
    }
    return [...set];
  }, [projects]);

  const previewArgv = useMemo(
    () => buildPreviewArgv(activeTool, activeCommand, positionals, options),
    [activeTool, activeCommand, positionals, options],
  );
  const previewCommand = formatCmdPreview(previewArgv);

  const isInteractive = Boolean(
    activeCommand
      && (activeCommand.interactiveOnly
        || (Array.isArray(activeCommand.interactiveCommands)
          && positionals.command
          && activeCommand.interactiveCommands.includes(positionals.command))),
  );

  function cleanValuesForSubmit() {
    const cleanPos = {};
    const cleanOpts = {};
    for (const field of (activeCommand && activeCommand.positionals) || []) {
      const val = positionals[field.id];
      if (val === undefined || val === "") continue;
      cleanPos[field.id] = field.type === "integer" ? Number(val) : val;
    }
    for (const field of (activeCommand && activeCommand.options) || []) {
      const val = options[field.id];
      if (val === undefined || val === "" || val === false) continue;
      if (field.repeatable) {
        if (Array.isArray(val) && val.length > 0) cleanOpts[field.id] = val;
      } else if (field.type === "integer") {
        cleanOpts[field.id] = Number(val);
      } else {
        cleanOpts[field.id] = val;
      }
    }
    return { positionals: cleanPos, options: cleanOpts };
  }

  async function handleRun(mode = "run") {
    if (!activeTool || !activeCommand) return;
    setRunning(true);
    setInteractiveNotice(null);
    onClearProcessOutput();
    try {
      const res = await getApi().runTool({
        toolId: activeTool.id,
        commandId: activeCommand.id,
        mode,
        values: mode === "help" ? {} : cleanValuesForSubmit(),
        projectId: projectScopeId || null,
        cwd: cwdOverride.trim() || null,
      });
      if (res.accepted) {
        onActiveRunChange(res.runId);
        notify(`Started: ${res.hintCommand}`, "info");
      } else if (res.reason === "interactive-required") {
        setInteractiveNotice(res);
      } else if (res.reason === "demo-mode") {
        notify(res.message || "Demo mode previewed command.", "info");
      } else if (res.reason === "cancelled") {
        notify("Execution cancelled.", "info");
      }
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setRunning(false);
    }
  }

  async function handleCancel() {
    if (!activeRunId) return;
    try {
      await getApi().cancelTool({ runId: activeRunId });
      notify("Cancellation signal sent.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  async function browsePath(kind, onPicked) {
    try {
      const picked = kind === "file" ? await getApi().selectFile() : await getApi().selectDirectory();
      if (picked && picked.path) onPicked(picked.path);
    } catch (err) {
      notify(unwrapError(err), "error");
    }
  }

  function renderFieldInput(field, value, onChange) {
    if (field.type === "boolean") {
      return (
        <label class="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.currentTarget.checked)}
          />
          <span>{field.description}</span>
          {field.destructive ? <Badge tone="danger">Destructive</Badge> : null}
        </label>
      );
    }

    if (field.type === "enum") {
      return (
        <select
          class="select"
          value={value || ""}
          onChange={(e) => onChange(e.currentTarget.value)}
        >
          {!field.required ? <option value="">(default / unset)</option> : null}
          {(field.choices || []).map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      );
    }

    if (field.repeatable) {
      const items = Array.isArray(value) ? value : [];
      const draft = repeatableDraft[field.id] || "";
      return (
        <div class="stack-sm">
          <div class="row">
            <input
              class="input input-mono"
              style={{ flex: 1 }}
              placeholder={field.description}
              value={draft}
              onInput={(e) => setRepeatableDraft({ ...repeatableDraft, [field.id]: e.currentTarget.value })}
            />
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => {
                if (!draft.trim()) return;
                onChange([...items, draft.trim()]);
                setRepeatableDraft({ ...repeatableDraft, [field.id]: "" });
              }}
            >
              + Add
            </button>
          </div>
          {items.length > 0 ? (
            <div class="row">
              {items.map((item, idx) => (
                <span key={idx} class="badge">
                  <span class="mono">{item}</span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    style={{ padding: "0 4px" }}
                    onClick={() => onChange(items.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      );
    }

    if (field.inputKind === "file" || field.inputKind === "directory") {
      return (
        <div class="row">
          <input
            class="input input-mono"
            style={{ flex: 1 }}
            placeholder={field.description}
            value={value || ""}
            onInput={(e) => onChange(e.currentTarget.value)}
          />
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => browsePath(field.inputKind, onChange)}
          >
            Browse…
          </button>
        </div>
      );
    }

    if (field.inputKind === "pear-link") {
      return (
        <div class="stack-sm" style={{ gap: "4px" }}>
          <input
            class="input input-mono"
            placeholder="pear://..."
            value={value || ""}
            onInput={(e) => onChange(e.currentTarget.value)}
          />
          {knownLinks.length > 0 ? (
            <div class="row">
              <span class="field-hint">Quick fill:</span>
              {knownLinks.slice(0, 3).map((link) => (
                <button
                  key={link}
                  type="button"
                  class="btn btn-ghost btn-sm mono"
                  onClick={() => onChange(link)}
                >
                  {link.slice(0, 18)}…
                </button>
              ))}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <input
        type={field.type === "integer" ? "number" : "text"}
        class="input input-mono"
        placeholder={field.description}
        value={value ?? ""}
        onInput={(e) => onChange(e.currentTarget.value)}
      />
    );
  }

  const textOutput = processEvents
    .filter((e) => e.type === "stdout" || e.type === "stderr" || e.type === "error")
    .map((e) => (e.type === "error" ? `[error] ${e.message}\n` : e.data || ""))
    .join("");
  const structuredEvents = processEvents.filter((e) => e.type === "structured").map((e) => e.event);

  return (
    <div class="stack">
      {/* Tool Picker Strip */}
      <div class="card stack-sm">
        <div class="row-between">
          <div>
            <h2 class="card-title">Guided Pear* Ecosystem Tool Wizard</h2>
            <p class="card-subtitle">
              Build valid commands across Pear CLI and Holepunch companion tools with parameter guidance, live preview, and 1-click Terminal handoff.
            </p>
          </div>
          <div class="row">
            <select
              class="select"
              style={{ width: "220px" }}
              value={projectScopeId}
              onChange={(e) => setProjectScopeId(e.currentTarget.value)}
            >
              <option value="">Global Toolchain Scope</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>Project: {p.productName || p.name}</option>
              ))}
            </select>
            <button
              type="button"
              class="btn btn-sm"
              onClick={() =>
                onOpenTerminal({
                  projectId: projectScopeId || null,
                  cwd: cwdOverride.trim() || null,
                  hintCommand: previewCommand,
                })
              }
            >
              Open Pear Terminal
            </button>
          </div>
        </div>

        <div class="row">
          {tools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              class={`tab-btn ${activeTool && tool.id === activeTool.id ? "active" : ""}`}
              onClick={() => {
                setSelectedToolId(tool.id);
                if (tool.commands && tool.commands[0]) setSelectedCommandId(tool.commands[0].id);
              }}
            >
              <span class={`status-dot ${tool.available ? "ok" : "warn"}`} style={{ display: "inline-block", marginRight: "6px" }} />
              {tool.name}
              {tool.source === "project" ? " (local)" : ""}
            </button>
          ))}
        </div>
      </div>

      <div class="split-view-wide">
        {/* Left: Command catalog */}
        <div class="card stack-sm">
          <input
            class="input"
            placeholder="Filter commands…"
            value={search}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <div class="stack-sm" style={{ maxHeight: "540px", overflowY: "auto" }}>
            {filteredCommands.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                class={`list-item ${activeCommand && cmd.id === activeCommand.id ? "active" : ""}`}
                onClick={() => setSelectedCommandId(cmd.id)}
              >
                <div class="row-between">
                  <strong class="mono">{cmd.id}</strong>
                  <Badge tone={riskTone(cmd.risk)}>{cmd.risk}</Badge>
                </div>
                <div class="field-hint">{cmd.description}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Parameter builder + Live preview + Streaming output */}
        {activeTool && activeCommand ? (
          <div class="stack">
            <div class="card stack-sm">
              <div class="row-between">
                <div>
                  <div class="row">
                    <h3 class="card-title" style={{ margin: 0 }}>
                      {activeTool.name} · <span class="mono">{activeCommand.id}</span>
                    </h3>
                    <Badge tone={riskTone(activeCommand.risk)}>{activeCommand.risk}</Badge>
                    {activeCommand.minVersion ? <Badge>Pear {activeCommand.minVersion}+</Badge> : null}
                  </div>
                  <p class="card-subtitle" style={{ marginTop: "4px" }}>{activeCommand.description}</p>
                </div>
                {activeCommand.guidedWorkspace ? (
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onClick={() => onNavigate(activeCommand.guidedWorkspace)}
                  >
                    Open Dedicated Workspace →
                  </button>
                ) : null}
              </div>

              {!activeTool.available ? (
                <div class="alert alert-warn">
                  <strong>{activeTool.binary}</strong> was not found in PATH{selectedProject ? ` or ${selectedProject.name}/node_modules/.bin` : ""}.
                  You can still compose and copy the command or run it in Pear Terminal.
                </div>
              ) : null}

              {activeCommand.unsupportedReason && activeTool.available ? (
                <div class="alert alert-warn">{activeCommand.unsupportedReason}</div>
              ) : null}

              {/* Working Directory */}
              <div class="field">
                <label class="field-label">Working Directory</label>
                <div class="row">
                  <input
                    class="input input-mono"
                    style={{ flex: 1 }}
                    placeholder={selectedProject ? selectedProject.canonicalPath : "Home directory (default)"}
                    value={cwdOverride}
                    onInput={(e) => setCwdOverride(e.currentTarget.value)}
                  />
                  <button type="button" class="btn btn-sm" onClick={() => browsePath("directory", setCwdOverride)}>
                    Browse…
                  </button>
                </div>
              </div>

              {/* Positionals */}
              {(activeCommand.positionals || []).length > 0 ? (
                <div class="stack-sm">
                  <div class="metric-label">Arguments</div>
                  {activeCommand.positionals.map((field) => (
                    <div key={field.id} class="field">
                      <label class="field-label">
                        {field.label} {field.required ? <Badge tone="info">Required</Badge> : <span class="text-muted">(optional)</span>}
                      </label>
                      {renderFieldInput(field, positionals[field.id], (val) =>
                        setPositionals((prev) => ({ ...prev, [field.id]: val })),
                      )}
                      <div class="field-hint">{field.description}</div>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Options */}
              {(activeCommand.options || []).length > 0 ? (
                <div class="stack-sm">
                  <div class="row-between">
                    <div class="metric-label">Options ({activeCommand.options.length})</div>
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      onClick={() => setShowOptional(!showOptional)}
                    >
                      {showOptional ? "Hide Optional Flags" : "Show All Flags"}
                    </button>
                  </div>
                  {activeCommand.options
                    .filter((opt) => showOptional || opt.id === "json" || opt.id === "dry-run" || opt.default !== undefined)
                    .map((field) => (
                      <div key={field.id} class="field">
                        <label class="field-label">
                          {field.label} <span class="mono text-muted">({field.flag})</span>
                        </label>
                        {renderFieldInput(field, options[field.id], (val) =>
                          setOptions((prev) => ({ ...prev, [field.id]: val })),
                        )}
                      </div>
                    ))}
                </div>
              ) : null}

              {/* Live Command Preview & Action Bar */}
              <div class="card-muted stack-sm">
                <div class="row-between">
                  <span class="metric-label">Command Preview</span>
                  <CopyButton text={previewCommand} label="Copy Command" notify={notify} />
                </div>
                <div class="mono" style={{ color: "var(--pear)", wordBreak: "break-all" }}>
                  $ {previewCommand}
                </div>

                {interactiveNotice ? (
                  <div class="alert alert-info row-between">
                    <span>{interactiveNotice.message}</span>
                    <button
                      type="button"
                      class="btn btn-primary btn-sm"
                      onClick={() =>
                        onOpenTerminal({
                          projectId: projectScopeId || null,
                          cwd: interactiveNotice.cwd || cwdOverride || null,
                          hintCommand: interactiveNotice.hintCommand,
                        })
                      }
                    >
                      Launch Pear Terminal
                    </button>
                  </div>
                ) : null}

                <div class="row">
                  {isInteractive ? (
                    <button
                      type="button"
                      class="btn btn-primary"
                      onClick={() =>
                        onOpenTerminal({
                          projectId: projectScopeId || null,
                          cwd: cwdOverride.trim() || null,
                          hintCommand: previewCommand,
                        })
                      }
                    >
                      Open in Pear Terminal (TTY)
                    </button>
                  ) : (
                    <button
                      type="button"
                      class="btn btn-primary"
                      disabled={running || Boolean(activeRunId) || !activeTool.available}
                      onClick={() => handleRun("run")}
                    >
                      {activeRunId ? "Running…" : "Run Command"}
                    </button>
                  )}

                  <button
                    type="button"
                    class="btn"
                    disabled={running || Boolean(activeRunId) || !activeTool.available}
                    onClick={() => handleRun("help")}
                  >
                    Show --help
                  </button>

                  {!isInteractive ? (
                    <button
                      type="button"
                      class="btn"
                      onClick={() =>
                        onOpenTerminal({
                          projectId: projectScopeId || null,
                          cwd: cwdOverride.trim() || null,
                          hintCommand: previewCommand,
                        })
                      }
                    >
                      Open in Terminal
                    </button>
                  ) : null}

                  {activeRunId ? (
                    <button type="button" class="btn btn-danger" onClick={handleCancel}>
                      Cancel Run
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Streaming Output Viewer */}
            <div class="card stack-sm">
              <div class="row-between">
                <div class="row">
                  <button
                    type="button"
                    class={`tab-btn ${outputTab === "terminal" ? "active" : ""}`}
                    onClick={() => setOutputTab("terminal")}
                  >
                    Terminal Output
                  </button>
                  <button
                    type="button"
                    class={`tab-btn ${outputTab === "ndjson" ? "active" : ""}`}
                    onClick={() => setOutputTab("ndjson")}
                  >
                    Structured Events ({structuredEvents.length})
                  </button>
                </div>
                <button type="button" class="btn btn-ghost btn-sm" onClick={onClearProcessOutput}>
                  Clear Output
                </button>
              </div>

              {outputTab === "terminal" ? (
                <pre class="terminal-output">
                  {textOutput || "Run a command or click Show --help to stream output here."}
                </pre>
              ) : (
                <pre class="terminal-output">
                  {structuredEvents.length > 0
                    ? structuredEvents.map((ev) => JSON.stringify(ev)).join("\n")
                    : "Enable --json on a Pear command to see parsed NDJSON events here."}
                </pre>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
