import fs from 'node:fs'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getDatabase } from 'firebase-admin/database'

let initializedApp = null
let initializedDb = null

export function initFirebase(config) {
  if (config.dbAdapter !== 'firebase') {
    return { enabled: false, db: null }
  }

  if (initializedDb) {
    return { enabled: true, db: initializedDb }
  }

  if (!config.firebaseDatabaseUrl) {
    throw new Error('FIREBASE_DATABASE_URL is required when DB_ADAPTER=firebase')
  }

  let serviceAccount = null
  if (config.firebaseServiceAccountJson) {
    serviceAccount = JSON.parse(config.firebaseServiceAccountJson)
  } else if (fs.existsSync(config.firebaseServiceAccountPath)) {
    const raw = fs.readFileSync(config.firebaseServiceAccountPath, 'utf8')
    serviceAccount = JSON.parse(raw)
  } else {
    throw new Error(
      `Firebase service account file not found at ${config.firebaseServiceAccountPath}`
    )
  }

  const existingApps = getApps()
  initializedApp = existingApps.length
    ? existingApps[0]
    : initializeApp({
        credential: cert(serviceAccount),
        databaseURL: config.firebaseDatabaseUrl,
      })

  initializedDb = getDatabase(initializedApp)
  return { enabled: true, db: initializedDb }
}

export function getFirebaseDb() {
  return initializedDb
}
