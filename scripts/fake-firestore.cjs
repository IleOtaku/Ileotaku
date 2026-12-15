"use strict";
/**
 * Deterministic in-memory stand-in for the firebase-admin Firestore surface the money code uses:
 * doc/collection refs, get/set(merge)/update/create (with ALREADY_EXISTS), batches (atomic),
 * serialized transactions (reads before writes, atomic commit), equality/range/`in` queries,
 * orderBy/limit, count(), collectionGroup(), getAll(), and FieldValue sentinels
 * (increment, delete, arrayUnion, arrayRemove, serverTimestamp). Not a full emulator — just enough to run the
 * real ledger/payout/pool modules and check their money invariants.
 */
const { randomUUID } = require("node:crypto");

const SENTINEL = Symbol("fieldValue");
const FieldValue = {
  increment: (n) => ({ [SENTINEL]: "increment", n }),
  delete: () => ({ [SENTINEL]: "delete" }),
  arrayUnion: (...items) => ({ [SENTINEL]: "arrayUnion", items }),
  arrayRemove: (...items) => ({ [SENTINEL]: "arrayRemove", items }),
  serverTimestamp: () => ({ [SENTINEL]: "serverTimestamp" }),
};

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function applyFields(prev, data, merge) {
  const out = merge ? { ...(prev ?? {}) } : {};
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && value[SENTINEL]) {
      const kind = value[SENTINEL];
      if (kind === "delete") delete out[key];
      else if (kind === "increment") out[key] = (typeof out[key] === "number" ? out[key] : 0) + value.n;
      else if (kind === "arrayUnion") {
        const arr = Array.isArray(out[key]) ? [...out[key]] : [];
        for (const item of value.items) if (!arr.some((x) => JSON.stringify(x) === JSON.stringify(item))) arr.push(clone(item));
        out[key] = arr;
      } else if (kind === "arrayRemove") {
        const drop = new Set(value.items.map((x) => JSON.stringify(x)));
        out[key] = (Array.isArray(out[key]) ? out[key] : []).filter((x) => !drop.has(JSON.stringify(x)));
      } else if (kind === "serverTimestamp") out[key] = new Date().toISOString();
    } else if (merge && value && typeof value === "object" && !Array.isArray(value)) {
      // Like Firestore, set(..., { merge: true }) merges nested maps field by field.
      const prevChild = out[key] && typeof out[key] === "object" && !Array.isArray(out[key]) ? out[key] : {};
      out[key] = applyFields(prevChild, value, true);
    } else {
      out[key] = clone(value);
    }
  }
  return out;
}

/** update() treats "a.b" as a nested field path, like Firestore. */
function expandDotted(data) {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (!key.includes(".")) { out[key] = value; continue; }
    const parts = key.split(".");
    let node = out;
    for (const part of parts.slice(0, -1)) node = node[part] = node[part] && typeof node[part] === "object" && !node[part][SENTINEL] ? node[part] : {};
    node[parts.at(-1)] = value;
  }
  return out;
}

function alreadyExists(path) {
  const e = new Error("6 ALREADY_EXISTS: Document already exists: " + path);
  e.code = 6;
  return e;
}
function notFound(path) {
  const e = new Error("5 NOT_FOUND: No document to update: " + path);
  e.code = 5;
  return e;
}

