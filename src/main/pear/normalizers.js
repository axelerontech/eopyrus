"use strict";

const { isPlainObject, stripControlText } = require("../../shared/domain-contracts");
const { isPearLink, parsePearLink } = require("./link");

const MAX_ACTIVITY_ENTRIES = 200;
const MAX_DUMP_ENTRIES = 10_000;

function nonNegInt(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalString(value, maxLen = 4096) {
  if (typeof value !== "string") return null;
  const cleaned = stripControlText(value, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

function optionalLink(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isPearLink(trimmed) ? trimmed : null;
}

function collectDiagnostics(events) {
  const unknownTags = [];
  const seen = new Set();
  for (const event of events) {
    if (event && event.known === false && event.diagnostic) {
      const key = `${event.diagnostic.cmd}:${event.diagnostic.tag}`;
      if (!seen.has(key) && unknownTags.length < 64) {
        seen.add(key);
        unknownTags.push(event.diagnostic);
      }
    }
  }
  return unknownTags;
}

function extractStructuredError(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) continue;
    if (event.tag === "error" && event.data) {
      const message =
        typeof event.data === "string"
          ? optionalString(event.data, 2048)
          : optionalString(event.data.message || event.data.reason, 2048);
      const code =
        isPlainObject(event.data) && typeof event.data.code === "string"
          ? event.data.code
          : "PEAR_ERROR";
      return { code, message: message || "Pear reported an error" };
    }
    if (event.tag === "final" && isPlainObject(event.data) && event.data.success === false) {
      const message = optionalString(event.data.message || event.data.error, 2048);
      const code = typeof event.data.code === "string" ? event.data.code : "PEAR_FAILED";
      if (message) return { code, message };
    }
  }
  return null;
}

function normalizeUpgradeField(raw) {
  if (typeof raw === "string") {
    return {
      link: optionalString(raw, 4096),
      channels: null,
    };
  }
  if (isPlainObject(raw)) {
    const channels = {};
    for (const [channel, link] of Object.entries(raw)) {
      const cleanChannel = optionalString(channel, 64);
      const cleanLink = optionalString(link, 4096);
      if (cleanChannel && cleanLink) channels[cleanChannel] = cleanLink;
    }
    const primary = channels.production || channels.default || Object.values(channels)[0] || null;
    return {
      link: primary,
      channels: Object.keys(channels).length ? channels : null,
    };
  }
  return { link: null, channels: null };
}

function normalizeTargets(rawTargets) {
  if (!Array.isArray(rawTargets)) return [];
  const targets = [];
  const seen = new Set();
  for (const item of rawTargets) {
    if (typeof item === "string") {
      const platform = optionalString(item, 128);
      if (platform && !seen.has(platform)) {
        seen.add(platform);
        targets.push({ platform, size: null });
      }
    } else if (isPlainObject(item)) {
      const platform = optionalString(item.platform || item.target || item.arch || item.name, 128);
      if (platform && !seen.has(platform)) {
        seen.add(platform);
        targets.push({
          platform,
          size: nonNegInt(item.size ?? item.byteLength ?? item.bytes),
        });
      }
    }
  }
  return targets;
}

function normalizeVersions(events) {
  const result = {
    platform: { version: null, key: null, fork: null, length: null },
    runtimes: { pear: null, bare: null },
    libraries: {},
    modules: {},
    diagnostics: collectDiagnostics(events),
  };

  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    const { tag, data } = event;

    if (tag === "platform") {
      const checkout = isPlainObject(data.checkout) ? data.checkout : data;
      result.platform = {
        version: optionalString(checkout.version || data.version, 128),
        key: optionalString(checkout.key || data.key, 256),
        fork: nonNegInt(checkout.fork ?? data.fork),
        length: nonNegInt(checkout.length ?? data.length),
      };
      if (result.platform.version && !result.runtimes.pear) {
        result.runtimes.pear = result.platform.version;
      }
    } else if (tag === "runtimes") {
      result.runtimes = {
        pear: optionalString(data.pear, 128) || result.runtimes.pear,
        bare: optionalString(data.bare, 128) || result.runtimes.bare,
      };
    } else if (tag === "libraries") {
      for (const [k, v] of Object.entries(data)) {
        const clean = optionalString(String(v), 128);
        if (clean) result.libraries[k] = clean;
      }
    } else if (tag === "modules") {
      for (const [k, v] of Object.entries(data)) {
        const clean = optionalString(String(v), 128);
        if (clean) result.modules[k] = clean;
      }
    } else if (tag === "version" || tag === "final") {
      if (typeof data.pear === "string") result.runtimes.pear = optionalString(data.pear, 128);
      if (typeof data.bare === "string") result.runtimes.bare = optionalString(data.bare, 128);
      if (typeof data.version === "string" && !result.platform.version) {
        result.platform.version = optionalString(data.version, 128);
      }
    }
  }

  return result;
}

