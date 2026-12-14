import express from 'express'
import { MANDATORY_RULES, OPTIONAL_RULES } from '../lib/rulesCatalog.js'
import { CUSTOM_CONSTRAINT_TYPES } from '../lib/customConstraints.js'

export function createRulesRouter() {
  const router = express.Router()

  router.get('/', (_req, res) => {
    res.json({
      briefCode: 'AI60-03',
      mandatory: MANDATORY_RULES,
      optional: OPTIONAL_RULES,
      rules: [...MANDATORY_RULES, ...OPTIONAL_RULES],
      customConstraintTypes: CUSTOM_CONSTRAINT_TYPES,
      seedOptions: {
        defaultSeed: 1,
        minSeed: 0,
        maxSeed: 2147483647,
        supportsRandom: true,
      },
    })
  })

  return router
}
