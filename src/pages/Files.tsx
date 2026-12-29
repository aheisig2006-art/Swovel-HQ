import { useEffect, useId, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import { useBlocker, useNavigate, useParams } from 'react-router'
import { FileText, ImagePlus, Pencil, Plus, X } from 'lucide-react'
import { Bytes, collection, doc, query, serverTimestamp, where } from 'firebase/firestore'
import { updateDoc, writeBatch } from '../lib/write'
import { AUDIENCE_LABEL, AUDIENCES, parseBody, readersOf, searchFile, type Audience } from '../../shared/files'
import type { ShopFile } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, toast, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { newId, stamp } from '../lib/format'
import { shrinkPhoto } from '../lib/photo'
import { Badge, Button, Confirm, Empty, IconButton, Label, LinkButton, List, Loading, Page, Row, Section, SelectField, Status, TextField } from '../components/ui'

const useFiles = () => {
  const { role } = useMe()
  return useQuery<ShopFile>(`files/${role}`, () => query(collection(db, 'files'), where('readers', 'array-contains', role)))
}

export function FilesHome() {
  const me = useMe()
  const files = useFiles()
  const [q, setQ] = useState('')
  const manager = me.role === 'manager'
  const active = files.data.filter((f) => f.active).sort((a, b) => a.section.localeCompare(b.section) || a.title.localeCompare(b.title))
  const archived = files.data.filter((f) => !f.active)
  const hits = q.trim() ? active.flatMap((f) => { const hit = searchFile(f, q); return hit == null ? [] : [{ f, hit }] }) : null
  const row = (f: WithId<ShopFile>, sub?: string) => <Row key={f.id} to={`/files/${f.id}`} icon={FileText} title={f.title} sub={sub} right={manager && f.audience !== 'everyone' && <Badge>{AUDIENCE_LABEL[f.audience]}</Badge>} />
  return (
    <Page title="Files" sub="Recipes, amounts and how we do things." actions={manager && <LinkButton to="/files/new" variant="primary" icon={Plus}>Add</LinkButton>}>
      <TextField label="Search every file" type="search" value={q} onChange={setQ} placeholder="Try “cold foam” or “16oz”" />
      <Status of={files} empty={<Empty title="No files yet">{manager ? 'Add your first page, or send Claude a photo of one.' : 'Your manager has not added any yet.'}</Empty>}>
        {hits ? (hits.length ? <List>{hits.map(({ f, hit }) => row(f, hit))}</List> : <Empty title="No matches">Try fewer words.</Empty>)
          : [...new Set(active.map((f) => f.section))].map((s) => <section key={s} className="space-y-2"><Label>{s || 'Other'}</Label><List>{active.filter((f) => f.section === s).map((f) => row(f))}</List></section>)}
        {!hits && archived.length > 0 && <Section title="Archived" open={false}><div className="-mx-4 -my-3">{archived.map((f) => row(f))}</div></Section>}
      </Status>
    </Page>
  )
}

const bold = (text: string): ReactNode => text.split('**').map((t, i) => (i % 2 ? <strong key={i} className="font-semibold">{t}</strong> : t))
export function FileBody({ body }: { body: string }) {
  const blocks = useMemo(() => parseBody(body), [body])
  return <div className="space-y-3 leading-relaxed break-words">{blocks.map((b, i) => {
    if (b.type === 'heading') return <h2 key={i} className="pt-3 text-lg font-semibold text-accent first:pt-0">{bold(b.text)}</h2>
    if (b.type === 'bullets') return <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-accent-2">{b.items.map((t, n) => <li key={n}>{bold(t)}</li>)}</ul>
    if (b.type === 'steps') return <ol key={i} className="list-decimal space-y-2.5 pl-7 marker:text-accent-2">{b.items.map((t, n) => <li key={n} value={t.n}>{bold(t.text)}</li>)}</ol>
    if (b.type === 'table') return <div key={i} tabIndex={0} role="group" aria-label="Table" className="overflow-x-auto"><table className="w-full text-left tabular-nums"><thead><tr>{b.head.map((h, n) => <th key={n} scope="col" className="border-b border-line py-2 pr-3 text-sm font-medium text-muted">{bold(h)}</th>)}</tr></thead><tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k} className="border-b border-line/60 py-2 pr-3 align-top">{bold(c)}</td>)}</tr>)}</tbody></table></div>
    return <p key={i} className="whitespace-pre-line">{bold(b.text)}</p>
  })}</div>
}

