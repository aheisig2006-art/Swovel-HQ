import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, ChevronDown, ChevronRight, Loader2, Minus, Plus, X } from 'lucide-react'
import { parseQty } from '../../shared/money'
import { toast } from '../lib/data'

export type Icon = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const VARIANT = {
  primary: 'bg-accent text-bg font-semibold hover:bg-[#bfe2ff]',
  outline: 'border border-accent/50 text-accent hover:bg-accent/10',
  quiet: 'border border-line text-ink hover:border-accent/50',
  ghost: 'text-accent hover:bg-accent/10',
  danger: 'border border-bad/50 text-bad hover:bg-bad/10',
}
type Variant = keyof typeof VARIANT
const base = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-center text-[15px] transition-colors disabled:cursor-not-allowed disabled:opacity-45'

export function Button({ variant = 'quiet', big, busy, icon: I, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; big?: boolean; busy?: boolean; icon?: Icon }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={cx(base, VARIANT[variant], big && 'min-h-14 w-full text-base', className)}>
      {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : I && <I size={18} aria-hidden />}
      {children}
    </button>
  )
}
export function LinkButton({ to, variant = 'quiet', big, icon: I, className, children }: { to: string; variant?: Variant; big?: boolean; icon?: Icon; className?: string; children: ReactNode }) {
  return <Link to={to} className={cx(base, VARIANT[variant], big && 'min-h-14 w-full text-base', className)}>{I && <I size={18} aria-hidden />}{children}</Link>
}
export function IconButton({ label, icon: I, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: Icon }) {
  return <button type="button" aria-label={label} title={label} {...p} className={cx('inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-40', className)}><I size={20} aria-hidden /></button>
}