function normalizeCores(events) {
  const cores = [];
  let summaryCount = null;
  let summaryWritable = null;
  let summaryBytes = null;

  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.tag === "core") {
      const d = event.data;
      const link = optionalString(d.link || d.key, 256);
      const drive = optionalString(d.drive, 256) || link;
      const byteLength = nonNegInt(d.byteLength ?? d.bytes) ?? 0;
      const length = nonNegInt(d.length) ?? 0;
      const writable = Boolean(d.writable);
      const blobs = Boolean(d.blobs);
      const name = optionalString(d.name, 256);
      cores.push({ link, drive, name, writable, blobs, length, byteLength });
    } else if (event.tag === "final") {
      if (nonNegInt(event.data.count) !== null) summaryCount = event.data.count;
      if (nonNegInt(event.data.writable) !== null) summaryWritable = event.data.writable;
      if (nonNegInt(event.data.byteLength) !== null) summaryBytes = event.data.byteLength;
    }
  }

  // Group metadata + blobs cores by their parent drive link for clean diagnostics UX.
  const groupMap = new Map();
  for (const core of cores) {
    const groupKey = core.drive || core.link || `core-${groupMap.size}`;
    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        driveLink: groupKey,
        name: core.name || null,
        writable: core.writable,
        totalBytes: 0,
        dbCore: null,
        blobsCore: null,
      };
      groupMap.set(groupKey, group);
    }
    if (!group.name && core.name) group.name = core.name;
    if (core.writable) group.writable = true;
    group.totalBytes += core.byteLength;
    if (core.blobs) group.blobsCore = core;
    else group.dbCore = core;
  }

  const groups = [...groupMap.values()].sort((a, b) => b.totalBytes - a.totalBytes);
  const computedBytes = cores.reduce((sum, item) => sum + item.byteLength, 0);
  const computedWritable = cores.filter((item) => item.writable).length;

  return {
    count: summaryCount ?? cores.length,
    writable: summaryWritable ?? computedWritable,
    byteLength: summaryBytes ?? computedBytes,
    cores,
    groups,
    diagnostics: collectDiagnostics(events),
  };
}

