"use strict";

const path = require("node:path");
const { JsonStore } = require("../storage/json-store");

const DEFAULT_PROFILE_ID = "default";

/**
 * RuntimeProfile encapsulates the Pear installation and environment context
 * used by every Pear command. Today Pyrus ships with a single active profile
 * (system auto-discovery or user-selected Pear binary), while keeping storage
 * and env overrides cleanly factored for future multi-corestore management.
 */
class RuntimeProfileStore {
  constructor(filePath, options = {}) {
    this.store = filePath ? new JsonStore(filePath, options) : null;
    this.memory = null;
  }

  async getActive() {
    const record = this.store ? await this.store.get(DEFAULT_PROFILE_ID) : this.memory;
    if (!record || typeof record !== "object") {
      return Object.freeze({
        id: DEFAULT_PROFILE_ID,
        label: "Default",
        pearPathOverride: null,
        storageDir: null,
        envOverrides: Object.freeze({}),
        updatedAt: null,
      });
    }
    return Object.freeze({
      id: DEFAULT_PROFILE_ID,
      label: typeof record.label === "string" && record.label ? record.label : "Default",
      pearPathOverride:
        typeof record.pearPathOverride === "string" && path.isAbsolute(record.pearPathOverride)
          ? record.pearPathOverride
          : null,
      storageDir:
        typeof record.storageDir === "string" && path.isAbsolute(record.storageDir)
          ? record.storageDir
          : null,
      envOverrides: Object.freeze({ ...(record.envOverrides || {}) }),
      updatedAt: Number.isSafeInteger(record.updatedAt) ? record.updatedAt : null,
    });
  }

  async setPearOverride(pearPath) {
    if (pearPath !== null && (typeof pearPath !== "string" || !path.isAbsolute(pearPath))) {
      throw new TypeError("pearPath override must be an absolute path or null");
    }
    const current = await this.getActive();
    const updated = {
      ...current,
      pearPathOverride: pearPath,
      updatedAt: Date.now(),
    };
    if (this.store) {
      await this.store.put(DEFAULT_PROFILE_ID, updated);
    } else {
      this.memory = updated;
    }
    return Object.freeze(updated);
  }
}

module.exports = { DEFAULT_PROFILE_ID, RuntimeProfileStore };
