"use strict";

const { randomBytes } = require("node:crypto");
const { OPERATION_LIMITS } = require("../../shared/operation-contracts");

/**
 * Single unified single-use expiring token registry shared across ALL
 * proposal workflows (project edits, stage, provision, install, reset, multisig commit)
 * and native file/directory selection tokens.
 */
class ProposalRegistry {
  constructor({ now = Date.now, defaultTtlMs = OPERATION_LIMITS.MAX_PROPOSAL_AGE_MS } = {}) {
    this.now = now;
    this.defaultTtlMs = defaultTtlMs;
    this.entries = new Map();
  }

  #prune() {
    const current = this.now();
    for (const [token, record] of this.entries.entries()) {
      if (record.expiresAt <= current) this.entries.delete(token);
    }
  }

  issue(payload, options = {}) {
    this.#prune();
    const token = randomBytes(24).toString("base64url");
    const kind = options.kind || (payload && payload.type) || "generic";
    const expiresAt = Number.isSafeInteger(options.expiresAt)
      ? options.expiresAt
      : this.now() + this.defaultTtlMs;
    this.entries.set(token, {
      token,
      kind,
      payload,
      singleUse: options.singleUse !== false,
      expiresAt,
    });
    return token;
  }

  peek(token) {
    if (typeof token !== "string" || !token) return null;
    this.#prune();
    const record = this.entries.get(token);
    return record ? record.payload : null;
  }

  consume(token, expectedKind = null) {
    if (typeof token !== "string" || !token) {
      throw new Error("Proposal token is required");
    }
    this.#prune();
    const record = this.entries.get(token);
    if (!record) throw new Error("Proposal token is invalid or has expired");
    if (expectedKind && record.kind !== expectedKind) {
      throw new Error(`Proposal token type mismatch (expected ${expectedKind})`);
    }
    if (record.singleUse) this.entries.delete(token);
    return record.payload;
  }

  reject(token) {
    if (typeof token !== "string" || !token) return false;
    this.#prune();
    return this.entries.delete(token);
  }

  invalidateWhere(predicate) {
    let removed = 0;
    for (const [token, record] of this.entries.entries()) {
      if (predicate(record.payload, record.kind)) {
        this.entries.delete(token);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.entries.clear();
  }
}

module.exports = { ProposalRegistry };
