import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { logger } from 'firebase-functions'
import type { Request } from 'firebase-functions/https'
import type { Response } from 'express'
import { z } from 'zod'
import { addDays, formatDate, formatTime, localDate, zonedToMs } from '../../shared/dates'
import { BLANK_TASK } from '../../shared/tasks'
import { action, db, fail, now, requireStaff, shopSettings, Timestamp, type Actor } from './core'

/**
 * A connector for the owner's own Claude account. It can add a personal task and nothing else.
 *
 * Sign-in is OAuth with PKCE. The owner approves on /connect-claude while signed in to the app, and the
 * resulting tokens act only as that person. Each person has one connection, kept in connectorLinks/{uid},
 * which no client can read. Only hashes of the code and tokens are stored.
 */
const base = () => (process.env.APP_URL || 'https://swovel-hq.web.app').replace(/\/+$/, '')
const resource = () => `${base()}/mcp`
const CLIENT_ID = 'claude'
const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback'
const CODE_MS = 5 * 60_000, ACCESS_MS = 60 * 60_000, IDLE_MS = 60 * 24 * 60 * 60_000

interface Link {
  code?: { hash: string; challenge: string; expires: number } | null
  access?: string; accessExpires?: number
  refresh?: string; refreshExpires?: number
}
const sha = (v: string) => createHash('sha256').update(v).digest('base64url')
const same = (a: string | undefined, b: string) => !!a && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const linkRef = (uid: string) => db.doc(`connectorLinks/${uid}`)
/** Codes and tokens carry the person's id so the matching record can be found, plus 256 random bits. */
const mint = (uid: string) => `${uid}.${randomBytes(32).toString('base64url')}`
const uidOf = (token: unknown) => (typeof token === 'string' ? /^([\w-]{1,128})\.[\w-]{43}$/.exec(token)?.[1] : undefined)

async function requireOwner(uid: string): Promise<Actor> {
  const [actor, owner] = await Promise.all([requireStaff(uid, ['manager']), db.doc('settings/ownership').get()])
  if (owner.data()?.ownerUid !== uid) throw fail('Only the owner can connect Claude for now.', 'permission-denied')
  return actor
}

export const connectorActions = {
  approveClaude: action(['manager'], z.object({
    clientId: z.literal(CLIENT_ID), redirectUri: z.literal(REDIRECT_URI), responseType: z.literal('code'),
    challenge: z.string().regex(/^[\w-]{43}$/), challengeMethod: z.literal('S256'),
    state: z.string().max(4000), resource: z.string().max(500).optional(),
  }), async (actor, r) => {
    await requireOwner(actor.uid)
    if (r.resource && r.resource !== resource()) throw fail('This request is for a different app.', 'invalid-argument')
    const code = mint(actor.uid)
    await linkRef(actor.uid).set({ code: { hash: sha(code), challenge: r.challenge, expires: Date.now() + CODE_MS } } satisfies Link, { merge: true })
    return { redirect: `${REDIRECT_URI}?${new URLSearchParams({ code, state: r.state })}` }
  }),
  claudeStatus: action(['manager'], z.object({}), async (actor) => {
    const link = (await linkRef(actor.uid).get()).data() as Link | undefined
    return { connected: !!link?.refresh && link.refreshExpires! > Date.now() }
  }),
  disconnectClaude: action(['manager'], z.object({}), async (actor) => { await linkRef(actor.uid).delete() }),
}

/** Trades a one-time code or a refresh token for new tokens. Either one works once. */
async function issueTokens(form: Record<string, unknown>) {
  const byCode = form.grant_type === 'authorization_code'
  const given = byCode ? form.code : form.refresh_token
  const uid = uidOf(given)
  if (!uid || form.client_id !== CLIENT_ID || (byCode && form.redirect_uri !== REDIRECT_URI) || (form.resource && form.resource !== resource())) return null
  try { await requireOwner(uid) } catch { return null }
  return db.runTransaction(async (tx) => {
    const link = (await tx.get(linkRef(uid))).data() as Link | undefined
    const hash = sha(given as string)
    const ok = byCode
      ? !!link?.code && same(link.code.hash, hash) && link.code.expires > Date.now() && typeof form.code_verifier === 'string' && same(link.code.challenge, sha(form.code_verifier))
      : same(link?.refresh, hash) && link!.refreshExpires! > Date.now()
    if (!ok) return null
    const access = mint(uid), refresh = mint(uid)
    tx.set(linkRef(uid), { code: null, access: sha(access), accessExpires: Date.now() + ACCESS_MS, refresh: sha(refresh), refreshExpires: Date.now() + IDLE_MS } satisfies Link)
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: 'tasks:add' }
  })
}

async function signedIn(req: Request): Promise<Actor | null> {
  const token = /^Bearer (.+)$/i.exec(req.get('authorization') ?? '')?.[1]
  const uid = uidOf(token)
  if (!uid) return null
  const link = (await linkRef(uid).get()).data() as Link | undefined
  if (!same(link?.access, sha(token!)) || link!.accessExpires! <= Date.now()) return null
  try { return await requireOwner(uid) } catch { return null }
}