export function Page({ title, back, sub, actions, children }: { title: string; back?: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} · Swovel HQ` }, [title])
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {back && <Link to={back} aria-label="Back" className="-ml-2 inline-flex size-11 items-center justify-center rounded-xl text-muted hover:text-ink"><ArrowLeft size={22} aria-hidden /></Link>}
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
        </div>
        {actions}
      </header>
      {children}
    </div>
  )
}
export const Card = ({ className, children }: { className?: string; children: ReactNode }) => <section className={cx('rounded-2xl border border-line bg-card p-4', className)}>{children}</section>
export const Label = ({ children, className }: { children: ReactNode; className?: string }) => <h2 className={cx('text-sm font-medium text-muted', className)}>{children}</h2>

export function Section({ title, count, tone, open = true, action, children }: { title: string; count?: number; tone?: Tone; open?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-2xl border border-line bg-card">
      <summary className="flex min-h-12 list-none items-center gap-2 rounded-2xl px-4 py-2">
        <h2 className="flex-1 text-[15px] font-medium">{title}</h2>
        {count != null && count > 0 && <Badge tone={tone ?? 'info'}>{count}</Badge>}
        <ChevronDown size={18} className="text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line/70 px-4 py-3">{children}{action && <div className="mt-3">{action}</div>}</div>
    </details>
  )
}
/** Tappable list row. */
export function Row({ to, onClick, title, sub, right, icon: I, chevron = true }: { to?: string; onClick?: () => void; title: ReactNode; sub?: ReactNode; right?: ReactNode; icon?: Icon; chevron?: boolean }) {
  const inner = <>
    {I && <I size={20} className="shrink-0 text-accent-2" aria-hidden />}
    <span className="min-w-0 flex-1"><span className="block break-words">{title}</span>{sub && <span className="mt-0.5 block text-sm break-words text-muted">{sub}</span>}</span>
    {right}
    {(to || onClick) && chevron && <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />}
  </>
  const cls = 'flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left'
  if (to) return <Link to={to} className={cx(cls, 'transition-colors hover:bg-white/[0.03]')}>{inner}</Link>
  if (onClick) return <button type="button" onClick={onClick} className={cx(cls, 'transition-colors hover:bg-white/[0.03]')}>{inner}</button>
  return <div className={cls}>{inner}</div>
}
export const List = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-card', className)}>{children}</div>

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'mute'
const TONE: Record<Tone, string> = { ok: 'border-ok/40 text-ok', warn: 'border-warn/40 text-warn', bad: 'border-bad/50 text-bad', info: 'border-accent/40 text-accent', mute: 'border-line text-muted' }
export const Badge = ({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) => <span className={cx('inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', TONE[tone])}>{children}</span>
export const DemoBadge = () => <Badge tone="warn">Sample</Badge>

export function Notice({ tone = 'info', title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role={tone === 'bad' ? 'alert' : undefined} className={cx('rounded-2xl border bg-panel p-4 text-[15px]', TONE[tone].split(' ')[0])}>
      {title && <p className={cx('font-medium', TONE[tone].split(' ')[1])}>{title}</p>}
      {children && <div className={cx('text-ink/90', title && 'mt-1')}>{children}</div>}
      {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
    </div>
  )
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line px-6 py-10 text-center"><p className="font-medium">{title}</p>{children && <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{children}</p>}{action && <div className="mt-4 flex justify-center">{action}</div>}</div>
}
export const Loading = ({ label = 'Loading' }: { label?: string }) => <div role="status" className="flex items-center justify-center gap-3 py-16 text-muted"><Loader2 size={20} className="animate-spin" aria-hidden />{label}…</div>
/** Standard loading, error and empty handling for a live query. */
export function Status({ of, empty, children }: { of: { loading: boolean; error: string | null; data?: unknown }; empty?: ReactNode; children: ReactNode }) {
  if (of.error) return <Notice tone="bad" title="Could not load this">{of.error}</Notice>
  if (of.loading) return <Loading />
  if (empty && (of.data == null || (Array.isArray(of.data) && !of.data.length))) return <>{empty}</>
  return <>{children}</>
}

// ---- Form controls ----
const field = 'w-full rounded-xl border border-line bg-panel px-3.5 text-ink transition-colors hover:border-accent/40 disabled:opacity-60'
export function Field({ label, hint, children, id }: { label: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm text-muted">{label}</label>{children}{hint && <p className="text-xs leading-relaxed text-muted">{hint}</p>}</div>
}
export function TextField({ label, hint, value, onChange, multiline, ...p }: { label: string; hint?: ReactNode; value: string; onChange: (v: string) => void; multiline?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const id = useId()
  return <Field label={label} hint={hint} id={id}>{multiline
    ? <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={3} maxLength={p.maxLength ?? 5000} placeholder={p.placeholder} className={cx(field, 'min-h-24 py-2.5')} />
    : <input id={id} value={value} onChange={(e) => onChange(e.target.value)} {...p} className={cx(field, 'min-h-12')} />}</Field>
}
export function SelectField<T extends string | number>({ label, hint, value, onChange, options }: { label: string; hint?: ReactNode; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  const id = useId()
  return <Field label={label} hint={hint} id={id}><select id={id} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)} className={cx(field, 'min-h-12')}>{options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}</select></Field>
}
export function Toggle({ label, sub, checked, onChange, disabled }: { label: string; sub?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center gap-3 py-1.5">
      <span className="flex-1">{label}{sub && <span className="block text-sm text-muted">{sub}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full border border-line bg-panel transition-colors peer-checked:border-accent peer-checked:bg-accent/30 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-1 after:left-1 after:size-[18px] after:rounded-full after:bg-muted after:transition-transform peer-checked:after:translate-x-5 peer-checked:after:bg-accent" />
    </label>
  )
}
/** Single-choice chips. */
export function Chips<T extends string | number | null>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">{options.map((o) => (
    <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)} className={cx('min-h-11 rounded-full border px-4 text-sm transition-colors', value === o.value ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted hover:text-ink')}>{o.label}</button>))}</div>
}
export function DayPicker({ label, value, onChange }: { label: string; value: number[]; onChange: (v: number[]) => void }) {
  return <Field label={label}><div className="flex gap-1.5">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => {
    const on = value.includes(i)
    return <button key={d} type="button" aria-pressed={on} aria-label={d} onClick={() => onChange(on ? value.filter((x) => x !== i) : [...value, i].sort())} className={cx('min-h-11 flex-1 rounded-lg border text-xs', on ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted')}>{d}</button>
  })}</div></Field>
}

/** Text that saves itself: shortly after typing stops, on blur, and when leaving the page. */
export function AutoText({ label, value, onSave, multiline = true, placeholder, disabled, hint }: { label: string; value: string; onSave: (v: string) => void; multiline?: boolean; placeholder?: string; disabled?: boolean; hint?: ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ draft, value, onSave })
  latest.current = { draft, value, onSave }
  const flush = () => { const l = latest.current; if (l.draft != null && l.draft !== l.value) l.onSave(l.draft) }
  useEffect(() => { if (draft == null) return; const t = setTimeout(flush, 700); return () => clearTimeout(t) }, [draft])
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); flush() }
  }, [])
  const id = useId()
  const props = { id, disabled, placeholder, value: draft ?? value, onBlur: () => { flush(); setDraft(null) } }
  return <Field label={label} hint={hint} id={id}>{multiline
    ? <textarea {...props} rows={3} maxLength={5000} onChange={(e) => setDraft(e.target.value)} className={cx(field, 'min-h-24 py-2.5')} />
    : <input {...props} maxLength={300} onChange={(e) => setDraft(e.target.value)} className={cx(field, 'min-h-12')} />}</Field>
}

/** Number entry with steppers. Blank means "not entered" and is never turned into zero. */
export function QtyInput({ label, value, onChange, large, disabled }: { label: string; value: number | null; onChange: (v: number | null) => void; large?: boolean; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? (value == null ? '' : String(value))
  const invalid = draft != null && draft.trim() !== '' && parseQty(draft) == null
  const step = (d: number) => { setDraft(null); onChange(Math.max(0, Math.round(((value ?? 0) + d) * 1000) / 1000)) }
  const btn = cx('flex shrink-0 items-center justify-center text-accent hover:bg-accent/10 disabled:opacity-40', large ? 'size-16' : 'size-11')
  return (
    <div className={cx('flex items-center overflow-hidden rounded-xl border bg-panel', invalid ? 'border-bad' : 'border-line', large ? 'w-full' : 'w-36')}>
      <button type="button" className={btn} disabled={disabled} aria-label={`Decrease ${label}`} onClick={() => step(-1)}><Minus size={large ? 26 : 18} aria-hidden /></button>
      <input aria-label={label} aria-invalid={invalid || undefined} inputMode="decimal" autoComplete="off" disabled={disabled} value={shown} placeholder="–"
        onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onChange={(e) => { const t = e.target.value.replace(',', '.'); setDraft(t); const n = parseQty(t); if (n != null) onChange(n); else if (!t.trim()) onChange(null) }}
        className={cx('min-w-0 flex-1 bg-transparent text-center font-semibold tabular-nums outline-none', large ? 'h-16 text-3xl' : 'h-11')} />
      <button type="button" className={btn} disabled={disabled} aria-label={`Increase ${label}`} onClick={() => step(1)}><Plus size={large ? 26 : 18} aria-hidden /></button>
    </div>
  )
}

/** Bottom sheet on phones, centered dialog on larger screens. Native <dialog> traps focus and handles Escape. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-3xl border border-line bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink shadow-lift backdrop:bg-black/65 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-lg sm:rounded-3xl">
      <div className="mb-3 flex items-center gap-2"><h2 id={id} className="flex-1 text-lg font-semibold">{title}</h2><IconButton label="Close" icon={X} onClick={onClose} className="-mr-2" /></div>
      <div className="space-y-4">{children}</div>
    </dialog>
  )
}
/** For steps that are hard to undo. Everyday actions use an undo toast instead. */
export function Confirm({ title, children, confirm, tone = 'danger', busy, onConfirm, onClose }: { title: string; children?: ReactNode; confirm: string; tone?: Variant; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}>{children && <div className="text-[15px] text-ink/90">{children}</div>}<div className="flex gap-3"><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant={tone} busy={busy} onClick={onConfirm}>{confirm}</Button></div></Sheet>
}
export function Progress({ value, label }: { value: number; label: string }) {
  return <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-panel"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${value}%` }} /></div>
}
export async function copyText(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`) }
  catch { toast('Copying is blocked by this browser. Press and hold the text to copy it.', 'bad') }
}
