/** Data model shared by the web app and Cloud Functions. See docs/DATA_MODEL.md. */

import type { Audience } from './files'

/** Structural timestamp: satisfied by both the web and Admin SDK Timestamp classes. */
export interface Ts { toMillis(): number; toDate(): Date }

export type Role = 'manager' | 'supervisor' | 'closer' | 'employee'
/** What people see. The stored role names stay as they are, so permissions and old records are unaffected. */
export const ROLE_LABEL: Record<Role, string> = { manager: 'Cafe Manager', supervisor: 'Bookstore Manager', closer: 'Closer', employee: 'Employee' }
export const ROLES: Role[] = ['manager', 'supervisor', 'closer', 'employee']

export interface StaffUser { email: string; name: string; role: Role; active: boolean; createdAt?: Ts }
export interface Invite { email: string; name: string; role: Role; status: 'pending' | 'accepted' | 'revoked'; /** The sign-in account prepared for this person. */ uid?: string; createdAt?: Ts }

/** 0 = Sunday … 6 = Saturday */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6
export interface DayHours { closed: boolean; open: string; close: string }
export interface Closure { type: 'closed' | 'adjusted'; close?: string; note?: string }

export interface ShopSettings {
  name: string
  timezone: string
  /** Before this local hour, activity belongs to the previous business date. */
  dayRolloverHour: number
  /** Missed-closing alerts stay off until a manager confirms real hours. */
  hoursConfirmed: boolean
  hours: Record<string, DayHours>
  closingGraceMinutes: number
  closures: Record<string, Closure>
  /** Business date from which a missing checklist counts. Set when hours are confirmed. */
  alertsFrom: string | null
}

export interface ApprovalTier { upToCents: number | null; approvals: number }
export interface PurchasingSettings {
  weekStartsOn: Weekday
  approvalTiers: ApprovalTier[]
  approvalBasis: 'supplier' | 'combined'
  approvalPolicyConfirmed: boolean
  staleAfterDays: number
  worksheetReminder: { enabled: boolean; day: Weekday; time: string }
}

export type OrderMethod = 'website' | 'text' | 'other'
export interface Supplier {
  name: string
  description: string
  contactName: string
  phone: string
  email: string
  website: string
  orderMethod: OrderMethod
  orderDay: Weekday
  /** Local times, HH:mm. The overdue alert always fires at the deadline. */
  deadline: string
  reminderTimes: string[]
  remindersEnabled: boolean
  deliverySchedule: string
  messageGreeting: string
  messageClosing: string
  poRequired: boolean
  instructions: string
  sortOrder: number
  active: boolean
}

/** Readable by every active employee, so it must never hold prices or private notes. */
export interface Product {
  name: string
  supplierId: string
  code: string
  category: string
  location: string
  unit: string
  purchaseUnit: string
  /** How many `unit`s arrive in one `purchaseUnit`. */
  unitsPerPurchase: number
  /** null means never counted, which is different from zero. */
  qty: number | null
  par: number | null
  min: number | null
  countOrder: number
  lastCountedAt: Ts | null
  lastCountedByName: string | null
  qtyChangedAt: Ts | null
  lastChangeType: MovementType | null
  active: boolean
  demo: boolean
}

/** Financial half of a product (same document id). Managers and supervisors only. */
export interface ProductPurchasing {
  supplierId: string
  /** Price per purchase unit in ten-thousandths of a dollar. null means unknown. */
  priceE4: number | null
  standardQty: number | null
  /** Pre-included on every new weekly worksheet. */
  weekly: boolean
  notes: string
  demo: boolean
}

export type MovementType = 'count' | 'adjustment' | 'delivery'
export interface StockMovement {
  productId: string; productName: string; supplierId: string; unit: string
  type: MovementType
  /** null stays null when a delivery arrives for something never counted. */
  before: number | null; after: number | null; delta: number | null
  at: Ts; byUid: string; byName: string; refId: string | null; note: string; demo?: boolean
}

export interface CountEntry {
  qty: number | null
  skipped: boolean
  /** Device clock (ms). Lets a late sync be reconciled with a delivery. */
  at: number
  /** Quantity on record when this was entered. */
  base: number | null
}
export interface InventoryCount {
  status: 'open' | 'submitted' | 'discarded'
  title: string
  scope: 'full' | 'partial'
  productIds: string[]
  entries: Record<string, CountEntry>
  startedBy: string; startedByName: string; startedAt: Ts
  submittedAt?: Ts; submittedByName?: string
  results?: { name: string; unit: string; before: number | null; after: number }[]
  conflicts?: string[]
}

