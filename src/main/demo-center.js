"use strict";

const { randomUUID } = require("node:crypto");
const { CAPABILITIES } = require("../shared/runtime-contracts");
const { ECOSYSTEM_TOOLS, buildToolArgv, isCommandInteractive } = require("../shared/tool-manifests");
const { computePortableFingerprint, formatSignCommand } = require("./services/multisig-service");
const { formatHintCommand } = require("./services/tool-runner-service");

const DEMO_KEYS = Object.freeze({
  prodDrive: "smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy",
  stageDrive: "dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy",
  devDrive: "bttb1sp9h7ebie7mrmar7igt11mpptusr5i1fgihtk4tydtr11io",
  blobsProd: "nhg9esbaxdfrwxuqqxc1dckqfwkrwi59sat4kh8pu1c6eirwk96y",
  blobsStage: "4yjgc44sx5sm6dt6k1wxtcfrjhfoz9cjr4iyye7gu1795ga4o9bo",
  seedIdentity: "rxfe1pqkgnj8613cypudot5gpo7zdrkjpdhju6p75uwmppzboj6y",
  blindRelayId: "s97e33bcigowhhkp5skss496ajsdn9pj74ku55nwmsgywiaiojuy",
  blindPeerId: "p7yfw4em48mj9s3wew8o1ymf79zqdnkxtgstht7sikb5msezo6wy",
  blindClientId: "6z3yh7ae5874yk79c5xdx6ghfbpruo5h4tpa65aqapf8ruijizto",
});

