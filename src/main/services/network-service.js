"use strict";

const { randomUUID } = require("node:crypto");
const { isPearLink, validateKey } = require("../pear/link");
const { applyInfraEvent, applySeedEvent, normalizeIdentity } = require("../pear/normalizers");
const { buildToolArgv } = require("../../shared/tool-manifests");

const MAX_SEEDS = 8;
const MAX_INFRA_SERVICES = 4;

function createNetworkDomainService({
  store,
  startService,
  runPear,
  operationsLog,
  emitEvent = () => {},
  now = Date.now,
}) {
  const activeSeeds = new Map(); // id -> { state, handle }
  const activeInfra = new Map(); // id -> { state, handle }
  let cachedIdentities = null;
  let identitiesFetchedAt = 0;

  async function persistedSeeds() {
    if (!store) return [];
    return store.list("seed:");
  }

  // Strictly read-only: NEVER writes to disk or invalidates proposals!
  async function listSeeds() {
    const saved = await persistedSeeds();
    const byId = new Map();
    for (const item of saved) {
      if (!item || !item.id) continue;
      byId.set(item.id, {
        ...item,
        state: activeSeeds.has(item.id) ? activeSeeds.get(item.id).state.state : "stopped",
      });
    }
    for (const [id, active] of activeSeeds.entries()) {
      byId.set(id, { ...active.state });
    }
    return [...byId.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  }

  async function startSeed({
    link,
    label = null,
    untilSync = [],
    blindPeer = null,
    statsInterval = 1500,
    seedId = null,
  }) {
    if (!isPearLink(link)) throw new TypeError("A valid pear:// link is required to start seeding");
    if (activeSeeds.size >= MAX_SEEDS) {
      throw new RangeError(`At most ${MAX_SEEDS} concurrent seed services can run at once`);
    }

    const cleanUntilSync = Array.isArray(untilSync)
      ? untilSync.map((k) => validateKey(String(k).trim(), "until-sync peer key"))
      : [];
    const cleanBlindPeer = blindPeer ? validateKey(String(blindPeer).trim(), "blind-peer key") : null;

    const options = { "no-tty": true, json: true };
    if (cleanUntilSync.length > 0) options["until-sync"] = cleanUntilSync;
    if (cleanBlindPeer) options["blind-peer"] = cleanBlindPeer;
    if (Number.isSafeInteger(statsInterval) && statsInterval >= 0) {
      options["stats-interval"] = statsInterval;
    }

    const argv = buildToolArgv("pear", "seed", {
      positionals: { link },
      options,
    });

    const id = seedId || randomUUID();
    const initialState = {
      id,
      link,
      label: label || link.slice(0, 28),
      name: label || null,
      untilSync: cleanUntilSync,
      blindPeer: cleanBlindPeer,
      state: "running",
      announced: false,
      peerCount: 0,
      peers: [],
      syncedPeers: [],
      uploadSpeed: 0,
      downloadSpeed: 0,
      uploadedBytes: 0,
      downloadedBytes: 0,
      firewalled: null,
      nat: null,
      semver: null,
      driveLength: null,
      lastError: null,
      activity: [{ at: now(), tag: "starting", summary: `Starting seed for ${link}` }],
      startedAt: now(),
      updatedAt: now(),
    };

    const record = { state: initialState, handle: null };
    activeSeeds.set(id, record);

    if (store) {
      await store.put(`seed:${id}`, {
        id,
        link,
        label: initialState.label,
        untilSync: cleanUntilSync,
        blindPeer: cleanBlindPeer,
        startedAt: initialState.startedAt,
      });
    }

    try {
      record.handle = startService({
        argv,
        onEvent: (event) => {
          record.state = applySeedEvent(record.state, event, now());
          emitEvent({ type: "seed-update", seed: { ...record.state } });
        },
        onStderr: (line) => {
          const text = line.trim();
          if (!text) return;
          record.state = applySeedEvent(
            record.state,
            { cmd: "seed", tag: "status", data: { message: text } },
            now(),
          );
          emitEvent({ type: "seed-update", seed: { ...record.state } });
        },
        onExit: ({ code, error, stopping }) => {
          record.state = {
            ...record.state,
            state: stopping || code === 0 ? "stopped" : "failed",
            lastError: error || (code && !stopping ? `Seed exited with code ${code}` : record.state.lastError),
            updatedAt: now(),
          };
          activeSeeds.delete(id);
          emitEvent({ type: "seed-update", seed: { ...record.state } });
        },
      });
    } catch (error) {
      activeSeeds.delete(id);
      throw error;
    }

    emitEvent({ type: "seed-update", seed: { ...record.state } });
    return { ...record.state };
  }

  async function stopSeed({ id }) {
    const active = activeSeeds.get(id);
    if (!active) return { stopped: false, id };
    const clean = await active.handle.stop();
    activeSeeds.delete(id);
    const finalState = { ...active.state, state: "stopped", updatedAt: now() };
    emitEvent({ type: "seed-update", seed: finalState });
    return { stopped: clean, id };
  }

  async function restoreSeed({ id }) {
    if (!store) throw new Error("Saved seed configuration is unavailable");
    const saved = await store.get(`seed:${id}`);
    if (!saved) throw new Error("Saved seed configuration not found");
    if (activeSeeds.has(id)) return { ...activeSeeds.get(id).state };
    return startSeed({
      seedId: id,
      link: saved.link,
      label: saved.label,
      untilSync: saved.untilSync || [],
      blindPeer: saved.blindPeer || null,
    });
  }

  async function listInfraServices() {
    return [...activeInfra.values()]
      .map((entry) => ({ ...entry.state }))
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  }

  async function startBlindPeer({ trustedPeer = null, label = "Blind Peer" } = {}) {
    if (activeInfra.size >= MAX_INFRA_SERVICES) {
      throw new RangeError(`At most ${MAX_INFRA_SERVICES} infrastructure services can run concurrently`);
    }
    const cleanTrusted = trustedPeer ? validateKey(String(trustedPeer).trim(), "trusted-peer key") : null;
    const options = { json: true };
    if (cleanTrusted) options["trusted-peer"] = cleanTrusted;
    const argv = buildToolArgv("pear", "blind-peer", {
      positionals: { command: "start" },
      options,
    });

    const id = randomUUID();
    const initialState = {
      id,
      kind: "blind-peer",
      label,
      trustedPeer: cleanTrusted,
      state: "running",
      publicKey: null,
      connections: 0,
      bytes: 0,
      lastError: null,
      activity: [{ at: now(), tag: "starting", summary: "Starting local blind peer server" }],
      startedAt: now(),
      updatedAt: now(),
    };

    const record = { state: initialState, handle: null };
    activeInfra.set(id, record);

    try {
      record.handle = startService({
        argv,
        onEvent: (event) => {
          record.state = applyInfraEvent(record.state, event, now());
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
        onStderr: (text) => {
          const clean = text.trim();
          if (!clean) return;
          record.state = applyInfraEvent(
            record.state,
            { cmd: "blind-peer", tag: "status", data: { message: clean } },
            now(),
          );
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
        onExit: ({ code, error, stopping }) => {
          record.state = {
            ...record.state,
            state: stopping || code === 0 ? "stopped" : "failed",
            lastError: error || (code && !stopping ? `Blind peer exited with code ${code}` : record.state.lastError),
            updatedAt: now(),
          };
          activeInfra.delete(id);
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
      });
    } catch (error) {
      activeInfra.delete(id);
      throw error;
    }

    emitEvent({ type: "infra-update", service: { ...record.state } });
    return { ...record.state };
  }

  async function requestBlindPeer({ key, peer = null, coreOnly = false }) {
    if (!key || typeof key !== "string") throw new TypeError("A Pear link or drive key is required");
    const cleanPeer = peer ? validateKey(String(peer).trim(), "blind-peer key") : null;
    const options = { json: true };
    if (cleanPeer) options.peer = cleanPeer;
    if (coreOnly) options["core-only"] = true;

    const argv = buildToolArgv("pear", "blind-peer", {
      positionals: { command: "request", key: key.trim() },
      options,
    });

    const result = await operationsLog.run(
      {
        kind: "infra:blind-peer:request",
        label: `Request blind peer seeding for ${key.slice(0, 22)}…`,
        operationClass: "mutation",
        target: key.trim(),
      },
      ({ signal }) => runPear({ argv, signal, timeoutMs: 60_000 }),
    );

    return { requested: true, key: key.trim(), peer: cleanPeer, events: result.events };
  }

  async function startBlindRelay({ statsInterval = 2000, label = "Blind Relay" } = {}) {
    if (activeInfra.size >= MAX_INFRA_SERVICES) {
      throw new RangeError(`At most ${MAX_INFRA_SERVICES} infrastructure services can run concurrently`);
    }
    const options = { "no-tty": true, json: true };
    if (Number.isSafeInteger(statsInterval) && statsInterval >= 0) {
      options["stats-interval"] = statsInterval;
    }
    const argv = buildToolArgv("pear", "blind-relay", {
      positionals: { command: "start" },
      options,
    });

    const id = randomUUID();
    const initialState = {
      id,
      kind: "blind-relay",
      label,
      state: "running",
      publicKey: null,
      connections: 0,
      bytes: 0,
      lastError: null,
      activity: [{ at: now(), tag: "starting", summary: "Starting local blind relay" }],
      startedAt: now(),
      updatedAt: now(),
    };

    const record = { state: initialState, handle: null };
    activeInfra.set(id, record);

    try {
      record.handle = startService({
        argv,
        onEvent: (event) => {
          record.state = applyInfraEvent(record.state, event, now());
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
        onStderr: (text) => {
          const clean = text.trim();
          if (!clean) return;
          record.state = applyInfraEvent(
            record.state,
            { cmd: "blind-relay", tag: "status", data: { message: clean } },
            now(),
          );
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
        onExit: ({ code, error, stopping }) => {
          record.state = {
            ...record.state,
            state: stopping || code === 0 ? "stopped" : "failed",
            lastError: error || (code && !stopping ? `Blind relay exited with code ${code}` : record.state.lastError),
            updatedAt: now(),
          };
          activeInfra.delete(id);
          emitEvent({ type: "infra-update", service: { ...record.state } });
        },
      });
    } catch (error) {
      activeInfra.delete(id);
      throw error;
    }

    emitEvent({ type: "infra-update", service: { ...record.state } });
    return { ...record.state };
  }

  async function stopInfraService({ id }) {
    const active = activeInfra.get(id);
    if (!active) return { stopped: false, id };
    const clean = await active.handle.stop();
    activeInfra.delete(id);
    const finalState = { ...active.state, state: "stopped", updatedAt: now() };
    emitEvent({ type: "infra-update", service: finalState });
    return { stopped: clean, id };
  }

  async function getIdentities({ refresh = false } = {}) {
    if (!refresh && cachedIdentities && now() - identitiesFetchedAt < 60_000) {
      return cachedIdentities;
    }

    const keys = {
      seed: null,
      blindRelay: null,
      blindPeer: null,
      blindPeerClient: null,
      available: false,
    };

    const mapping = [
      ["seed", "seed"],
      ["blindRelay", "blind-relay"],
      ["blindPeer", "blind-peer"],
      ["blindPeerClient", "blind-peer-client"],
    ];

    const results = await Promise.allSettled(
      mapping.map(async ([prop, subcommand]) => {
        const argv = buildToolArgv("pear", "identity", {
          positionals: { command: subcommand },
          options: { json: true },
        });
        const res = await runPear({ argv, timeoutMs: 15_000 });
        return [prop, normalizeIdentity(res.events)];
      }),
    );

    for (const outcome of results) {
      if (outcome.status === "fulfilled" && outcome.value[1]) {
        keys[outcome.value[0]] = outcome.value[1];
        keys.available = true;
      }
    }

    cachedIdentities = Object.freeze({ ...keys, fetchedAt: now() });
    identitiesFetchedAt = now();
    return cachedIdentities;
  }

  function hasActiveServices() {
    return activeSeeds.size > 0 || activeInfra.size > 0;
  }

  async function shutdown() {
    const seedStops = [...activeSeeds.values()].map((item) => item.handle.stop().catch(() => false));
    const infraStops = [...activeInfra.values()].map((item) => item.handle.stop().catch(() => false));
    const results = await Promise.all([...seedStops, ...infraStops]);
    activeSeeds.clear();
    activeInfra.clear();
    return results.every(Boolean);
  }

  return {
    listSeeds,
    startSeed,
    stopSeed,
    restoreSeed,
    listInfraServices,
    startBlindPeer,
    requestBlindPeer,
    startBlindRelay,
    stopInfraService,
    getIdentities,
    hasActiveServices,
    shutdown,
  };
}

module.exports = { createNetworkDomainService };