function Photo({ file, id, n }: { file: string; id: string; n: number }) {
  const p = useDocument<{ data: Bytes }>(`files/${file}/photos/${id}`)
  const [url, setUrl] = useState(''), [big, setBig] = useState(false)
  const data = p.data?.data
  const key = data?.toBase64().length
  useEffect(() => { if (!data) return; const u = URL.createObjectURL(new Blob([data.toUint8Array() as BlobPart], { type: 'image/jpeg' })); setUrl(u); return () => URL.revokeObjectURL(u) }, [id, key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (p.error || (!p.loading && !data)) return <p className="text-sm text-muted">Photo {n} could not be loaded. It needs a connection the first time.</p>
  if (!url) return <Loading label="Loading photo" />
  return <div tabIndex={0} role="group" aria-label={`Photo ${n}`} className="overflow-auto rounded-xl"><button type="button" aria-label={big ? 'Make the photo smaller' : 'Make the photo bigger'} onClick={() => setBig(!big)} className={big ? 'block w-[250%]' : 'block w-full'}><img src={url} alt={`Original page, photo ${n}`} className="w-full rounded-xl" /></button></div>
}

export function FilePage() {
  const { id = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const files = useFiles()
  const f = files.data.find((x) => x.id === id)
  if (!f) return <Page title="File" back="/files"><Status of={files}><Empty title="File not found">It may have been removed, or it is not shared with you.</Empty></Status></Page>
  return (
    <Page title={f.title} back="/files" sub={`Updated ${stamp(f.updatedAt, s.shop.timezone)}`} actions={me.role === 'manager' && <LinkButton to={`/files/${id}/edit`} icon={Pencil}>Edit</LinkButton>}>
      {me.role === 'manager' && <div className="flex flex-wrap gap-2"><Badge>{AUDIENCE_LABEL[f.audience]}</Badge>{!f.active && <Badge tone="warn">Archived</Badge>}</div>}
      {f.body.trim() && <div className="rounded-2xl border border-line bg-card p-4"><FileBody body={f.body} /></div>}
      {f.photos.length > 0 && <Section title={f.photos.length === 1 ? 'Original photo' : 'Original photos'} open={!f.body.trim()}><div className="space-y-3">{f.photos.map((p, i) => <Photo key={p} file={id} id={p} n={i + 1} />)}<p className="text-sm text-muted">Tap a photo to make it bigger.</p></div></Section>}
    </Page>
  )
}

export function FileEditor() {
  const { id } = useParams()
  const files = useFiles()
  const f = files.data.find((x) => x.id === id)
  if (id && !f) return <Page title="Edit file" back="/files"><Status of={files}><Empty title="File not found" /></Status></Page>
  return <Editor key={id ?? 'new'} f={f ?? null} sections={[...new Set(files.data.map((x) => x.section).filter(Boolean))].sort()} />
}
interface NewPhoto { id: string; data: Uint8Array; url: string }
function Editor({ f, sections }: { f: WithId<ShopFile> | null; sections: string[] }) {
  const me = useMe()
  const navigate = useNavigate()
  const [title, setTitle] = useState(f?.title ?? ''), [section, setSection] = useState(f?.section ?? ''), [audience, setAudience] = useState<Audience>(f?.audience ?? 'everyone'), [body, setBody] = useState(f?.body ?? '')
  const [photos, setPhotos] = useState(f?.photos ?? []), [added, setAdded] = useState<NewPhoto[]>([]), [reading, setReading] = useState(false), [leaving, setLeaving] = useState(false), [look, setLook] = useState(false)
  const listId = useId()
  const dirty = title !== (f?.title ?? '') || section !== (f?.section ?? '') || audience !== (f?.audience ?? 'everyone') || body !== (f?.body ?? '') || added.length > 0 || photos.length !== (f?.photos.length ?? 0)
  const blocker = useBlocker(dirty && !leaving)
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop) }, [dirty])
  const id = useMemo(() => f?.id ?? newId(), [f?.id])
  // Leaves only after React has switched the "unsaved changes" guard off.
  useEffect(() => { if (leaving) void navigate(`/files/${id}`, { replace: true }) }, [leaving]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (list: FileList | null) => {
    if (!list?.length) return
    setReading(true)
    for (const x of [...list].slice(0, 10)) {
      try { const data = await shrinkPhoto(x); setAdded((a) => [...a, { id: newId(), data, url: URL.createObjectURL(new Blob([data as BlobPart], { type: 'image/jpeg' })) }]) }
      catch { toast(`"${x.name}" could not be read. Use a photo or a screenshot. For a PDF, take a screenshot of it.`, 'bad') }
    }
    setReading(false)
  }
  const drop = (e: DragEvent) => { e.preventDefault(); void add(e.dataTransfer.files) }
  const store = () => {
    // Each photo is its own document, so a failed upload can never damage the page.
    const b = writeBatch(db)
    const data = { title: title.trim(), section: section.trim(), audience, readers: readersOf(audience, f?.active ?? true), body, photos: [...photos, ...added.map((p) => p.id)], active: f?.active ?? true, updatedAt: serverTimestamp(), updatedByName: me.name }
    if (f) b.update(doc(db, 'files', id), data)
    else b.set(doc(db, 'files', id), data)
    added.forEach((p) => b.set(doc(db, 'files', id, 'photos', p.id), { data: Bytes.fromUint8Array(p.data) }))
    f?.photos.filter((p) => !photos.includes(p)).forEach((p) => b.delete(doc(db, 'files', id, 'photos', p)))
    save(b.commit(), 'That file was not saved.')
    toast('File saved'); setLeaving(true)
  }
  const setActive = (active: boolean) => save(updateDoc(doc(db, 'files', id), { active, readers: readersOf(f!.audience, active) }))
  return (
    <Page title={f ? 'Edit file' : 'Add a file'} back={f ? `/files/${id}` : '/files'}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); store() }}>
        <TextField label="Title" value={title} onChange={setTitle} maxLength={120} required />
        <TextField label="Section" value={section} onChange={setSection} maxLength={60} list={listId} placeholder="Drinks, Cleaning…" hint="Files with the same section are listed together." />
        <datalist id={listId}>{sections.map((x) => <option key={x} value={x} />)}</datalist>
        <SelectField label="Who can see it" value={audience} onChange={setAudience} options={AUDIENCES.map((value) => ({ value, label: AUDIENCE_LABEL[value] }))} />
        <div className="[&_textarea]:min-h-80"><TextField label="Text" multiline maxLength={50_000} value={body} onChange={setBody} hint={<>Start a line with <b># </b> for a heading, <b>- </b> for a bullet, or <b>1. </b> for a step. Put <b>|</b> between columns to make a table. Two stars around words make them **bold**.</>} /></div>
        {body.trim() && <Button variant="ghost" onClick={() => setLook(!look)}>{look ? 'Hide preview' : 'Preview the text'}</Button>}
        {look && <div className="rounded-2xl border border-line bg-card p-4"><FileBody body={body} /></div>}
        <div className="space-y-3">
          <label onDragOver={(e) => e.preventDefault()} onDrop={drop} className="flex min-h-20 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-accent/50 px-4 text-center text-accent focus-within:outline-2 focus-within:outline-accent"><ImagePlus size={20} aria-hidden />{reading ? 'Reading…' : 'Add photos, or drop them here'}<input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = '' }} /></label>
          {photos.map((p, i) => <div key={p} className="flex items-start gap-1"><div className="min-w-0 flex-1"><Photo file={id} id={p} n={i + 1} /></div><IconButton label={`Remove photo ${i + 1}`} icon={X} onClick={() => setPhotos(photos.filter((x) => x !== p))} /></div>)}
          {added.map((p, i) => <div key={p.id} className="flex items-start gap-1"><img src={p.url} alt={`New photo ${i + 1}`} className="min-w-0 flex-1 rounded-xl" /><IconButton label={`Remove new photo ${i + 1}`} icon={X} onClick={() => setAdded(added.filter((x) => x !== p))} /></div>)}
        </div>
        <Button type="submit" variant="primary" big disabled={!title.trim() || reading || !dirty}>Save</Button>
      </form>
      {f && <Button className="w-full" variant={f.active ? 'danger' : 'outline'} onClick={() => { setActive(!f.active); toast(f.active ? 'File archived. Only you can see it now.' : 'File restored', 'ok', () => setActive(f.active)) }}>{f.active ? 'Archive file' : 'Restore file'}</Button>}
      {blocker.state === 'blocked' && <Confirm title="Leave without saving?" confirm="Leave" onClose={() => blocker.reset()} onConfirm={() => blocker.proceed()}>Your changes to this file will be lost.</Confirm>}
    </Page>
  )
}