function normalizeInfo(events, manifestEvents = []) {
  const result = {
    link: null,
    verlink: null,
    name: null,
    productName: null,
    version: null,
    description: null,
    appType: null,
    upgradeLink: null,
    upgradeChannels: null,
    writable: null,
    length: null,
    byteLength: null,
    fork: null,
    keys: { project: null, content: null, discovery: null },
    blobs: null,
    targets: [],
    multisig: null,
    manifest: null,
    diagnostics: collectDiagnostics([...events, ...manifestEvents]),
  };

  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    const { tag, data } = event;

    if (tag === "keys") {
      result.keys = {
        project: optionalString(data.project || data.link, 256) || result.keys.project,
        content: optionalString(data.content, 256) || result.keys.content,
        discovery: optionalString(data.discovery, 256) || result.keys.discovery,
      };
    } else if (tag === "info" || tag === "metadata" || tag === "final") {
      if (data.link) result.link = optionalLink(data.link) || optionalString(data.link, 512) || result.link;
      if (data.verlink) result.verlink = optionalLink(data.verlink) || optionalString(data.verlink, 512) || result.verlink;
      if (data.name) result.name = optionalString(data.name, 256) || result.name;
      if (data.productName) result.productName = optionalString(data.productName, 256) || result.productName;
      if (data.version) result.version = optionalString(data.version, 128) || result.version;
      if (data.description) result.description = optionalString(data.description, 1024) || result.description;
      if (typeof data.writable === "boolean") result.writable = data.writable;
      if (nonNegInt(data.length) !== null) result.length = data.length;
      if (nonNegInt(data.byteLength) !== null) result.byteLength = data.byteLength;
      if (nonNegInt(data.fork) !== null) result.fork = data.fork;
      if (data.upgrade !== undefined) {
        const upg = normalizeUpgradeField(data.upgrade);
        if (upg.link) result.upgradeLink = upg.link;
        if (upg.channels) result.upgradeChannels = upg.channels;
      }
      if (Array.isArray(data.targets)) {
        result.targets = normalizeTargets(data.targets);
      }
      if (isPlainObject(data.blobs)) {
        result.blobs = {
          key: optionalString(data.blobs.key, 256),
          length: nonNegInt(data.blobs.length),
          fork: nonNegInt(data.blobs.fork),
          byteLength: nonNegInt(data.blobs.byteLength),
        };
      }
      if (isPlainObject(data.multisig)) {
        result.multisig = {
          quorum: nonNegInt(data.multisig.quorum),
          publicKeys: Array.isArray(data.multisig.publicKeys)
            ? data.multisig.publicKeys.map((k) => optionalString(k, 256)).filter(Boolean)
            : [],
          only: Array.isArray(data.multisig.only)
            ? data.multisig.only.map((p) => optionalString(p, 512)).filter(Boolean)
            : [],
        };
      }
    } else if (tag === "multisig") {
      result.multisig = {
        quorum: nonNegInt(data.quorum),
        publicKeys: Array.isArray(data.publicKeys)
          ? data.publicKeys.map((k) => optionalString(k, 256)).filter(Boolean)
          : [],
        only: Array.isArray(data.only)
          ? data.only.map((p) => optionalString(p, 512)).filter(Boolean)
          : [],
      };
    } else if (tag === "manifest") {
      result.manifest = isPlainObject(data.manifest) ? data.manifest : data;
    }
  }

  for (const event of manifestEvents) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.tag === "manifest" || (event.tag === "final" && isPlainObject(event.data.manifest)) || (event.tag === "info" && !result.manifest)) {
      result.manifest = isPlainObject(event.data.manifest) ? event.data.manifest : event.data;
    }
  }

  if (isPlainObject(result.manifest)) {
    const m = result.manifest;
    if (!result.name && typeof m.name === "string") result.name = optionalString(m.name, 256);
    if (!result.productName && typeof m.productName === "string") result.productName = optionalString(m.productName, 256);
    if (!result.version && typeof m.version === "string") result.version = optionalString(m.version, 128);
    if (!result.description && typeof m.description === "string") result.description = optionalString(m.description, 1024);
    const pearType = isPlainObject(m.pear) && typeof m.pear.type === "string" ? m.pear.type : null;
    if (pearType) result.appType = optionalString(pearType, 64);
    else if (m.bin) result.appType = "cli";
    else if (isPlainObject(m.dependencies) && (m.dependencies["bare-tui"] || m.dependencies["bare-tui-paparam"])) result.appType = "terminal";
    else if (isPlainObject(m.dependencies) && (m.dependencies["pear-electron"] || m.dependencies.electron)) result.appType = "desktop";
    else if (isPlainObject(m.dependencies) && (m.dependencies["react-native"] || m.dependencies["react-native-bare-kit"])) result.appType = "mobile";
  }

  // Fill canonical stable link from keys.project if info didn't provide it.
  if (!result.link && result.keys.project) {
    result.link = result.keys.project.startsWith("pear://")
      ? result.keys.project
      : `pear://${result.keys.project}`;
  }

  // Synthesize canonical verlink if Pear gave link + fork + length without verlink.
  if (!result.verlink && result.link && result.length !== null) {
    try {
      const parsed = parsePearLink(result.link);
      const fork = result.fork ?? 0;
      result.verlink = `pear://${fork}.${result.length}.${parsed.key}`;
    } catch {
      // Leave verlink null if link isn't parseable.
    }
  }

  return result;
}

