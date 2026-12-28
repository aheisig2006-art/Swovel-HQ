import type { Role } from '../../shared/types'
import { createStore } from './store'

/**
 * Lets a manager see the app as another role. Held in memory only, so a reload always returns to normal.
 * While it is on, lib/write.ts drops database writes and lib/data.ts refuses server actions.
 */
export type PreviewRole = Exclude<Role, 'manager'>
export const preview = createStore<PreviewRole | null>(null)
export const PREVIEW_BLOCKED = 'This is a preview, so nothing was saved or sent.'