export type ReportStatus = 'open' | 'acknowledged' | 'resolved' | 'dismissed'
export interface LowStockReport {
  productId: string | null
  productName: string
  supplierId: string | null
  level: 'low' | 'out'
  estimate: string
  notes: string
  byUid: string; byName: string; createdAt: Ts
  status: ReportStatus
  handledByName?: string; handledAt?: Ts; taskId?: string
}

export const WEEK_STATUSES = ['draft', 'ready', 'shared', 'submitted', 'awaiting', 'approved', 'po_received', 'completed'] as const
export type WeekStatus = (typeof WEEK_STATUSES)[number]
export const WEEK_STATUS_LABEL: Record<WeekStatus, string> = {
  draft: 'Draft', ready: 'Ready for Bookstore Manager', shared: 'Shared with Bookstore Manager', submitted: 'Submitted to accounting',
  awaiting: 'Awaiting approval', approved: 'Approved', po_received: 'PO numbers received', completed: 'Completed',
}
/** Lines can change only before the worksheet goes to accounting. */
export const EDITABLE_WEEK_STATUSES: WeekStatus[] = ['draft', 'ready', 'shared']

export interface WorksheetLine {
  productId: string | null
  supplierId: string
  name: string
  code: string
  unit: string
  priceE4: number | null
  standardQty: number | null
  qty: number | null
  included: boolean
  notes: string
  sort: number
}
export interface Week {
  weekStart: string
  status: WeekStatus
  lines: Record<string, WorksheetLine>
  notes: string
  /** Number of the newest immutable revision, 0 before the first. */
  revision: number
  submittedRevision: number | null
  createdAt: Ts
  updatedAt?: Ts
}
export interface WeekRevision {
  number: number
  kind: 'shared' | 'submitted'
  weekStart: string
  lines: Record<string, WorksheetLine>
  suppliers: { id: string; name: string; subtotalCents: number }[]
  totalCents: number
  approvals: { label: string; cents: number; approvals: number }[]
  notes: string
  at: Ts; byName: string
}

export interface OrderLine {
  productId: string | null
  name: string; code: string; unit: string
  unitsPerPurchase: number
  qty: number | null
  priceE4: number | null
  sort: number
}
/** Stored status. "Awaiting PO", "Ready to order" and "Overdue" are derived in orders.ts. */
export type OrderStatus = 'open' | 'ordered' | 'partial' | 'received' | 'skipped'
export interface SupplierOrder {
  weekStart: string
  supplierId: string
  supplierName: string
  status: OrderStatus
  poNumber: string
  poRequired: boolean
  poByName?: string; poAt?: Ts
  orderDate: string
  deadline: string
  lines: Record<string, OrderLine>
  linesFrom: 'none' | 'plan' | 'edited'
  notes: string
  orderedAt?: Ts; orderedByName?: string; estimatedCents?: number
  skippedReason?: string
  received: Record<string, number>
  receiptCount: number
  receivedAt?: Ts
}
export interface Delivery {
  orderId: string; supplierId: string; supplierName: string
  lines: { lineId: string; productId: string | null; name: string; unit: string; qty: number }[]
  at: Ts; byUid: string; byName: string; note: string
}

export interface AuditEntry {
  scope: 'purchasing' | 'admin' | 'closing'
  type: string
  summary: string
  weekStart?: string; orderId?: string; date?: string
  before?: string; after?: string
  at: Ts; byUid: string; byName: string
}

export interface Recurrence { every: 'day' | 'week' | 'month'; interval: number; /** Day of month a monthly task aims for. */ anchorDay?: number }
export interface Task {
  ownerUid: string
  sharedWith: string[]
  title: string
  description: string
  notes: string
  /** Local date, or null when unscheduled. */
  due: string | null
  someday: boolean
  remindAt: Ts | null
  reminderSent: boolean
  priority: 'normal' | 'high'
  category: string
  recurrence: Recurrence | null
  status: 'open' | 'done' | 'archived'
  createdAt: Ts
  completedAt: Ts | null
  source: { type: 'closing' | 'report'; id: string } | null
}
export const TASK_CATEGORIES = ['Maintenance', 'Administration', 'Employees', 'Ordering', 'Cleaning', 'Scheduling', 'Miscellaneous']