function normalizeChangelog(events) {
  const entries = [];
  let from = null;
  let to = null;
  const rawLines = [];

  for (const event of events) {
    if (!event) continue;
    const { tag, data } = event;
    if (tag === "entry" || tag === "changelog") {
      if (typeof data === "string") {
        rawLines.push(data);
      } else if (isPlainObject(data)) {
        const version = optionalString(data.version || data.semver, 128);
        const notes = optionalString(data.body || data.notes || data.text || data.markdown || data.changes, 16_384);
        const date = optionalString(data.date, 64);
        if (version || notes) {
          entries.push({ version, date, notes: notes || "" });
        }
        if (typeof data.changelog === "string") rawLines.push(data.changelog);
      }
    } else if (tag === "final" && isPlainObject(data)) {
      if (typeof data.from === "string") from = optionalString(data.from, 128);
      if (typeof data.to === "string") to = optionalString(data.to, 128);
      if (Array.isArray(data.entries)) {
        for (const item of data.entries) {
          if (isPlainObject(item)) {
            entries.push({
              version: optionalString(item.version, 128),
              date: optionalString(item.date, 64),
              notes: optionalString(item.notes || item.body || item.text, 16_384) || "",
            });
          }
        }
      }
    }
  }

  if (!from && entries.length) from = entries.at(-1).version || null;
  if (!to && entries.length) to = entries[0].version || null;

  return {
    entries,
    rawText: rawLines.join("\n"),
    from,
    to,
    empty: entries.length === 0 && rawLines.length === 0,
    diagnostics: collectDiagnostics(events),
  };
}

