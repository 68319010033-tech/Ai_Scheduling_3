import crypto from 'node:crypto'

/**
 * Encode arbitrary key segments so they are always valid Firebase RTDB keys.
 * RTDB disallows: . # $ [ ] /
 */
export function encodeRtdbKey(key) {
  return Buffer.from(String(key), 'utf8').toString('base64url')
}

function packRecord(record) {
  return {
    id: String(record.id),
    ownerId: record.ownerId ? String(record.ownerId) : null,
    updatedAt: record.updatedAt || new Date().toISOString(),
    payloadJson: JSON.stringify(record),
  }
}

function unpackRecord(raw) {
  if (!raw) return null
  if (typeof raw.payloadJson === 'string') {
    return JSON.parse(raw.payloadJson)
  }
  return structuredClone(raw)
}

export function createMemoryStore() {
  const collections = new Map()

  function getBucket(name) {
    if (!collections.has(name)) {
      collections.set(name, new Map())
    }
    return collections.get(name)
  }

  return {
    adapter: 'memory',

    async get(collection, id) {
      const val = getBucket(collection).get(String(id))
      return val ? structuredClone(val) : null
    },

    async set(collection, id, record) {
      getBucket(collection).set(String(id), structuredClone(record))
      return structuredClone(record)
    },

    async delete(collection, id) {
      getBucket(collection).delete(String(id))
    },

    async list(collection, predicate = null) {
      const items = []
      for (const value of getBucket(collection).values()) {
        if (!predicate || predicate(value)) {
          items.push(structuredClone(value))
        }
      }
      return items
    },

    async getIndex(indexName, key) {
      const val = getBucket(`__idx_${indexName}`).get(String(key))
      return val ?? null
    },

    async setIndex(indexName, key, value) {
      getBucket(`__idx_${indexName}`).set(String(key), value)
    },

    async deleteIndex(indexName, key) {
      getBucket(`__idx_${indexName}`).delete(String(key))
    },
  }
}

export function createFirebaseStore(db) {
  if (!db) {
    throw new Error('Firebase Database instance is required for Firebase store')
  }

  return {
    adapter: 'firebase',

    async get(collection, id) {
      const snap = await db.ref(`${collection}/${encodeRtdbKey(id)}`).get()
      if (!snap.exists()) return null
      return unpackRecord(snap.val())
    },

    async set(collection, id, record) {
      const packed = packRecord({ ...record, id: String(id) })
      await db.ref(`${collection}/${encodeRtdbKey(id)}`).set(packed)
      return structuredClone(record)
    },

    async delete(collection, id) {
      await db.ref(`${collection}/${encodeRtdbKey(id)}`).remove()
    },

    async list(collection, predicate = null) {
      const snap = await db.ref(collection).get()
      if (!snap.exists()) return []
      const rawMap = snap.val() || {}
      const items = []
      for (const raw of Object.values(rawMap)) {
        const record = unpackRecord(raw)
        if (record && (!predicate || predicate(record))) {
          items.push(record)
        }
      }
      return items
    },

    async getIndex(indexName, key) {
      const snap = await db.ref(`indexes/${indexName}/${encodeRtdbKey(key)}`).get()
      return snap.exists() ? snap.val() : null
    },

    async setIndex(indexName, key, value) {
      await db.ref(`indexes/${indexName}/${encodeRtdbKey(key)}`).set(value)
    },

    async deleteIndex(indexName, key) {
      await db.ref(`indexes/${indexName}/${encodeRtdbKey(key)}`).remove()
    },
  }
}

export function createStore(config, firebaseState) {
  if (config.dbAdapter === 'firebase') {
    return createFirebaseStore(firebaseState.db)
  }
  return createMemoryStore()
}

export function newId(prefix = '') {
  const uid = crypto.randomUUID()
  return prefix ? `${prefix}_${uid.replace(/-/g, '').slice(0, 16)}` : uid
}