/** A color a manager puts on a task so closers notice it. */
export const HIGHLIGHTS = ['red', 'yellow', 'green', 'blue'] as const
export type Highlight = (typeof HIGHLIGHTS)[number]
export interface TemplateCategory { id: string; name: string }
export interface TemplateItem { id: string; categoryId: string; title: string; instructions: string; /** Empty means every day. */ days: number[]; /** 1 to 12. Missing or empty means all year. */ months?: number[]; highlight?: Highlight | null; active: boolean }
export interface ChecklistTemplate { name: string; version: number; categories: TemplateCategory[]; items: TemplateItem[]; demo: boolean; updatedAt?: Ts }

export interface ClosingItem { title: string; category: string; instructions: string; highlight?: Highlight | null; sort: number }
export interface ItemProgress { state: 'todo' | 'done' | 'unable'; note: string; at: Ts | null; deviceAt: number; byUid: string }
export interface Closing {
  date: string
  closerUid: string; closerName: string; closerEmail: string
  status: 'in_progress' | 'submitted'
  templateVersion: number
  sampleTemplate: boolean
  items: Record<string, ClosingItem>
  startedAt: Ts
  closingNotes: string
  /** Sent to managers with Notify Manager while the close was in progress. */
  messages?: { id: string; text: string; at: number }[]
  submittedAt?: Ts
  /** Frozen at sign-off. */
  progress?: Record<string, ItemProgress>
  doneCount?: number; unableCount?: number; totalCount?: number
  instructions?: { id: string; text: string; ackedAt: Ts | null }[]
  notesHandled: boolean
  reassignments?: { from: string; to: string; at: number; by: string }[]
}
export interface ClosingDay { date: string; closerUid: string; closerName: string; status: 'in_progress' | 'submitted' }

export type InstructionMode = 'once' | 'until_ack' | 'until_date' | 'recurring' | 'permanent'
export interface Instruction {
  text: string
  audience: 'all' | 'user'
  targetUid: string | null
  targetName: string | null
  mode: InstructionMode
  /** The one night for `once`, or the last night for `until_date`. */
  date: string | null
  weekdays: number[]
  active: boolean
  createdAt: Ts; byName: string
}
export interface InstructionAck { instructionId: string; uid: string; name: string; date: string; ackedAt: Ts }

/** A reference page. Photos live in `files/{id}/photos/{photoId}` as { data: bytes }. */
export interface ShopFile {
  title: string; section: string; body: string
  audience: Audience
  /** Derived from `audience` and `active` with readersOf(). Security rules check this. */
  readers: Role[]
  photos: string[]
  active: boolean
  updatedAt: Ts; updatedByName: string
}

export const TRAINING_LEVELS = ['Not introduced', 'Demonstrated', 'Practiced with assistance', 'Independently verified'] as const
export interface TrainingProgress { level: number; verifiedOn: string | null; verifiedBy: string; note: string; needsPractice: boolean }
export interface TrainingRecord {
  employeeName: string
  startDate: string
  trainer: string
  templateName: string
  /** Snapshot: later template edits never touch an existing record. */
  categories: TemplateCategory[]
  items: { id: string; categoryId: string; title: string; instructions: string }[]
  progress: Record<string, TrainingProgress>
  notes: string
  practiceAreas: string
  nextDate: string | null
  nextNote: string
  status: 'active' | 'completed' | 'archived'
  completedAt: Ts | null
  createdAt: Ts
  demo: boolean
}

export const NOTIFICATION_CATEGORIES = {
  worksheet: 'Weekly accounting worksheet', ordering: 'Supplier ordering reminders', po: 'Missing PO numbers',
  overdue: 'Overdue orders', lowstock: 'Low-stock reports', closing_start: 'Closer starts the close', closing: 'Closer finishes the close',
  closer_message: 'Notes and messages from the closer',
  missed_closing: 'Missing closing checklist', instruction: 'Manager instructions', task: 'My task reminders',
  training: 'Employee training reminders', test: 'Test notifications',
} as const
export type NotificationCategory = keyof typeof NOTIFICATION_CATEGORIES
export interface AppNotification {
  uid: string; category: NotificationCategory; title: string; body: string; link: string
  createdAt: Ts; readAt: Ts | null
  /** Hidden rather than erased: the record is what stops a reminder from being sent twice. */
  deletedAt?: Ts | null
  push: 'sent' | 'none' | 'off' | 'failed' | 'pending'
}
export interface UserPrefs { pushOff: NotificationCategory[]; showDetails: boolean; taskCategories: string[] }