function normalizeDiffEntry(tag, data) {
  if (!isPlainObject(data)) return null;
  const rawPath = data.key || data.path || data.file || data.name;
  if (typeof rawPath !== "string" || !rawPath) return null;
  const normalizedPath = rawPath.replaceAll("\\", "/").replace(/^\.\//u, "").replace(/^\/+/u, "");
  if (!normalizedPath) return null;

  let action = "change";
  const rawAction = String(data.action || data.type || tag || "").toLowerCase();
  if (/del|rem|purge/u.test(rawAction)) action = "delete";
  else if (/add|create/u.test(rawAction)) action = "add";

  const bytes = nonNegInt(data.bytes ?? data.byteLength ?? data.size ?? data.afterBytes) ?? 0;
  const beforeBytes = nonNegInt(data.beforeBytes) ?? 0;
  const afterBytes = nonNegInt(data.afterBytes) ?? bytes;

  return {
    path: normalizedPath,
    action,
    bytes,
    beforeBytes,
    afterBytes,
  };
}

function normalizeStageOrProvision(events) {
  const diff = [];
  let link = null;
  let verlink = null;
  let dryRun = null;
  let version = null;
  let fork = null;
  let length = null;
  let success = null;

  for (const event of events) {
    if (!event) continue;
    const { tag, data } = event;

    if (
      tag === "add"
      || tag === "addition"
      || tag === "change"
      || tag === "changed"
      || tag === "delete"
      || tag === "deletion"
      || tag === "file"
    ) {
      const entry = normalizeDiffEntry(tag, data);
      if (entry) diff.push(entry);
      continue;
    }

    if (!isPlainObject(data)) continue;

    if (tag === "staging" || tag === "provisioning" || tag === "provisioned" || tag === "link" || tag === "final" || tag === "complete") {
      if (data.link) link = optionalLink(data.link) || link;
      if (data.verlink) verlink = optionalLink(data.verlink) || verlink;
      if (typeof data.dryRun === "boolean") dryRun = data.dryRun;
      if (typeof data.version === "string") version = optionalString(data.version, 128) || version;
      if (nonNegInt(data.fork) !== null) fork = data.fork;
      if (nonNegInt(data.length) !== null) length = data.length;
      if (typeof data.success === "boolean") success = data.success;

      // Support Pear 3.x fixtures where arrays of additions/changes/deletions appear in final/staging data
      for (const [field, action] of [
        ["add", "add"],
        ["additions", "add"],
        ["change", "change"],
        ["changes", "change"],
        ["del", "delete"],
        ["deletions", "delete"],
        ["diff", null],
      ]) {
        if (!Array.isArray(data[field])) continue;
        for (const item of data[field]) {
          if (typeof item === "string") {
            const entry = normalizeDiffEntry(action || "change", { path: item });
            if (entry) diff.push(entry);
          } else if (isPlainObject(item)) {
            const entry = normalizeDiffEntry(action || item.action || "change", item);
            if (entry) diff.push(entry);
          }
        }
      }
    }
  }

  // Deterministic sort for semantic diff comparison between dry-run and live execution
  const deduped = new Map();
  for (const entry of diff) {
    deduped.set(`${entry.action}:${entry.path}`, entry);
  }
  const semanticDiff = [...deduped.values()].sort(
    (a, b) => a.path.localeCompare(b.path, "en") || a.action.localeCompare(b.action, "en"),
  );

  if (!verlink && link && length !== null) {
    try {
      const parsed = parsePearLink(link);
      verlink = `pear://${fork ?? 0}.${length}.${parsed.key}`;
    } catch {
      // Leave verlink null if link isn't parseable.
    }
  }

  return {
    link,
    verlink,
    dryRun,
    version,
    fork,
    length,
    success,
    diff: semanticDiff,
    summary: {
      additions: semanticDiff.filter((e) => e.action === "add").length,
      changes: semanticDiff.filter((e) => e.action === "change").length,
      deletions: semanticDiff.filter((e) => e.action === "delete").length,
      total: semanticDiff.length,
    },
    diagnostics: collectDiagnostics(events),
  };
}

function normalizeTouch(events) {
  let link = null;
  let key = null;
  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.data.link) link = optionalLink(event.data.link) || link;
    if (event.data.key) key = optionalString(event.data.key, 256) || key;
  }
  if (!link && key && isPearLink(`pear://${key}`)) link = `pear://${key}`;
  if (link && !key) {
    try {
      key = parsePearLink(link).key;
    } catch {
      // Ignore parse error.
    }
  }
  return { link, key, diagnostics: collectDiagnostics(events) };
}

function normalizeDumpList(events, maxEntries = MAX_DUMP_ENTRIES) {
  const entries = [];
  let truncated = false;
  let totalEntries = 0;

  for (const event of events) {
    if (!event) continue;
    const { tag, data } = event;
    if (tag === "file" || tag === "entry" || tag === "dumping") {
      const itemPath =
        typeof data === "string"
          ? optionalString(data, 1024)
          : isPlainObject(data)
            ? optionalString(data.key || data.path || data.file || data.name, 1024)
            : null;
      if (!itemPath) continue;
      totalEntries += 1;
      if (entries.length < maxEntries) {
        entries.push({
          path: itemPath.replaceAll("\\", "/"),
          bytes: isPlainObject(data) ? nonNegInt(data.bytes ?? data.byteLength ?? data.size) : null,
          type: isPlainObject(data) && data.type === "directory" ? "directory" : "file",
        });
      } else {
        truncated = true;
      }
    }
  }

  entries.sort((a, b) => a.path.localeCompare(b.path, "en"));
  return {
    entries,
    totalEntries,
    truncated,
    diagnostics: collectDiagnostics(events),
  };
}

function normalizeIdentity(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || !isPlainObject(event.data)) continue;
    const key = optionalString(event.data.publicKey || event.data.key, 256);
    if (key) return key;
  }
  return null;
}

