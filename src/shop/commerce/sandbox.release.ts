// Release builds use this instead of sandbox.ts (see vite.config.ts): the
// development sandbox does not exist there at all.
import type { Edition } from '../model'
import { unavailableClient, type CommerceClient } from './client'

export const sandboxAllowed = (): boolean => false
export const sandboxActive = (): boolean => false
export function sandboxEdition(): Edition { throw new Error('The sandbox exists only in development builds.') }
export const sandboxClient: CommerceClient = unavailableClient
export function simulateNext(_o: 'pay' | 'fail') { /* no sandbox in release builds */ }
