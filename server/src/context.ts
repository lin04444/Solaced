import crypto from 'node:crypto'
import type { Config } from './config.js'
import type { Db } from './db.js'

export interface Ctx {
  db: Db
  config: Config
  log: (line: string) => void
  now: () => number
}

export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(12).toString('base64url')}`
export const randomToken = (prefix: string) => `${prefix}_${crypto.randomBytes(32).toString('base64url')}`
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