function normalizeMultisigLink(events) {
  let link = null;
  let key = null;
  let quorum = null;
  let namespace = null;
  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.data.link) link = optionalLink(event.data.link) || link;
    if (event.data.key) key = optionalString(event.data.key, 256) || key;
    if (nonNegInt(event.data.quorum) !== null) quorum = event.data.quorum;
    if (event.data.namespace) namespace = optionalString(event.data.namespace, 256) || namespace;
  }
  return { link, key, quorum, namespace, diagnostics: collectDiagnostics(events) };
}

function normalizeMultisigRequest(events) {
  let request = null;
  let link = null;
  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (typeof event.data.request === "string") request = optionalString(event.data.request, 16_384);
    if (event.data.link) link = optionalLink(event.data.link) || link;
  }
  return { request, link, diagnostics: collectDiagnostics(events) };
}

function normalizeMultisigVerify(events) {
  let verified = false;
  let signers = [];
  let quorum = null;
  let link = null;
  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.tag === "verified" || event.tag === "final") {
      if (event.data.success === true || event.data.verified === true || event.tag === "verified") {
        verified = true;
      }
      if (Array.isArray(event.data.signers)) {
        signers = event.data.signers.map((s) => optionalString(s, 256)).filter(Boolean);
      }
      if (nonNegInt(event.data.quorum) !== null) quorum = event.data.quorum;
      if (event.data.link) link = optionalLink(event.data.link) || link;
    }
  }
  return { verified, signers, quorum, link, diagnostics: collectDiagnostics(events) };
}

function normalizeMultisigCommit(events) {
  let committed = false;
  let link = null;
  let verlink = null;
  let version = null;
  for (const event of events) {
    if (!event || !isPlainObject(event.data)) continue;
    if (event.tag === "committed" || event.tag === "commit" || event.tag === "final") {
      if (event.data.success === true || event.data.committed === true || event.tag === "committed") {
        committed = true;
      }
      if (event.data.link) link = optionalLink(event.data.link) || link;
      if (event.data.verlink) verlink = optionalLink(event.data.verlink) || verlink;
      if (event.data.version) version = optionalString(event.data.version, 128) || version;
    }
  }
  return { committed, link, verlink, version, diagnostics: collectDiagnostics(events) };
}

function pushBoundedActivity(list, item) {
  const next = list.length >= MAX_ACTIVITY_ENTRIES ? list.slice(-(MAX_ACTIVITY_ENTRIES - 1)) : list.slice();
  next.push(item);
  return next;
}