function createDemoOperationsCenter({
  platform = process.platform,
  clipboard = null,
  emitDomainEvent = () => {},
} = {}) {
  const now = Date.now();
  const demoBasePath = platform === "win32" ? "C:\\Eopyrus Demo" : "/Eopyrus Demo";

  let projects = [
    {
      id: "demo-nebula-notes",
      canonicalPath: `${demoBasePath}/nebula-notes`,
      name: "nebula-notes",
      productName: "Nebula Notes",
      packageVersion: "2.4.0",
      description: "Peer-to-peer local-first engineering notebook built on Pear Electron and Hyperdrive.",
      upgradeLink: `pear://${DEMO_KEYS.prodDrive}`,
      upgradeChannels: {
        production: `pear://${DEMO_KEYS.prodDrive}`,
        stage: `pear://${DEMO_KEYS.stageDrive}`,
        dev: `pear://${DEMO_KEYS.devDrive}`,
      },
      stageFilters: { ignore: [".env", "coverage", "*.log"], only: [], purge: [] },
      architectureTargets: ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"],
      multisig: {
        quorum: 2,
        namespace: "axeleron/nebula-notes",
        publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
      },
      changelogStatus: {
        path: "CHANGELOG.md",
        hasCurrentVersion: true,
        valid: true,
        versions: ["2.4.0", "2.3.1", "2.3.0"],
        inStageProposal: true,
        publishedRange: { from: "2.3.0", to: "2.4.0" },
      },
      buildArtifacts: [
        { name: "darwin-arm64", path: "deployment/by-arch/darwin-arm64", platform: "darwin", architecture: "arm64", bytes: 98_420_112, status: "detected" },
        { name: "linux-x64", path: "deployment/by-arch/linux-x64", platform: "linux", architecture: "x64", bytes: 104_812_544, status: "detected" },
        { name: "win32-x64", path: "deployment/by-arch/win32-x64", platform: "win32", architecture: "x64", bytes: 112_640_000, status: "detected" },
      ],
      deploymentDirectory: `${demoBasePath}/nebula-notes/deployment`,
      deploymentBuiltAt: now - 14 * 60 * 1000,
      sourceFingerprint: "demo-fp-nebula-240",
      detected: {
        packageJson: true,
        pearJson: true,
        changelog: true,
        buildScripts: ["build", "build:mac", "build:linux", "package"],
        deploymentOutputs: ["deployment", "deployment/by-arch"],
        templateShape: "pear-electron",
        ecosystemPackages: ["pear-electron", "pear-build", "hyperdrive", "corestore", "hyperswarm"],
        localTools: ["pear-build", "bare-pack"],
        scanTruncated: false,
        ciManaged: true,
        ciWorkflows: [".github/workflows/pear-ci.yml"],
        ciSnapshot: { version: "2.4.0", link: `pear://0.184.${DEMO_KEYS.stageDrive}` },
      },
    },
    {
      id: "demo-relay-cli",
      canonicalPath: `${demoBasePath}/swarm-probe`,
      name: "swarm-probe",
      productName: "Swarm Probe CLI",
      packageVersion: "0.9.2",
      description: "Bare CLI diagnostic tool packaged with pear make.",
      upgradeLink: `pear://${DEMO_KEYS.devDrive}`,
      upgradeChannels: null,
      stageFilters: { ignore: [], only: [], purge: [] },
      architectureTargets: ["darwin-arm64", "linux-arm64", "linux-x64"],
      multisig: null,
      changelogStatus: {
        path: "CHANGELOG.md",
        hasCurrentVersion: false,
        valid: true,
        versions: ["0.9.1", "0.9.0"],
        inStageProposal: false,
        publishedRange: null,
      },
      buildArtifacts: [],
      sourceFingerprint: "demo-fp-probe-092",
      detected: {
        packageJson: true,
        pearJson: false,
        changelog: true,
        buildScripts: ["make"],
        deploymentOutputs: [],
        templateShape: "pear-bare",
        ecosystemPackages: ["pear-bare", "pear-make", "hyperswarm", "blind-peering"],
        localTools: ["pear-make", "bare-build"],
        scanTruncated: false,
        ciManaged: false,
        ciWorkflows: [],
        ciSnapshot: null,
      },
    },
  ];

  let releaseLines = [
    {
      id: "line-nebula-dev",
      projectId: "demo-nebula-notes",
      label: "dev",
      kind: "development",
      trustMode: "writable",
      stableLink: `pear://${DEMO_KEYS.devDrive}`,
      latestVersionedLink: `pear://0.42.${DEMO_KEYS.devDrive}`,
      upgradeTarget: `pear://${DEMO_KEYS.devDrive}`,
      availability: { state: "succeeded", observedAt: now - 10 * 60 * 1000, operationId: null, evidence: null },
      lastStage: { state: "succeeded", observedAt: now - 12 * 60 * 1000, operationId: null, evidence: null },
      lastProvision: { state: "unknown", observedAt: null, operationId: null, evidence: null },
      lastCommit: { state: "unknown", observedAt: null, operationId: null, evidence: null },
      createdAt: now - 10 * 24 * 3600 * 1000,
      updatedAt: now - 12 * 60 * 1000,
    },
    {
      id: "line-nebula-rc",
      projectId: "demo-nebula-notes",
      label: "stage-rc",
      kind: "rc",
      trustMode: "provisioned",
      stableLink: `pear://${DEMO_KEYS.stageDrive}`,
      latestVersionedLink: `pear://0.184.${DEMO_KEYS.stageDrive}`,
      upgradeTarget: `pear://${DEMO_KEYS.stageDrive}`,
      availability: { state: "succeeded", observedAt: now - 5 * 60 * 1000, operationId: null, evidence: null },
      lastStage: { state: "succeeded", observedAt: now - 20 * 60 * 1000, operationId: null, evidence: null },
      lastProvision: { state: "succeeded", observedAt: now - 18 * 60 * 1000, operationId: null, evidence: null },
      lastCommit: { state: "unknown", observedAt: null, operationId: null, evidence: null },
      createdAt: now - 10 * 24 * 3600 * 1000,
      updatedAt: now - 18 * 60 * 1000,
    },
    {
      id: "line-nebula-prod",
      projectId: "demo-nebula-notes",
      label: "production",
      kind: "production",
      trustMode: "multisig",
      stableLink: `pear://${DEMO_KEYS.prodDrive}`,
      latestVersionedLink: `pear://0.100.${DEMO_KEYS.prodDrive}`,
      upgradeTarget: `pear://${DEMO_KEYS.prodDrive}`,
      availability: { state: "succeeded", observedAt: now - 2 * 60 * 1000, operationId: null, evidence: null },
      lastStage: { state: "unknown", observedAt: null, operationId: null, evidence: null },
      lastProvision: { state: "unknown", observedAt: null, operationId: null, evidence: null },
      lastCommit: { state: "succeeded", observedAt: now - 3 * 24 * 3600 * 1000, operationId: null, evidence: null },
      createdAt: now - 30 * 24 * 3600 * 1000,
      updatedAt: now - 3 * 24 * 3600 * 1000,
    },
  ];

  let seeds = [
    {
      id: "seed-demo-prod",
      link: `pear://${DEMO_KEYS.prodDrive}`,
      label: "Nebula Notes · Production",
      name: "nebula-notes",
      untilSync: [],
      blindPeer: DEMO_KEYS.blindPeerId,
      state: "running",
      announced: true,
      peerCount: 14,
      peers: [DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
      syncedPeers: [DEMO_KEYS.blindPeerId],
      uploadSpeed: 2_480_000,
      downloadSpeed: 12_400,
      uploadedBytes: 842_190_336,
      downloadedBytes: 4_120_000,
      firewalled: false,
      nat: "port-consistent",
      semver: "2.4.0",
      driveLength: 100,
      lastError: null,
      activity: [
        { at: now - 35_000, tag: "announced", summary: "Announced on Hyperswarm DHT" },
        { at: now - 18_000, tag: "peer-join", summary: `Peer connected (${DEMO_KEYS.blindPeerId.slice(0, 12)}…)` },
        { at: now - 6_000, tag: "peer-sync", summary: `Blind peer synced length 100` },
      ],
      startedAt: now - 42 * 60 * 1000,
      updatedAt: now - 6_000,
    },
    {
      id: "seed-demo-rc",
      link: `pear://${DEMO_KEYS.stageDrive}`,
      label: "Nebula Notes · Stage RC",
      name: "nebula-notes",
      untilSync: [],
      blindPeer: null,
      state: "stopped",
      announced: false,
      peerCount: 0,
      peers: [],
      syncedPeers: [],
      uploadSpeed: 0,
      downloadSpeed: 0,
      uploadedBytes: 120_400_000,
      downloadedBytes: 0,
      firewalled: false,
      nat: "port-consistent",
      semver: "2.4.0-rc.2",
      driveLength: 184,
      lastError: null,
      activity: [{ at: now - 90 * 60 * 1000, tag: "stopped", summary: "Stopped after RC verification" }],
      startedAt: now - 120 * 60 * 1000,
      updatedAt: now - 90 * 60 * 1000,
    },
  ];

  let infraServices = [
    {
      id: "infra-demo-bp",
      kind: "blind-peer",
      label: "Local Blind Peer",
      trustedPeer: DEMO_KEYS.seedIdentity,
      state: "running",
      publicKey: DEMO_KEYS.blindPeerId,
      connections: 3,
      bytes: 420_035_017,
      lastError: null,
      activity: [
        { at: now - 25 * 60 * 1000, tag: "started", summary: "Blind peer listening for mirror requests" },
        { at: now - 4 * 60 * 1000, tag: "sync", summary: "Mirrored nebula-notes db + blobs cores" },
      ],
      startedAt: now - 25 * 60 * 1000,
      updatedAt: now - 4 * 60 * 1000,
    },
  ];

  const demoPayload = "pyrusDemoRequestPayload9x7k2m4p8q1w5r6t0y3u2v8z4a6c9e1f3h5j7n";
  let multisigRequests = [
    {
      id: "msig-demo-240",
      projectId: "demo-nebula-notes",
      projectName: "nebula-notes",
      releaseLineId: "line-nebula-prod",
      sourceVerlink: `pear://0.184.${DEMO_KEYS.stageDrive}`,
      targetLink: `pear://${DEMO_KEYS.prodDrive}`,
      requestPayload: demoPayload,
      signCommand: formatSignCommand(demoPayload),
      quorum: 2,
      publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
      namespace: "axeleron/nebula-notes",
      localConfigPath: null,
      fingerprint: computePortableFingerprint({
        sourceVerlink: `pear://0.184.${DEMO_KEYS.stageDrive}`,
        targetLink: `pear://${DEMO_KEYS.prodDrive}`,
        requestPayload: demoPayload,
        publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
        quorum: 2,
        namespace: "axeleron/nebula-notes",
      }),
      responses: ["demoSigResponseAlpha11111111111111111111"],
      verified: false,
      verifiedSigners: [DEMO_KEYS.seedIdentity],
      committed: false,
      committedAt: null,
      createdAt: now - 15 * 60 * 1000,
      updatedAt: now - 8 * 60 * 1000,
    },
  ];

  let applications = [
    {
      id: "app-demo-nebula",
      name: "Nebula Notes",
      version: "2.4.0",
      channel: "production",
      runtimeKind: "electron",
      bundleId: "dev.axeleron.nebula-notes",
      link: `pear://${DEMO_KEYS.prodDrive}`,
      installPath: platform === "darwin" ? "/Applications/Nebula Notes.app" : `${demoBasePath}/Apps/Nebula Notes`,
      platform,
      architecture: process.arch,
      source: "installed",
      coreBytes: 315_891_598,
      coreLength: 100,
      writable: false,
      installedAt: now - 5 * 24 * 3600 * 1000,
      exists: true,
    },
    {
      id: "app-demo-bmus",
      name: "bmus",
      version: "1.5.1",
      channel: null,
      runtimeKind: "terminal",
      bundleId: null,
      link: `pear://${DEMO_KEYS.stageDrive}`,
      installPath: null,
      platform,
      architecture: process.arch,
      source: "corestore",
      coreBytes: 420_036_337,
      coreLength: 8,
      writable: false,
      installedAt: null,
      exists: false,
    },
  ];

  let operations = [
    {
      id: "op-demo-1",
      kind: "releases:stage:live",
      label: "Publish stage to stage-rc",
      operationClass: "mutation",
      target: `pear://${DEMO_KEYS.stageDrive}`,
      state: "succeeded",
      startedAt: now - 20 * 60 * 1000,
      endedAt: now - 19 * 60 * 1000,
      error: null,
      summary: "3 additions, 2 changes",
    },
    {
      id: "op-demo-2",
      kind: "links:inspect",
      label: "Inspect Nebula Notes production link",
      operationClass: "query",
      target: `pear://${DEMO_KEYS.prodDrive}`,
      state: "succeeded",
      startedAt: now - 5 * 60 * 1000,
      endedAt: now - 5 * 60 * 1000 + 820,
      error: null,
      summary: "v2.4.0",
    },
  ];

  const proposals = new Map();

  function runtimeSnapshot() {
    return {
      platform,
      arch: process.arch,
      demo: true,
      pearAvailable: true,
      pearPath: "/demo/bin/pear (Simulated)",
      pearVersion: "3.8.0",
      pearSource: "demo",
      capabilities: [...CAPABILITIES],
      capabilityState: "supported",
      capabilityReason: null,
      unknownSubcommands: [],
      barePath: "/demo/bin/bare (Simulated)",
      bareVersion: "1.37.1",
      companionTools: ECOSYSTEM_TOOLS.map((tool) => ({
        id: tool.id,
        name: tool.name,
        binary: tool.binary,
        category: tool.category,
        available: true,
        path: `/demo/bin/${tool.binary}`,
        version: tool.id === "pear" ? "3.8.0" : tool.id === "bare" ? "1.37.1" : "1.0.0",
        source: "demo",
      })),
      profile: { id: "default", label: "Demo Profile", pearPathOverride: null, storageDir: null, envOverrides: {} },
      busy: false,
    };
  }

  return {
    GET_RUNTIME: async () => runtimeSnapshot(),
    REFRESH_TOOLCHAIN: async () => runtimeSnapshot(),
    SELECT_PEAR_EXECUTABLE: async () => ({ canceled: true, runtime: runtimeSnapshot() }),
    RESET_PEAR_EXECUTABLE: async () => ({ reset: true, runtime: runtimeSnapshot() }),
    GET_UPDATER_STATE: async () => ({
      supported: true,
      enabled: false,
      status: "disabled",
      reason: "Simulated demo runtime — OTA self-updates are inactive in demo mode.",
      currentVersion: "0.1.0",
      upgradeLink: `pear://${DEMO_KEYS.prodDrive}`,
      scheduledDelayMs: null,
      progress: null,
      error: null,
    }),
    APPLY_UPDATE: async () => ({ applied: false, simulated: true }),
    RELAUNCH_AFTER_UPDATE: async () => ({ relaunching: false, simulated: true }),
    OPEN_TERMINAL: async (req = {}) => ({
      opened: true,
      kind: "demo-terminal",
      cwd: `${demoBasePath}/nebula-notes`,
      hintCommand: req.hintCommand || "pear -v",
      demoMessage: "Demo mode simulated terminal handoff (no real terminal spawned).",
    }),
    CLIPBOARD_WRITE: async ({ text }) => {
      if (clipboard && typeof clipboard.writeText === "function") clipboard.writeText(String(text || ""));
      return { copied: true };
    },

    LIST_PROJECTS: async () => projects,
    ADD_PROJECT: async () => ({ canceled: true, project: null, demoNotice: "Demo mode uses sample projects." }),
    REMOVE_PROJECT: async ({ projectId }) => {
      projects = projects.filter((p) => p.id !== projectId);
      emitDomainEvent({ type: "projects-changed", projectId });
      return { removed: true, projectId };
    },
    REFRESH_PROJECT: async ({ projectId }) => projects.find((p) => p.id === projectId) || projects[0],
    PREPARE_PROJECT_EDIT: async ({ projectId, kind, input = {} }) => {
      const token = `demo-edit-${randomUUID()}`;
      const before = JSON.stringify({ name: "nebula-notes", version: "2.4.0", pear: { upgrade: `pear://${DEMO_KEYS.prodDrive}` } }, null, 2);
      const after = JSON.stringify({ name: "nebula-notes", version: input.version || "2.4.1", pear: { upgrade: input.upgradeLink || `pear://${DEMO_KEYS.prodDrive}` } }, null, 2);
      proposals.set(token, { type: "project-edit", projectId, kind, input });
      return {
        token,
        kind,
        path: kind === "ci-workflow" ? ".github/workflows/pear-ci.yml" : kind === "pear-public-release" ? "pear.json" : "package.json",
        diff: {
          filename: "package.json",
          before,
          after,
          unified: `--- a/package.json\n+++ b/package.json\n-   "version": "2.4.0",\n+   "version": "${input.version || "2.4.1"}",`,
        },
        semantic: { kind, simulated: true },
        expiresAt: Date.now() + 600_000,
      };
    },
    BUILD_PROJECT: async ({ projectId }) => {
      const project = projects.find((p) => p.id === projectId) || projects[0];
      return { project, deploymentDirectory: project.deploymentDirectory, artifacts: project.buildArtifacts, events: [] };
    },
    MAKE_PROJECT: async ({ projectId }) => {
      const project = projects.find((p) => p.id === projectId) || projects[0];
      return { project, events: [], stdout: "Demo: compiled standalone Bare CLI executable." };
    },

    LIST_RELEASE_LINES: async ({ projectId } = {}) => ({
      lines: releaseLines.filter((l) => !projectId || l.projectId === projectId),
      releases: [],
      warnings: projectId === "demo-relay-cli"
        ? [{ code: "changelog-missing-version", message: "CHANGELOG.md has no entry for 0.9.2." }]
        : [],
    }),
    CREATE_RELEASE_LINE: async ({ projectId, label, kind = "development", trustMode = "writable", stableLink }) => {
      const line = {
        id: `line-${randomUUID().slice(0, 8)}`,
        projectId,
        label,
        kind,
        trustMode,
        stableLink: stableLink || `pear://${DEMO_KEYS.devDrive}`,
        latestVersionedLink: null,
        upgradeTarget: null,
        availability: { state: "unknown", observedAt: null, operationId: null, evidence: null },
        lastStage: { state: "unknown", observedAt: null, operationId: null, evidence: null },
        lastProvision: { state: "unknown", observedAt: null, operationId: null, evidence: null },
        lastCommit: { state: "unknown", observedAt: null, operationId: null, evidence: null },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      releaseLines = [...releaseLines, line];
      emitDomainEvent({ type: "releases-changed", projectId });
      return line;
    },
    UPDATE_RELEASE_LINE: async ({ id, patch }) => {
      releaseLines = releaseLines.map((l) => (l.id === id ? { ...l, ...patch, updatedAt: Date.now() } : l));
      return releaseLines.find((l) => l.id === id);
    },
    REMOVE_RELEASE_LINE: async ({ id }) => {
      releaseLines = releaseLines.filter((l) => l.id !== id);
      return { removed: true, id };
    },
    PREPARE_STAGE: async ({ projectId, releaseLineId, targetLink }) => {
      const line = releaseLines.find((l) => l.id === releaseLineId);
      const token = `demo-stage-${randomUUID()}`;
      proposals.set(token, { type: "stage", projectId, releaseLineId, link: targetLink || (line && line.stableLink) });
      return {
        token,
        kind: "stage",
        projectId,
        releaseLineId,
        releaseLineLabel: line ? line.label : "custom",
        link: targetLink || (line && line.stableLink) || `pear://${DEMO_KEYS.devDrive}`,
        stageDir: `${demoBasePath}/nebula-notes/deployment`,
        diff: [
          { path: "package.json", action: "change", bytes: 1480 },
          { path: "CHANGELOG.md", action: "change", bytes: 4210 },
          { path: "by-arch/darwin-arm64/Nebula Notes.app/Contents/MacOS/Nebula Notes", action: "change", bytes: 28_400_000 },
        ],
        summary: { additions: 0, changes: 3, deletions: 0, total: 3 },
        findings: [],
        changelog: { exists: true, valid: true, currentVersionPresent: true, includedInProposal: true },
        diagnostics: [],
      };
    },
    PREPARE_PROVISION: async ({ projectId, releaseLineId, sourceVerlink, targetLink, productionVerlink }) => {
      const token = `demo-prov-${randomUUID()}`;
      proposals.set(token, { type: "provision", projectId, releaseLineId, sourceVerlink, targetLink, productionVerlink });
      return {
        token,
        kind: "provision",
        projectId,
        releaseLineId,
        sourceVerlink,
        targetLink,
        productionVerlink,
        diff: [{ path: "by-arch/darwin-arm64/app.bundle", action: "change", bytes: 18_420_000 }],
        summary: { additions: 0, changes: 1, deletions: 0, total: 1 },
        findings: [],
        diagnostics: [],
      };
    },

    CONFIRM_PROPOSAL: async ({ token }) => {
      const item = proposals.get(token);
      if (!item) throw new Error("Demo proposal expired or already used");
      proposals.delete(token);
      if (item.type === "stage") {
        const verlink = `pear://0.185.${DEMO_KEYS.stageDrive}`;
        releaseLines = releaseLines.map((l) =>
          l.id === item.releaseLineId
            ? { ...l, latestVersionedLink: verlink, lastStage: { state: "succeeded", observedAt: Date.now(), operationId: null, evidence: null } }
            : l,
        );
        emitDomainEvent({ type: "releases-changed", projectId: item.projectId });
        return { kind: "stage", link: item.link, verlink, diffMatchedDryRun: true, summary: { additions: 0, changes: 3, deletions: 0, total: 3 } };
      }
      if (item.type === "multisig-commit") {
        multisigRequests = multisigRequests.map((r) => (r.id === item.requestId ? { ...r, committed: true, committedAt: Date.now() } : r));
        emitDomainEvent({ type: "multisig-changed", requestId: item.requestId });
        return { kind: "multisig-commit", request: multisigRequests.find((r) => r.id === item.requestId) };
      }
      return { kind: item.type, confirmed: true, simulated: true };
    },
    REJECT_PROPOSAL: async ({ token }) => ({ rejected: proposals.delete(token) }),
    LIST_OPERATIONS: async () => operations,
    CANCEL_OPERATION: async ({ id }) => ({ cancelled: false, id }),

    LIST_SEEDS: async () => seeds,
    START_SEED: async ({ link, label, untilSync = [], blindPeer = null }) => {
      const created = {
        id: `seed-${randomUUID().slice(0, 8)}`,
        link,
        label: label || link.slice(0, 24),
        name: label || "seeded-drive",
        untilSync,
        blindPeer,
        state: "running",
        announced: true,
        peerCount: 2,
        peers: [DEMO_KEYS.blindPeerId],
        syncedPeers: [],
        uploadSpeed: 540_000,
        downloadSpeed: 0,
        uploadedBytes: 12_500_000,
        downloadedBytes: 0,
        firewalled: false,
        nat: "port-consistent",
        semver: "1.0.0",
        driveLength: 24,
        lastError: null,
        activity: [{ at: Date.now(), tag: "announced", summary: `Demo seed active for ${link}` }],
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      seeds = [created, ...seeds];
      emitDomainEvent({ type: "seed-update", seed: created });
      return created;
    },
    STOP_SEED: async ({ id }) => {
      seeds = seeds.map((s) => (s.id === id ? { ...s, state: "stopped", uploadSpeed: 0, peerCount: 0, updatedAt: Date.now() } : s));
      const updated = seeds.find((s) => s.id === id);
      if (updated) emitDomainEvent({ type: "seed-update", seed: updated });
      return { stopped: true, id };
    },
    RESTORE_SEED: async ({ id }) => {
      seeds = seeds.map((s) => (s.id === id ? { ...s, state: "running", announced: true, peerCount: 4, uploadSpeed: 840_000, updatedAt: Date.now() } : s));
      const updated = seeds.find((s) => s.id === id);
      if (updated) emitDomainEvent({ type: "seed-update", seed: updated });
      return updated;
    },
    LIST_INFRA_SERVICES: async () => infraServices,
    START_BLIND_PEER: async ({ trustedPeer = null, label = "Local Blind Peer" } = {}) => {
      const svc = {
        id: `infra-${randomUUID().slice(0, 8)}`,
        kind: "blind-peer",
        label,
        trustedPeer,
        state: "running",
        publicKey: DEMO_KEYS.blindPeerId,
        connections: 1,
        bytes: 0,
        lastError: null,
        activity: [{ at: Date.now(), tag: "started", summary: "Demo blind peer started" }],
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      infraServices = [svc, ...infraServices];
      emitDomainEvent({ type: "infra-update", service: svc });
      return svc;
    },
    REQUEST_BLIND_PEER: async ({ key, peer = null }) => ({ requested: true, key, peer, events: [] }),
    START_BLIND_RELAY: async ({ label = "Local Blind Relay" } = {}) => {
      const svc = {
        id: `infra-${randomUUID().slice(0, 8)}`,
        kind: "blind-relay",
        label,
        state: "running",
        publicKey: DEMO_KEYS.blindRelayId,
        connections: 4,
        bytes: 18_432_000,
        lastError: null,
        activity: [{ at: Date.now(), tag: "started", summary: "Demo blind relay active" }],
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      infraServices = [svc, ...infraServices];
      emitDomainEvent({ type: "infra-update", service: svc });
      return svc;
    },
    STOP_INFRA_SERVICE: async ({ id }) => {
      infraServices = infraServices.filter((s) => s.id !== id);
      return { stopped: true, id };
    },
    GET_IDENTITIES: async () => ({
      seed: DEMO_KEYS.seedIdentity,
      blindRelay: DEMO_KEYS.blindRelayId,
      blindPeer: DEMO_KEYS.blindPeerId,
      blindPeerClient: DEMO_KEYS.blindClientId,
      available: true,
      fetchedAt: Date.now(),
    }),

    INSPECT_LINK: async ({ link, onlyManifest = false, onlyChangelog = false }) => {
      const manifest = { name: "nebula-notes", version: "2.4.0", main: "index.js", pear: { type: "desktop" } };
      const changelog = {
        entries: [
          { version: "2.4.0", date: "2026-12-01", notes: "Added blind peer mirroring and Pear 3.8 upgrade channels." },
          { version: "2.3.1", date: "2026-11-12", notes: "Fixed macOS arm64 update extraction." },
        ],
        rawText: "",
        from: "2.3.1",
        to: "2.4.0",
        empty: false,
        diagnostics: [],
      };
      if (onlyManifest) return { link, manifest, appType: "desktop" };
      if (onlyChangelog) return { link, changelog };
      return {
        link,
        parsedLink: { canonical: link, kind: "stable", key: DEMO_KEYS.prodDrive },
        info: {
          link,
          verlink: `pear://0.100.${DEMO_KEYS.prodDrive}`,
          name: "nebula-notes",
          productName: "Nebula Notes",
          version: "2.4.0",
          description: "Peer-to-peer local-first engineering notebook.",
          appType: "desktop",
          upgradeLink: `pear://${DEMO_KEYS.prodDrive}`,
          upgradeChannels: {
            production: `pear://${DEMO_KEYS.prodDrive}`,
            stage: `pear://${DEMO_KEYS.stageDrive}`,
            dev: `pear://${DEMO_KEYS.devDrive}`,
          },
          writable: false,
          length: 100,
          byteLength: 18_942,
          fork: 0,
          keys: { project: link, content: `pear://${DEMO_KEYS.blobsProd}`, discovery: "demo-discovery-key" },
          blobs: { key: DEMO_KEYS.blobsProd, length: 412, fork: 0, byteLength: 315_872_656 },
          targets: [
            { platform: "darwin-arm64", size: 98_420_112 },
            { platform: "darwin-x64", size: 101_120_000 },
            { platform: "linux-x64", size: 104_812_544 },
            { platform: "win32-x64", size: 112_640_000 },
          ],
          multisig: {
            quorum: 2,
            publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
            only: [],
          },
          manifest,
          diagnostics: [],
        },
        changelog,
        hostTarget: `${platform}-${process.arch}`,
        hostSupported: true,
      };
    },
    LIST_CONTENT: async ({ link, search = "", offset = 0, limit = 200 }) => {
      const all = [
        { path: "package.json", bytes: 1480, type: "file" },
        { path: "pear.json", bytes: 642, type: "file" },
        { path: "CHANGELOG.md", bytes: 4210, type: "file" },
        { path: "by-arch/darwin-arm64/Nebula Notes.app/Contents/Info.plist", bytes: 2048, type: "file" },
        { path: "by-arch/linux-x64/nebula-notes.AppImage", bytes: 104_812_544, type: "file" },
      ];
      const q = String(search || "").toLowerCase();
      const filtered = q ? all.filter((e) => e.path.toLowerCase().includes(q)) : all;
      return { link, entries: filtered.slice(offset, offset + limit), totalEntries: filtered.length, unfilteredTotal: all.length, truncated: false, offset, limit };
    },
    EXPORT_CONTENT: async ({ link }) => ({ canceled: true, link, demoNotice: "Export disabled in demo mode." }),
    PREPARE_INSTALL: async ({ link }) => {
      const token = `demo-install-${randomUUID()}`;
      proposals.set(token, { type: "install", link });
      return {
        token,
        kind: "install",
        link,
        info: { productName: "Nebula Notes", name: "nebula-notes", version: "2.4.0", targets: [{ platform: `${platform}-${process.arch}`, size: 98_420_112 }] },
        hostTarget: `${platform}-${process.arch}`,
        matchedTarget: { platform: `${platform}-${process.arch}`, size: 98_420_112 },
        warnings: [{ severity: "high", code: "native-code-execution", message: "Installing a Pear application registers native code on this device." }],
      };
    },
    PREPARE_APPLICATION_RESET: async ({ link, name }) => {
      const token = `demo-reset-${randomUUID()}`;
      proposals.set(token, { type: "application-reset", target: link || name });
      return {
        token,
        kind: "application-reset",
        target: link || name || `pear://${DEMO_KEYS.prodDrive}`,
        appLabel: name || "Nebula Notes",
        hasWritable: false,
        force: false,
        matchedCores: [
          { link: `pear://${DEMO_KEYS.prodDrive}`, drive: `pear://${DEMO_KEYS.prodDrive}`, blobs: false, writable: false, length: 100, byteLength: 18_942, name: "nebula-notes" },
          { link: `pear://${DEMO_KEYS.blobsProd}`, drive: `pear://${DEMO_KEYS.prodDrive}`, blobs: true, writable: false, length: 412, byteLength: 315_872_656, name: "nebula-notes" },
        ],
        totalBytes: 315_891_598,
      };
    },
    CONFIRM_APPLICATION_RESET: async ({ token }) => {
      proposals.delete(token);
      return { reset: true, cancelled: false, simulated: true };
    },
    LIST_APPLICATIONS: async () => applications,
    REVEAL_APPLICATION: async ({ id }) => ({ revealed: true, id, simulated: true }),
    OPEN_APPLICATION: async ({ id }) => ({ opened: true, id, simulated: true }),

    LIST_MULTISIG_REQUESTS: async ({ projectId = null } = {}) =>
      multisigRequests.filter((r) => !projectId || r.projectId === projectId),
    IMPORT_MULTISIG_REQUEST: async ({ document }) => {
      const parsed = typeof document === "string" ? JSON.parse(document) : document;
      const created = {
        id: `msig-${randomUUID().slice(0, 8)}`,
        projectId: "demo-nebula-notes",
        projectName: "nebula-notes",
        releaseLineId: "line-nebula-prod",
        sourceVerlink: parsed.sourceVerlink,
        targetLink: parsed.targetLink || `pear://${DEMO_KEYS.prodDrive}`,
        requestPayload: parsed.requestPayload,
        signCommand: formatSignCommand(parsed.requestPayload),
        quorum: parsed.quorum || 2,
        publicKeys: parsed.publicKeys || [],
        namespace: parsed.namespace || null,
        fingerprint: parsed.fingerprint || "demo-imported",
        responses: parsed.responses || [],
        verified: false,
        verifiedSigners: [],
        committed: false,
        committedAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      multisigRequests = [created, ...multisigRequests];
      return created;
    },
    DELETE_MULTISIG_REQUEST: async ({ id }) => {
      multisigRequests = multisigRequests.filter((r) => r.id !== id);
      return { deleted: true, id };
    },
    DERIVE_MULTISIG_LINK: async ({ projectId }) => ({
      projectId,
      link: `pear://${DEMO_KEYS.prodDrive}`,
      key: DEMO_KEYS.prodDrive,
      quorum: 2,
      namespace: "axeleron/nebula-notes",
    }),
    CREATE_MULTISIG_REQUEST: async ({ projectId, sourceVerlink, releaseLineId = null }) => {
      const payload = `demoReq${randomUUID().replaceAll("-", "")}`;
      const created = {
        id: `msig-${randomUUID().slice(0, 8)}`,
        projectId,
        projectName: "nebula-notes",
        releaseLineId,
        sourceVerlink,
        targetLink: `pear://${DEMO_KEYS.prodDrive}`,
        requestPayload: payload,
        signCommand: formatSignCommand(payload),
        quorum: 2,
        publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
        namespace: "axeleron/nebula-notes",
        fingerprint: computePortableFingerprint({
          sourceVerlink,
          targetLink: `pear://${DEMO_KEYS.prodDrive}`,
          requestPayload: payload,
          publicKeys: [DEMO_KEYS.seedIdentity, DEMO_KEYS.blindPeerId, DEMO_KEYS.blindRelayId],
          quorum: 2,
          namespace: "axeleron/nebula-notes",
        }),
        responses: [],
        verified: false,
        verifiedSigners: [],
        committed: false,
        committedAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      multisigRequests = [created, ...multisigRequests];
      return created;
    },
    COPY_MULTISIG_REQUEST: async ({ id }) => {
      const req = multisigRequests.find((r) => r.id === id);
      const doc = JSON.stringify(req, null, 2);
      if (clipboard && typeof clipboard.writeText === "function") clipboard.writeText(doc);
      return { copied: true, id, document: doc };
    },
    EXPORT_MULTISIG_REQUEST: async ({ id }) => ({ canceled: true, id }),
    COPY_MULTISIG_SIGN_COMMAND: async ({ id }) => {
      const req = multisigRequests.find((r) => r.id === id);
      const command = req ? req.signCommand : "";
      if (clipboard && typeof clipboard.writeText === "function") clipboard.writeText(command);
      return { copied: true, id, command };
    },
    IMPORT_MULTISIG_RESPONSE: async ({ requestId, response }) => {
      multisigRequests = multisigRequests.map((r) => {
        if (r.id !== requestId) return r;
        const responses = [...r.responses, response.trim()];
        const quorumMet = !r.quorum || responses.length >= r.quorum;
        return { ...r, responses, verified: quorumMet, updatedAt: Date.now() };
      });
      const updated = multisigRequests.find((r) => r.id === requestId);
      return { request: updated, quorumMet: updated.verified, verifyNote: updated.verified ? "Quorum verified (demo)." : null };
    },
    PREPARE_MULTISIG_COMMIT: async ({ requestId }) => {
      const req = multisigRequests.find((r) => r.id === requestId);
      const token = `demo-commit-${randomUUID()}`;
      proposals.set(token, { type: "multisig-commit", requestId });
      return { token, kind: "multisig-commit", request: req, verification: { verified: true, signers: req.verifiedSigners } };
    },

    GET_DIAGNOSTICS: async () => ({
      generatedAt: Date.now(),
      runtime: {
        platform,
        arch: process.arch,
        nodeVersion: process.versions.node,
        electronVersion: process.versions.electron || null,
        pearAvailable: true,
        pearPath: "/demo/bin/pear (Simulated)",
        pearVersion: "3.8.0",
        capabilityState: "supported",
        capabilityReason: null,
        unknownSubcommands: [],
      },
      versions: {
        platform: { version: "3.8.0", key: `pear://${DEMO_KEYS.prodDrive}`, fork: 0, length: 100 },
        runtimes: { pear: "3.8.0", bare: "1.37.1" },
        libraries: { uv: "1.53.0", v8: "15.7.112.12" },
        modules: {
          "blind-peer": "^3.12.6",
          "blind-relay": "^1.6.1",
          corestore: "^7.2.1",
          "hyper-multisig": "^2.0.0",
          hypercore: "^11.33.5",
          hyperdrive: "^13.1.1",
          hyperswarm: "^4.11.1",
          "pear-build": "^1.3.1",
          "pear-install": "^2.0.0",
        },
        diagnostics: [],
      },
      cores: {
        count: 4,
        writable: 1,
        byteLength: 735_928_255,
        cores: [
          { link: `pear://${DEMO_KEYS.prodDrive}`, drive: `pear://${DEMO_KEYS.prodDrive}`, name: "nebula-notes", writable: false, blobs: false, length: 100, byteLength: 18_942 },
          { link: `pear://${DEMO_KEYS.blobsProd}`, drive: `pear://${DEMO_KEYS.prodDrive}`, name: "nebula-notes", writable: false, blobs: true, length: 412, byteLength: 315_872_656 },
          { link: `pear://${DEMO_KEYS.stageDrive}`, drive: `pear://${DEMO_KEYS.stageDrive}`, name: "nebula-notes (stage)", writable: true, blobs: false, length: 184, byteLength: 1_640 },
          { link: `pear://${DEMO_KEYS.blobsStage}`, drive: `pear://${DEMO_KEYS.stageDrive}`, name: "nebula-notes (stage)", writable: false, blobs: true, length: 332, byteLength: 420_035_017 },
        ],
        groups: [
          {
            driveLink: `pear://${DEMO_KEYS.stageDrive}`,
            name: "nebula-notes (stage)",
            writable: true,
            totalBytes: 420_036_657,
            dbCore: { link: `pear://${DEMO_KEYS.stageDrive}`, length: 184, byteLength: 1_640, writable: true },
            blobsCore: { link: `pear://${DEMO_KEYS.blobsStage}`, length: 332, byteLength: 420_035_017, writable: false },
          },
          {
            driveLink: `pear://${DEMO_KEYS.prodDrive}`,
            name: "nebula-notes",
            writable: false,
            totalBytes: 315_891_598,
            dbCore: { link: `pear://${DEMO_KEYS.prodDrive}`, length: 100, byteLength: 18_942, writable: false },
            blobsCore: { link: `pear://${DEMO_KEYS.blobsProd}`, length: 412, byteLength: 315_872_656, writable: false },
          },
        ],
        diagnostics: [],
      },
      storage: {
        pearDir: platform === "darwin" ? "~/Library/Application Support/pear" : "~/.config/pear",
        pyrusDataDir: `${demoBasePath}/pyrus-data`,
      },
      services: {
        activeSeeds: seeds.filter((s) => s.state === "running").length,
        activeInfra: infraServices.filter((s) => s.state === "running").length,
      },
      operations,
      errors: [],
    }),
    EXPORT_DIAGNOSTICS: async () => ({ canceled: true }),

    LIST_TOOLS: async () =>
      ECOSYSTEM_TOOLS.map((tool) => ({
        ...tool,
        available: true,
        executablePath: `/demo/bin/${tool.binary}`,
        version: tool.id === "pear" ? "3.8.0" : tool.id === "bare" ? "1.37.1" : "1.0.0",
        source: "demo",
        commands: tool.commands.map((cmd) => ({ ...cmd, supported: true, unsupportedReason: null })),
      })),
    SELECT_DIRECTORY: async () => ({ path: `${demoBasePath}/nebula-notes` }),
    SELECT_FILE: async () => ({ path: `${demoBasePath}/nebula-notes/pear.json` }),
    RUN_TOOL: async ({ toolId, commandId, mode = "run", values = {} }) => {
      const argv = mode === "help" ? [commandId, "--help"] : buildToolArgv(toolId, commandId, values);
      const hintCommand = formatHintCommand(toolId, argv);
      if (mode === "run" && isCommandInteractive(toolId, commandId, values)) {
        return {
          accepted: false,
          reason: "interactive-required",
          hintCommand,
          cwd: `${demoBasePath}/nebula-notes`,
          message: `"${hintCommand}" requires an interactive terminal (TTY). Open it in Pear Terminal instead.`,
        };
      }
      return {
        accepted: false,
        reason: "demo-mode",
        hintCommand,
        message: `Demo mode previewed "${hintCommand}" without executing it.`,
      };
    },
    CANCEL_TOOL: async ({ runId }) => ({ cancelled: false, runId }),

    isBusy: () => false,
    shutdown: async () => true,
  };
}

module.exports = { createDemoOperationsCenter };
