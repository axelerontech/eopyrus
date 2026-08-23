"use strict";

const fsDefault = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const MAX_STORE_BYTES = 16 * 1024 * 1024;

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

class JsonStore {
  constructor(filePath, { fs = fsDefault, maxBytes = MAX_STORE_BYTES } = {}) {
    if (typeof filePath !== "string" || !filePath) {
      throw new TypeError("JsonStore filePath is required");
    }
    this.filePath = filePath;
    this.backupPath = `${filePath}.bak`;
    this.fs = fs;
    this.maxBytes = maxBytes;
    this.data = null;
    this.loadPromise = null;
    this.writeQueue = Promise.resolve();
    this.quarantinedFiles = [];
  }

  async #readJsonFile(targetPath) {
    const raw = await this.fs.readFile(targetPath, "utf8");
    if (Buffer.byteLength(raw, "utf8") > this.maxBytes) {
      throw new RangeError(`Store file exceeds ${this.maxBytes} bytes`);
    }
    const parsed = JSON.parse(raw);
    if (!isPlainRecord(parsed)) {
      throw new TypeError("Store file must contain a JSON object");
    }
    return parsed;
  }

  async #quarantineCorruptFile(targetPath) {
    const dir = path.dirname(targetPath);
    const base = path.basename(targetPath, path.extname(targetPath));
    const ext = path.extname(targetPath) || ".json";
    const stamp = `${Date.now()}-${randomBytes(4).toString("hex")}`;
    const quarantined = path.join(dir, `${base}.corrupt-${stamp}${ext}`);
    try {
      await this.fs.rename(targetPath, quarantined);
      this.quarantinedFiles.push(quarantined);
      return quarantined;
    } catch {
      return null;
    }
  }

  async #load() {
    if (this.data !== null) return this.data;
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const parsed = await this.#readJsonFile(this.filePath);
          this.data = Object.assign(Object.create(null), parsed);
          return this.data;
        } catch (primaryError) {
          if (primaryError && primaryError.code === "ENOENT") {
            // Try backup if main file went missing mid-crash.
            try {
              const backup = await this.#readJsonFile(this.backupPath);
              this.data = Object.assign(Object.create(null), backup);
              return this.data;
            } catch {
              this.data = Object.create(null);
              return this.data;
            }
          }

          // Corrupt primary file: quarantine it, try .bak, otherwise start fresh.
          const isCorruption =
            primaryError instanceof SyntaxError
            || primaryError instanceof TypeError
            || primaryError instanceof RangeError;
          if (isCorruption) {
            await this.#quarantineCorruptFile(this.filePath);
            try {
              const backup = await this.#readJsonFile(this.backupPath);
              this.data = Object.assign(Object.create(null), backup);
              return this.data;
            } catch {
              this.data = Object.create(null);
              return this.data;
            }
          }

          // Transient filesystem error: clear cached promise so retries can succeed.
          this.loadPromise = null;
          throw primaryError;
        }
      })();
    }
    return this.loadPromise;
  }

  async #writeAtomic(snapshot) {
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
    if (Buffer.byteLength(serialized, "utf8") > this.maxBytes) {
      throw new RangeError(`Store content exceeds ${this.maxBytes} bytes`);
    }
    const dir = path.dirname(this.filePath);
    await this.fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tempPath = `${this.filePath}.${randomBytes(8).toString("hex")}.tmp`;
    let handle = null;
    try {
      handle = await this.fs.open(tempPath, "wx", 0o600);
      await handle.writeFile(serialized, "utf8");
      await handle.sync();
      await handle.close();
      handle = null;

      // Best-effort backup of previous good file before atomic replacement.
      try {
        await this.fs.copyFile(this.filePath, this.backupPath);
      } catch (copyError) {
        if (!copyError || copyError.code !== "ENOENT") {
          // Non-fatal; proceed with primary atomic rename.
        }
      }
      await this.fs.rename(tempPath, this.filePath);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await this.fs.unlink(tempPath).catch(() => {});
      throw error;
    }
  }

  async #persist() {
    const snapshot = { ...this.data };
    const next = this.writeQueue.then(() => this.#writeAtomic(snapshot));
    this.writeQueue = next.catch(() => {});
    return next;
  }

  async list(prefix = "") {
    const data = await this.#load();
    return Object.entries(data)
      .filter(([key]) => !prefix || key.startsWith(prefix))
      .map(([, value]) => value);
  }

  async entries(prefix = "") {
    const data = await this.#load();
    return Object.entries(data).filter(([key]) => !prefix || key.startsWith(prefix));
  }

  async get(key) {
    const data = await this.#load();
    return Object.hasOwn(data, key) ? data[key] : null;
  }

  async put(key, value) {
    if (typeof key !== "string" || !key || key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new TypeError("Invalid store key");
    }
    const data = await this.#load();
    data[key] = value;
    await this.#persist();
    return value;
  }

  async remove(key) {
    const data = await this.#load();
    if (!Object.hasOwn(data, key)) return false;
    delete data[key];
    await this.#persist();
    return true;
  }

  async flush() {
    await this.writeQueue;
  }
}

module.exports = { JsonStore, MAX_STORE_BYTES };
