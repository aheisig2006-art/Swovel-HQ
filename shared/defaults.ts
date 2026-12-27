import type { PurchasingSettings, ShopSettings, Supplier, UserPrefs } from './types'

export const DEFAULT_SHOP: ShopSettings = {
  name: 'Swovel', timezone: 'America/Los_Angeles', dayRolloverHour: 4,
  hoursConfirmed: false, // Real hours were never supplied, so nothing may rely on these.
  hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { closed: false, open: '', close: '' }])),
  closingGraceMinutes: 90, closures: {}, alertsFrom: null,
}
export const DEFAULT_PURCHASING: PurchasingSettings = {
  weekStartsOn: 1,
  approvalTiers: [{ upToCents: 50_000, approvals: 1 }, { upToCents: 100_000, approvals: 2 }, { upToCents: null, approvals: 3 }],
  approvalBasis: 'supplier', approvalPolicyConfirmed: false, staleAfterDays: 7,
  worksheetReminder: { enabled: true, day: 1, time: '09:00' },
}
const supplier = (s: Partial<Supplier>): Supplier => ({
  name: '', description: '', contactName: '', phone: '', email: '', website: '', orderMethod: 'text', orderDay: 1, deadline: '12:00',
  reminderTimes: ['09:00', '11:00', '11:45'], remindersEnabled: true, deliverySchedule: '', messageGreeting: "Hi! Here is this week's order for Swovel.",
  messageClosing: 'Thank you!', poRequired: true, instructions: '', sortOrder: 0, active: true, ...s,
})
export const newSupplier = supplier
export const INITIAL_SUPPLIERS: Record<string, Supplier> = {
  'half-mile': supplier({ name: 'Half Mile', description: 'Coffee', orderMethod: 'website', orderDay: 3, sortOrder: 0 }),
  insight: supplier({ name: 'Insight', description: 'Paper goods and related products', orderDay: 4, sortOrder: 1 }),
  urm: supplier({ name: 'URM', description: 'Food, milk, tea and related products', orderDay: 5, sortOrder: 2 }),
}
export const DEFAULT_PREFS: UserPrefs = { pushOff: [], showDetails: false, taskCategories: [] }