function applySeedEvent(state, event, timestamp = Date.now()) {
  if (!event) return state;
  const data = isPlainObject(event.data) ? event.data : {};
  const next = {
    ...state,
    peers: Array.isArray(state.peers) ? [...state.peers] : [],
    syncedPeers: Array.isArray(state.syncedPeers) ? [...state.syncedPeers] : [],
    activity: Array.isArray(state.activity) ? [...state.activity] : [],
    updatedAt: timestamp,
  };

  const peerKey = optionalString(data.peer || data.key || data.publicKey || data.remotePublicKey, 256);

  switch (event.tag) {
    case "seeding":
    case "announced":
      next.announced = true;
      if (data.name) next.name = optionalString(data.name, 256) || next.name;
      if (data.semver || data.version) next.semver = optionalString(data.semver || data.version, 128);
      if (nonNegInt(data.length ?? data.driveLength) !== null) {
        next.driveLength = data.length ?? data.driveLength;
      }
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: event.tag,
        summary: `Seeding ${next.name || next.link}`,
      });
      break;

    case "peer":
    case "peer-add":
    case "peer-join":
      if (peerKey && !next.peers.includes(peerKey)) next.peers.push(peerKey);
      next.peerCount = Math.max(next.peers.length, nonNegInt(data.peers ?? data.peerCount) ?? next.peers.length);
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: event.tag,
        summary: peerKey ? `Peer connected (${peerKey.slice(0, 12)}…)` : "Peer connected",
      });
      break;

    case "peer-remove":
    case "peer-drop":
      if (peerKey) next.peers = next.peers.filter((p) => p !== peerKey);
      next.peerCount = nonNegInt(data.peers ?? data.peerCount) ?? next.peers.length;
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: event.tag,
        summary: peerKey ? `Peer disconnected (${peerKey.slice(0, 12)}…)` : "Peer disconnected",
      });
      break;

    case "peer-sync":
    case "sync":
      if (peerKey && !next.syncedPeers.includes(peerKey)) next.syncedPeers.push(peerKey);
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: event.tag,
        summary: peerKey ? `Peer synced (${peerKey.slice(0, 12)}…)` : "Peer synced",
      });
      break;

    case "stats":
    case "stat":
    case "availability": {
      const upload = isPlainObject(data.upload) ? data.upload : {};
      const download = isPlainObject(data.download) ? data.download : {};
      if (nonNegInt(data.peers ?? data.peerCount) !== null) next.peerCount = data.peers ?? data.peerCount;
      const upSpeed = finiteNumber(data.uploadSpeed ?? data.uploadRate ?? upload.speed);
      if (upSpeed !== null) next.uploadSpeed = upSpeed;
      const downSpeed = finiteNumber(data.downloadSpeed ?? data.downloadRate ?? download.speed);
      if (downSpeed !== null) next.downloadSpeed = downSpeed;
      const upTotal = nonNegInt(data.uploadedBytes ?? data.uploaded ?? upload.totalBytes ?? upload.bytes);
      if (upTotal !== null) next.uploadedBytes = upTotal;
      const downTotal = nonNegInt(data.downloadedBytes ?? data.downloaded ?? download.totalBytes ?? download.bytes);
      if (downTotal !== null) next.downloadedBytes = downTotal;
      if (typeof data.firewalled === "boolean") next.firewalled = data.firewalled;
      const rawNat = data.natType ?? data.nat;
      if (typeof rawNat === "string") {
        next.nat = optionalString(rawNat, 64);
        next.symmetricNat = /random|symmetric/iu.test(next.nat || "");
      }
      if (nonNegInt(data.length ?? data.driveLength) !== null) {
        next.driveLength = data.length ?? data.driveLength;
      }
      break;
    }

    case "error":
      next.lastError = optionalString(data.message || String(event.data || ""), 512);
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: "error",
        summary: next.lastError || "Seed error",
      });
      break;

    default:
      next.activity = pushBoundedActivity(next.activity, {
        at: timestamp,
        tag: event.tag,
        summary: optionalString(data.message || event.tag, 256) || event.tag,
      });
      break;
  }

  return next;
}

function applyInfraEvent(state, event, timestamp = Date.now()) {
  if (!event) return state;
  const data = isPlainObject(event.data) ? event.data : {};
  const next = {
    ...state,
    activity: Array.isArray(state.activity) ? [...state.activity] : [],
    updatedAt: timestamp,
  };

  if (data.publicKey || data.key) {
    next.publicKey = optionalString(data.publicKey || data.key, 256) || next.publicKey;
  }
  if (nonNegInt(data.connections ?? data.peers) !== null) {
    next.connections = data.connections ?? data.peers;
  }
  if (nonNegInt(data.relayedBytes ?? data.bytes) !== null) {
    next.bytes = data.relayedBytes ?? data.bytes;
  }
  if (event.tag === "error") {
    next.lastError = optionalString(data.message || String(event.data || ""), 512);
  }
  next.activity = pushBoundedActivity(next.activity, {
    at: timestamp,
    tag: event.tag,
    summary: optionalString(data.message || event.tag, 256) || event.tag,
  });
  return next;
}

module.exports = {
  MAX_ACTIVITY_ENTRIES,
  MAX_DUMP_ENTRIES,
  applyInfraEvent,
  applySeedEvent,
  collectDiagnostics,
  extractStructuredError,
  normalizeChangelog,
  normalizeCores,
  normalizeDumpList,
  normalizeIdentity,
  normalizeInfo,
  normalizeMultisigCommit,
  normalizeMultisigLink,
  normalizeMultisigRequest,
  normalizeMultisigVerify,
  normalizeStageOrProvision,
  normalizeTargets,
  normalizeTouch,
  normalizeUpgradeField,
  normalizeVersions,
};
