import express from 'express'
import { MANDATORY_RULES, OPTIONAL_RULES } from '../lib/rulesCatalog.js'

export function createRulesRouter() {
  const router = express.Router()

  router.get('/', (_req, res) => {
    res.json({
      briefCode: 'AI60-03',
      mandatory: MANDATORY_RULES,
      optional: OPTIONAL_RULES,
      rules: [...MANDATORY_RULES, ...OPTIONAL_RULES],
    })
  })

  return router
}
