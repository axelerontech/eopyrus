import { useEffect, useState } from "preact/hooks";
import { getApi, unwrapError } from "../lib/api.js";
import { formatBytes, formatRelativeTime, formatSpeed, shortKey } from "../lib/format.js";
import { Badge, CopyButton, EmptyState, LinkChip } from "../components/UiPrimitives.jsx";

export function NetworkView({
  seeds,
  infraServices,
  onReloadNetwork,
  onInspectLink,
  notify,
}) {
  const [identities, setIdentities] = useState(null);
  const [loadingIds, setLoadingIds] = useState(false);
  const [busy, setBusy] = useState(null);

  // Seed start form
  const [seedForm, setSeedForm] = useState({
    link: "",
    label: "",
    blindPeer: "",
    untilSync: "",
  });

  // Blind Peer & Relay forms
  const [bpTrustedPeer, setBpTrustedPeer] = useState("");
  const [bpRequestForm, setBpRequestForm] = useState({ key: "", peer: "", coreOnly: false });

  useEffect(() => {
    void fetchIdentities(false);
  }, []);

  async function fetchIdentities(refresh = false) {
    setLoadingIds(true);
    try {
      const ids = await getApi().getIdentities({ refresh });
      setIdentities(ids);
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setLoadingIds(false);
    }
  }

  async function handleStartSeed(event) {
    event.preventDefault();
    if (!seedForm.link.trim()) return;
    setBusy("start-seed");
    try {
      const untilSync = seedForm.untilSync
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await getApi().startSeed({
        link: seedForm.link.trim(),
        label: seedForm.label.trim() || null,
        blindPeer: seedForm.blindPeer.trim() || null,
        untilSync,
      });
      setSeedForm({ link: "", label: "", blindPeer: "", untilSync: "" });
      await onReloadNetwork();
      notify("Seed service started.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleStopSeed(id) {
    setBusy(`stop-seed-${id}`);
    try {
      await getApi().stopSeed({ id });
      await onReloadNetwork();
      notify("Seed stopped.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleRestoreSeed(id) {
    setBusy(`restore-seed-${id}`);
    try {
      await getApi().restoreSeed({ id });
      await onReloadNetwork();
      notify("Seed restarted.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleStartBlindPeer(event) {
    event.preventDefault();
    setBusy("start-bp");
    try {
      await getApi().startBlindPeer({
        trustedPeer: bpTrustedPeer.trim() || null,
      });
      setBpTrustedPeer("");
      await onReloadNetwork();
      notify("Local Blind Peer started.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleRequestBlindPeer(event) {
    event.preventDefault();
    if (!bpRequestForm.key.trim()) return;
    setBusy("req-bp");
    try {
      await getApi().requestBlindPeer({
        key: bpRequestForm.key.trim(),
        peer: bpRequestForm.peer.trim() || null,
        coreOnly: bpRequestForm.coreOnly,
      });
      setBpRequestForm({ key: "", peer: "", coreOnly: false });
      notify("Blind peer mirror request submitted.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleStartBlindRelay() {
    setBusy("start-relay");
    try {
      await getApi().startBlindRelay({});
      await onReloadNetwork();
      notify("Local Blind Relay started.", "success");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleStopInfra(id) {
    setBusy(`stop-infra-${id}`);
    try {
      await getApi().stopInfraService({ id });
      await onReloadNetwork();
      notify("Infrastructure service stopped.", "info");
    } catch (err) {
      notify(unwrapError(err), "error");
    } finally {
      setBusy(null);
    }
  }

  const identityItems = [
    { label: "Seed Identity", key: identities && identities.seed },
    { label: "Blind Peer Key", key: identities && identities.blindPeer },
    { label: "Blind Relay Key", key: identities && identities.blindRelay },
    { label: "Blind Peer Client", key: identities && identities.blindPeerClient },
  ];

  return (
    <div class="stack">
      {/* Local Network Identities (Pear 3.8+) */}
      <div class="card stack-sm">
        <div class="row-between">
          <div>
            <h2 class="card-title">Local Network Identities</h2>
            <p class="card-subtitle">Public keys from <span class="mono">pear identity</span> used for trusted peers, blind peering, and NAT relays.</p>
          </div>
          <button type="button" class="btn btn-sm" onClick={() => fetchIdentities(true)} disabled={loadingIds}>
            {loadingIds ? "Loading…" : "Refresh Keys"}
          </button>
        </div>
        <div class="grid-4">
          {identityItems.map((item) => (
            <div key={item.label} class="card-muted stack-sm" style={{ gap: "6px" }}>
              <div class="metric-label">{item.label}</div>
              <div class="mono" title={item.key || ""}>
                {item.key ? shortKey(item.key, 14, 6) : "Unavailable"}
              </div>
              <div>
                <CopyButton text={item.key} label="Copy Key" notify={notify} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Seed Services */}
      <div class="grid-2">
        <form class="card stack-sm" onSubmit={handleStartSeed}>
          <h3 class="card-title">Start Pear Seed</h3>
          <p class="card-subtitle">Announce a Pear link on Hyperswarm and serve blocks to peers.</p>
          <div class="field">
            <label class="field-label">Pear Link</label>
            <input
              class="input input-mono"
              required
              placeholder="pear://<key>"
              value={seedForm.link}
              onInput={(e) => setSeedForm({ ...seedForm, link: e.currentTarget.value })}
            />
          </div>
          <div class="grid-2">
            <div class="field">
              <label class="field-label">Label (optional)</label>
              <input
                class="input"
                placeholder="e.g. Production Seed"
                value={seedForm.label}
                onInput={(e) => setSeedForm({ ...seedForm, label: e.currentTarget.value })}
              />
            </div>
            <div class="field">
              <label class="field-label">--blind-peer Key (Pear 3.8+)</label>
              <input
                class="input input-mono"
                placeholder="Optional remote blind peer"
                value={seedForm.blindPeer}
                onInput={(e) => setSeedForm({ ...seedForm, blindPeer: e.currentTarget.value })}
              />
            </div>
          </div>
          <div class="field">
            <label class="field-label">--until-sync Peer Keys (comma-separated, optional)</label>
            <input
              class="input input-mono"
              placeholder="Exit automatically once listed peers finish syncing"
              value={seedForm.untilSync}
              onInput={(e) => setSeedForm({ ...seedForm, untilSync: e.currentTarget.value })}
            />
          </div>
          <div>
            <button type="submit" class="btn btn-primary" disabled={busy === "start-seed"}>
              {busy === "start-seed" ? "Starting…" : "Start Seeding"}
            </button>
          </div>
        </form>

        <div class="card stack-sm">
          <h3 class="card-title">Blind Peer & Blind Relay (Pear 3.8+)</h3>
          <form class="stack-sm" onSubmit={handleStartBlindPeer}>
            <div class="field">
              <label class="field-label">Start Local Blind Peer (optional --trusted-peer key)</label>
              <div class="row">
                <input
                  class="input input-mono"
                  style={{ flex: 1 }}
                  placeholder="Optional trusted peer public key"
                  value={bpTrustedPeer}
                  onInput={(e) => setBpTrustedPeer(e.currentTarget.value)}
                />
                <button type="submit" class="btn btn-primary btn-sm" disabled={busy === "start-bp"}>
                  Start Blind Peer
                </button>
              </div>
            </div>
          </form>

          <hr class="divider" />
          <form class="stack-sm" onSubmit={handleRequestBlindPeer}>
            <div class="field-label">Request Remote Blind Peer Mirror</div>
            <div class="grid-2">
              <input
                class="input input-mono"
                required
                placeholder="Drive pear:// link or key"
                value={bpRequestForm.key}
                onInput={(e) => setBpRequestForm({ ...bpRequestForm, key: e.currentTarget.value })}
              />
              <input
                class="input input-mono"
                placeholder="Remote --peer key (optional)"
                value={bpRequestForm.peer}
                onInput={(e) => setBpRequestForm({ ...bpRequestForm, peer: e.currentTarget.value })}
              />
            </div>
            <div class="row-between">
              <label class="checkbox-row">
                <input
                  type="checkbox"
                  checked={bpRequestForm.coreOnly}
                  onChange={(e) => setBpRequestForm({ ...bpRequestForm, coreOnly: e.currentTarget.checked })}
                />
                --core-only (skip blobs core)
              </label>
              <button type="submit" class="btn btn-sm" disabled={busy === "req-bp"}>
                Send Request
              </button>
            </div>
          </form>

          <hr class="divider" />
          <div class="row-between">
            <div>
              <strong>Local Blind Relay</strong>
              <div class="field-hint">Help peers behind strict NATs connect over Hyperswarm.</div>
            </div>
            <button type="button" class="btn btn-sm" onClick={handleStartBlindRelay} disabled={busy === "start-relay"}>
              Start Blind Relay
            </button>
          </div>
        </div>
      </div>

      {/* Managed Seeds List */}
      <div class="card stack-sm">
        <div class="row-between">
          <h3 class="card-title">Managed Seeds ({seeds.length})</h3>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onReloadNetwork}>
            Refresh
          </button>
        </div>

        {seeds.length === 0 ? (
          <EmptyState title="No seeds configured" description="Start seeding a release link above to keep blocks available on the DHT." />
        ) : (
          <div class="stack-sm">
            {seeds.map((seed) => (
              <div key={seed.id} class="card-muted stack-sm">
                <div class="row-between">
                  <div class="row">
                    <span class={`status-dot ${seed.state === "running" ? "ok" : seed.state === "failed" ? "err" : "warn"}`} />
                    <strong>{seed.label || seed.name}</strong>
                    <Badge tone={seed.state === "running" ? "ok" : seed.state === "failed" ? "danger" : "neutral"}>
                      {seed.state}
                    </Badge>
                    {seed.semver ? <Badge>v{seed.semver}</Badge> : null}
                    {seed.nat ? <Badge tone="info">NAT: {seed.nat}</Badge> : null}
                  </div>
                  <div class="row">
                    {seed.state === "running" ? (
                      <button
                        type="button"
                        class="btn btn-danger btn-sm"
                        disabled={busy === `stop-seed-${seed.id}`}
                        onClick={() => handleStopSeed(seed.id)}
                      >
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        class="btn btn-primary btn-sm"
                        disabled={busy === `restore-seed-${seed.id}`}
                        onClick={() => handleRestoreSeed(seed.id)}
                      >
                        Restart
                      </button>
                    )}
                  </div>
                </div>

                <div class="row-between">
                  <LinkChip link={seed.link} onInspect={onInspectLink} notify={notify} />
                  <div class="row text-secondary" style={{ fontSize: "12px" }}>
                    <span>Peers: <strong>{seed.peerCount || 0}</strong></span>
                    <span>↑ {formatSpeed(seed.uploadSpeed)} ({formatBytes(seed.uploadedBytes)})</span>
                    <span>↓ {formatSpeed(seed.downloadSpeed)}</span>
                    {seed.driveLength != null ? <span>Len: {seed.driveLength}</span> : null}
                  </div>
                </div>

                {seed.state === "running" && (seed.firewalled === true || seed.symmetricNat) ? (
                  <div class="alert alert-warn row-between">
                    <div>
                      <strong>NAT Reachability Warning:</strong>{" "}
                      {seed.symmetricNat
                        ? `Symmetric NAT (${seed.nat}) blocks peer holepunching — remote installs/updates may stall at 0 B uploaded.`
                        : "This host appears firewalled — remote peers may not be able to pull blocks directly."}
                    </div>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => setBpRequestForm((prev) => ({ ...prev, key: seed.link }))}
                    >
                      Mirror via Blind Peer ↑
                    </button>
                  </div>
                ) : null}

                {seed.activity && seed.activity.length > 0 ? (
                  <details>
                    <summary class="field-hint" style={{ cursor: "pointer" }}>
                      Recent Activity ({seed.activity.length} events · updated {formatRelativeTime(seed.updatedAt)})
                    </summary>
                    <div class="terminal-output" style={{ marginTop: "8px", maxHeight: "140px" }}>
                      {seed.activity.slice(-12).map((item, idx) => (
                        <div key={idx}>
                          [{formatRelativeTime(item.at)}] ({item.tag}) {item.summary}
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Running Infra Services */}
      {infraServices.length > 0 ? (
        <div class="card stack-sm">
          <h3 class="card-title">Running Infrastructure Services ({infraServices.length})</h3>
          {infraServices.map((svc) => (
            <div key={svc.id} class="card-muted row-between">
              <div class="stack-sm" style={{ gap: "4px" }}>
                <div class="row">
                  <span class={`status-dot ${svc.state === "running" ? "ok" : "warn"}`} />
                  <strong>{svc.label}</strong>
                  <Badge tone="info">{svc.kind}</Badge>
                  <span class="field-hint">{svc.connections || 0} connection(s) · {formatBytes(svc.bytes)}</span>
                </div>
                {svc.publicKey ? (
                  <div class="row">
                    <span class="mono text-secondary">{shortKey(svc.publicKey, 16, 8)}</span>
                    <CopyButton text={svc.publicKey} label="Copy Key" notify={notify} />
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                onClick={() => handleStopInfra(svc.id)}
                disabled={busy === `stop-infra-${svc.id}`}
              >
                Stop
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