function createFakeFirestore(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, clone(v)]));
  let queue = Promise.resolve();
  const stats = { transactions: 0, batches: 0 };

  function snapshot(path) {
    const data = store.get(path);
    const id = path.split("/").pop();
    return { id, ref: docRef(path), exists: data !== undefined, data: () => clone(data), get: (field) => clone(data?.[field]) };
  }

  function applyWrite(w) {
    const prev = store.get(w.path);
    if (w.op === "create") {
      if (prev !== undefined) throw alreadyExists(w.path);
      store.set(w.path, applyFields(undefined, w.data, false));
    } else if (w.op === "update") {
      if (prev === undefined) throw notFound(w.path);
      store.set(w.path, applyFields(prev, expandDotted(w.data), true));
    } else if (w.op === "set") {
      store.set(w.path, applyFields(prev, w.data, !!w.merge));
    } else if (w.op === "delete") {
      store.delete(w.path);
    }
  }

  /** Validate every write against the current store, then apply all of them (atomic). */
  function commit(writes) {
    const staged = new Map();
    for (const w of writes) {
      const exists = staged.has(w.path) ? staged.get(w.path) : store.has(w.path);
      if (w.op === "create" && exists) throw alreadyExists(w.path);
      if (w.op === "update" && !exists) throw notFound(w.path);
      staged.set(w.path, w.op !== "delete");
    }
    for (const w of writes) applyWrite(w);
  }

  function docRef(path) {
    const parts = path.split("/");
    return {
      id: parts[parts.length - 1],
      path,
      parent: { id: parts[parts.length - 2], parent: parts.length > 2 ? docRef(parts.slice(0, -2).join("/")) : null },
      collection: (name) => collectionRef(path + "/" + name),
      get: async () => snapshot(path),
      set: async (data, opts) => commit([{ op: "set", path, data, merge: opts?.merge }]),
      update: async (data) => commit([{ op: "update", path, data }]),
      create: async (data) => commit([{ op: "create", path, data }]),
      delete: async () => commit([{ op: "delete", path }]),
    };
  }

  function matches(data, filters) {
    return filters.every(([field, op, value]) => {
      const v = data[field];
      switch (op) {
        case "==": return v === value;
        case "!=": return v !== value;
        case ">": return v > value;
        case ">=": return v >= value;
        case "<": return v < value;
        case "<=": return v <= value;
        case "in": return value.includes(v);
        case "array-contains": return Array.isArray(v) && v.includes(value);
        default: throw new Error("Unsupported op " + op);
      }
    });
  }

  function query(selector, filters = [], order = null, max = Infinity) {
    const run = () => {
      let paths = [...store.keys()].filter(selector).filter((p) => matches(store.get(p), filters));
      if (order) {
        const [field, dir] = order;
        paths.sort((a, b) => {
          const x = store.get(a)[field], y = store.get(b)[field];
          const c = x < y ? -1 : x > y ? 1 : 0;
          return dir === "desc" ? -c : c;
        });
      }
      paths = paths.slice(0, max);
      const docs = paths.map(snapshot);
      return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
    };
    return {
      where: (field, op, value) => query(selector, [...filters, [field, op, value]], order, max),
      orderBy: (field, dir = "asc") => query(selector, filters, [field, dir], max),
      limit: (n) => query(selector, filters, order, n),
      get: async () => run(),
      count: () => ({ get: async () => { const r = run(); return { data: () => ({ count: r.size }) }; } }),
      // Field masks aren't modelled: select() returns whole documents, which is a superset.
      select: () => query(selector, filters, order, max),
      stream: () => ({ async *[Symbol.asyncIterator]() { for (const d of run().docs) yield d; } }),
      _run: run,
    };
  }

  function collectionRef(path) {
    const depth = path.split("/").length + 1;
    const q = query((p) => p.startsWith(path + "/") && p.split("/").length === depth);
    return {
      ...q,
      id: path.split("/").pop(),
      path,
      doc: (id) => docRef(path + "/" + (id ?? randomUUID().replace(/-/g, "").slice(0, 20))),
      add: async (data) => { const ref = docRef(path + "/" + randomUUID().replace(/-/g, "").slice(0, 20)); await ref.create(data); return ref; },
    };
  }

  const db = {
    collection: (name) => collectionRef(name),
    collectionGroup: (name) => query((p) => { const parts = p.split("/"); return parts.length >= 2 && parts[parts.length - 2] === name; }),
    getAll: async (...refs) => refs.map((r) => snapshot(r.path)),
    /** Deletes a document (or collection) and everything nested under it. */
    recursiveDelete: async (ref) => {
      for (const p of [...store.keys()]) if (p === ref.path || p.startsWith(ref.path + "/")) store.delete(p);
    },
    batch() {
      const writes = [];
      return {
        set(ref, data, opts) { writes.push({ op: "set", path: ref.path, data, merge: opts?.merge }); return this; },
        update(ref, data) { writes.push({ op: "update", path: ref.path, data }); return this; },
        create(ref, data) { writes.push({ op: "create", path: ref.path, data }); return this; },
        delete(ref) { writes.push({ op: "delete", path: ref.path }); return this; },
        async commit() { stats.batches++; commit(writes); },
      };
    },
    runTransaction(work) {
      const run = async () => {
        stats.transactions++;
        const writes = [];
        let wrote = false;
        const tx = {
          async get(target) {
            if (wrote) throw new Error("Firestore transactions require all reads to be executed before all writes.");
            return target._run ? target._run() : snapshot(target.path);
          },
          set(ref, data, opts) { wrote = true; writes.push({ op: "set", path: ref.path, data, merge: opts?.merge }); return tx; },
          update(ref, data) { wrote = true; writes.push({ op: "update", path: ref.path, data }); return tx; },
          create(ref, data) { wrote = true; writes.push({ op: "create", path: ref.path, data }); return tx; },
          delete(ref) { wrote = true; writes.push({ op: "delete", path: ref.path }); return tx; },
        };
        const result = await work(tx);
        commit(writes);
        return result;
      };
      const result = queue.then(run);
      queue = result.catch(() => {});
      return result;
    },
  };

  return {
    db,
    FieldValue,
    store,
    stats,
    get: (path) => clone(store.get(path)),
    put: (path, data) => store.set(path, clone(data)),
    paths: (prefix) => [...store.keys()].filter((p) => p.startsWith(prefix)).sort(),
  };
}

module.exports = { createFakeFirestore, FieldValue };