const taskInput = {
  title: z.string().trim().min(1).max(200).describe('The task in the person\'s own words, short, without the date or time. Example: "Fix the grinder".'),
  due: z.string().optional().describe('Due date as YYYY-MM-DD, in the shop\'s time zone (America/Los_Angeles). Leave out if the person did not give a day.'),
  remind_at: z.string().optional().describe('Time to send a reminder on the due date, 24-hour HH:MM. Only when the person asked for a reminder at a time.'),
  high_priority: z.boolean().optional().describe('True only when the person says it is urgent or important.'),
}
const realDate = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && addDays(d, 0) === d
const longDate = (d: string) => formatDate(d, { weekday: 'long', month: 'long', day: 'numeric' })

export async function addTask(actor: Actor, input: { title: string; due?: string; remind_at?: string; high_priority?: boolean }, at = Date.now()): Promise<string> {
  const { timezone } = await shopSettings()
  const today = localDate(at, timezone)
  const due = input.due ?? (input.remind_at ? today : null)
  if (due && !realDate(due)) throw fail(`"${due}" is not a date. Use YYYY-MM-DD. Today is ${longDate(today)} (${today}).`)
  if (due && due < today) throw fail(`${longDate(due)} (${due}) has already passed. Today is ${longDate(today)} (${today}).`)
  if (input.remind_at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.remind_at)) throw fail('Give the reminder time as 24-hour HH:MM.')
  const remindMs = due && input.remind_at ? zonedToMs(due, input.remind_at, timezone) : null
  if (remindMs && remindMs <= at) throw fail(`${formatTime(input.remind_at!)} has already passed today. Ask for a later time.`)
  // Claude may resend a call that seemed to time out. The same task within five minutes is saved once.
  const id = sha([actor.uid, input.title.toLowerCase(), due, input.remind_at, Math.floor(at / 300_000)].join('|')).slice(0, 28)
  const details = `"${input.title}"${due ? `, due ${longDate(due)}` : ', with no due date'}${remindMs ? `, with a reminder at ${formatTime(input.remind_at!)}` : ''}`
  try {
    await db.doc(`tasks/${id}`).create({
      ...BLANK_TASK, title: input.title, due, priority: input.high_priority ? 'high' : 'normal', ownerUid: actor.uid, status: 'open', createdAt: now(), completedAt: null,
      ...(remindMs && { remindAt: Timestamp.fromMillis(remindMs), reminderSent: false }),
    })
  } catch (e) {
    if ((e as { code?: number }).code === 6) return `Already saved a moment ago: ${details}.`
    throw e
  }
  return `Added to Swovel HQ: ${details}.`
}

function mcpServer(actor: Actor) {
  const server = new McpServer({ name: 'swovel-hq', title: 'Swovel HQ', version: '1.0.0' }, {
    instructions: 'Swovel HQ is the coffee shop\'s operations app. This connector can only add tasks to the signed-in person\'s own list. It cannot read, change or complete tasks, and it cannot change inventory or orders. When the person lists several things to do, add each one as its own task. Do not guess a date they did not give. Afterwards, briefly say what was added and the day, so a misheard detail gets caught.',
  })
  server.registerTool('add_task', {
    title: 'Add a task', description: 'Adds one task to the person\'s own Swovel HQ task list. Use it when they mention something they need to do or be reminded about for the shop.',
    inputSchema: taskInput, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    try {
      return { content: [{ type: 'text', text: await addTask(actor, input) }] }
    } catch (e) {
      const known = (e as { code?: string }).code === 'failed-precondition'
      if (!known) logger.error('Connector task failed', e)
      return { isError: true, content: [{ type: 'text', text: known ? (e as Error).message : 'The task was not saved. Please try again.' }] }
    }
  })
  return server
}

export async function handleConnector(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store')
  const { path, method } = req
  try {
    if (method === 'GET' && path.startsWith('/.well-known/oauth-protected-resource')) {
      res.json({ resource: resource(), authorization_servers: [base()], scopes_supported: ['tasks:add'], bearer_methods_supported: ['header'], resource_name: 'Swovel HQ' })
    } else if (method === 'GET' && path.startsWith('/.well-known/oauth-authorization-server')) {
      res.json({
        issuer: base(), authorization_endpoint: `${base()}/connect-claude`, token_endpoint: `${base()}/oauth/token`, registration_endpoint: `${base()}/oauth/register`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['tasks:add'],
      })
    } else if (method === 'POST' && path === '/oauth/register') {
      // Claude is the only client, so there is nothing to store: every registration gets the same public id.
      const uris: unknown = req.body?.redirect_uris
      if (!Array.isArray(uris) || !uris.includes(REDIRECT_URI)) { res.status(400).json({ error: 'invalid_redirect_uri' }); return }
      res.status(201).json({ client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' })
    } else if (method === 'POST' && path === '/oauth/token') {
      const type = req.body?.grant_type
      if (type !== 'authorization_code' && type !== 'refresh_token') { res.status(400).json({ error: 'unsupported_grant_type' }); return }
      const tokens = await issueTokens(req.body)
      if (tokens) res.json(tokens)
      else res.status(400).json({ error: 'invalid_grant' })
    } else if (path === '/mcp') {
      const actor = await signedIn(req)
      if (!actor) {
        res.set('WWW-Authenticate', `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource/mcp", scope="tasks:add"`).status(401).json({ error: 'invalid_token' })
        return
      }
      if (method !== 'POST') { res.set('Allow', 'POST').status(405).end(); return }
      const server = mcpServer(actor)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => { void transport.close(); void server.close() })
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } else {
      res.status(404).json({ error: 'not_found' })
    }
  } catch (e) {
    logger.error('Connector failed', { path, error: e })
    if (!res.headersSent) res.status(500).json({ error: 'server_error' })
  }
}
