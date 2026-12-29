/**
 * backend/tests/memoryDb.js
 * -------------------------
 * Lightweight isolated in-memory MongoDB-compatible test double so Node tests
 * exercise every Express route, session cookie, CSRF token, RBAC rule, Gemma 4
 * guard, and citizen verification flow without touching real MongoDB Atlas data.
 */
import { ObjectId } from 'mongodb';

function clone(val) {
  if (val instanceof ObjectId) return new ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(clone);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = clone(v);
    return out;
  }
  return val;
}

function valuesEqual(a, b) {
  if (a instanceof ObjectId && b instanceof ObjectId) return a.toString() === b.toString();
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function matchCond(val, cond) {
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof ObjectId)) {
    for (const [op, target] of Object.entries(cond)) {
      if (op === '$in') {
        if (!target.some((item) => valuesEqual(val, item))) return false;
      } else if (op === '$gte') {
        if (val == null || val < target) return false;
      } else if (op === '$lte') {
        if (val == null || val > target) return false;
      } else if (op === '$gt') {
        if (val == null) return false;
        const a = val instanceof Date ? val.getTime() : val;
        const b = target instanceof Date ? target.getTime() : target;
        if (!(a > b)) return false;
      } else if (op === '$regex') {
        const flags = cond.$options || '';
        const re = new RegExp(target, flags);
        if (val == null || !re.test(String(val))) return false;
      } else if (op === '$options') {
        continue;
      }
    }
    return true;
  }
  return valuesEqual(val, cond);
}

function matches(doc, query = {}) {
  for (const [key, cond] of Object.entries(query)) {
    if (key === '$or') {
      if (!cond.some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (!matchCond(doc[key], cond)) return false;
  }
  return true;
}

function project(doc, opts = {}) {
  const proj = opts?.projection;
  const copy = clone(doc);
  if (!proj) return copy;
  const include = Object.entries(proj).filter(([, v]) => v === 1).map(([k]) => k);
  const exclude = Object.entries(proj).filter(([, v]) => v === 0).map(([k]) => k);
  if (include.length > 0) {
    const out = { _id: copy._id };
    for (const k of include) {
      if (k in copy) out[k] = copy[k];
    }
    return out;
  }
  for (const k of exclude) delete copy[k];
  return copy;
}

class MemoryCursor {
  constructor(docs) {
    this.docs = docs;
  }
  sort(spec) {
    const [[field, dir]] = Object.entries(spec);
    this.docs.sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const at = av instanceof Date ? av.getTime() : av;
      const bt = bv instanceof Date ? bv.getTime() : bv;
      if (at < bt) return dir < 0 ? 1 : -1;
      if (at > bt) return dir < 0 ? -1 : 1;
      return 0;
    });
    return this;
  }
  skip(n) {
    this.docs = this.docs.slice(n);
    return this;
  }
  limit(n) {
    this.docs = this.docs.slice(0, n);
    return this;
  }
  async toArray() {
    return this.docs;
  }
}

class MemoryCollection {
  constructor(uniqueFields = []) {
    this.docs = [];
    this.uniqueFields = uniqueFields;
  }
  _assertUnique(doc, ignoreId = null) {
    for (const field of this.uniqueFields) {
      if (doc[field] == null) continue;
      for (const existing of this.docs) {
        if (ignoreId != null && valuesEqual(existing._id, ignoreId)) continue;
        if (valuesEqual(existing[field], doc[field])) {
          const err = new Error(`Duplicate key on ${field}`);
          err.code = 11000;
          throw err;
        }
      }
    }
  }
  async insertOne(doc) {
    const stored = clone(doc);
    if (!stored._id) stored._id = new ObjectId();
    this._assertUnique(stored);
    this.docs.push(stored);
    return { insertedId: clone(stored._id) };
  }
  async findOne(query = {}, opts = {}) {
    const found = this.docs.find((d) => matches(d, query));
    return found ? project(found, opts) : null;
  }
  find(query = {}, opts = {}) {
    return new MemoryCursor(this.docs.filter((d) => matches(d, query)).map((d) => project(d, opts)));
  }
  async countDocuments(query = {}) {
    return this.docs.filter((d) => matches(d, query)).length;
  }
  async updateOne(query, update, opts = {}) {
    const doc = this.docs.find((d) => matches(d, query));
    if (doc) {
      if (update.$set) {
        const candidate = clone(doc);
        Object.assign(candidate, clone(update.$set));
        this._assertUnique(candidate, doc._id);
        Object.assign(doc, clone(update.$set));
      }
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (opts.upsert) {
      const created = {};
      for (const [k, v] of Object.entries(query)) {
        if (!v || typeof v !== 'object' || v instanceof ObjectId) created[k] = clone(v);
      }
      if (update.$setOnInsert) Object.assign(created, clone(update.$setOnInsert));
      if (update.$set) Object.assign(created, clone(update.$set));
      if (!created._id) created._id = new ObjectId();
      this.docs.push(created);
      return { matchedCount: 0, modifiedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  }
  async updateMany(query, update) {
    let count = 0;
    for (const doc of this.docs) {
      if (matches(doc, query)) {
        if (update.$set) Object.assign(doc, clone(update.$set));
        count += 1;
      }
    }
    return { matchedCount: count, modifiedCount: count };
  }
  async deleteOne(query) {
    const idx = this.docs.findIndex((d) => matches(d, query));
    if (idx === -1) return { deletedCount: 0 };
    this.docs.splice(idx, 1);
    return { deletedCount: 1 };
  }
  async deleteMany(query) {
    const before = this.docs.length;
    this.docs = this.docs.filter((d) => !matches(d, query));
    return { deletedCount: before - this.docs.length };
  }
  async createIndex() {
    return 'ok';
  }
}

export function createMemoryDb() {
  const cols = new Map([
    ['users', new MemoryCollection(['email'])],
    ['complaints', new MemoryCollection(['complaint_id'])],
    ['departments', new MemoryCollection(['code', 'name'])],
    ['complaint_updates', new MemoryCollection()],
    ['password_resets', new MemoryCollection(['token_hash'])],
    ['email_verifications', new MemoryCollection(['token_hash'])],
    ['notifications', new MemoryCollection()],
    ['sessions', new MemoryCollection(['_id'])],
    ['news_articles', new MemoryCollection()],
    ['public_reports', new MemoryCollection()],
  ]);
  return {
    collection(name) {
      if (!cols.has(name)) cols.set(name, new MemoryCollection());
      return cols.get(name);
    },
    async command() {
      return { ok: 1 };
    },
  };
}
