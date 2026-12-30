import { createHash } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { auth as oauth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import express from 'express'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

process.env.GCLOUD_PROJECT = 'demo-swovel'
const { db, requireStaff } = await import('../../functions/src/core')
const { addTask, connectorActions, handleConnector } = await import('../../functions/src/connector')
const { claimAccess, peopleActions } = await import('../../functions/src/people')

const { clearAccounts, googleAccount } = await import('./accounts')

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const google = (uid: string) => ({ uid, email: `${uid}@example.test`, emailVerified: true, name: uid, google: true })
let server: Server, url: string

beforeAll(async () => {
  const app = express()
  app.use(express.json(), express.urlencoded({ extended: false }))
  app.all('/{*path}', (req, res) => void handleConnector(req as never, res))
  server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
  url = process.env.APP_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.closeAllConnections(); server.close() })
beforeEach(async () => {
  await clearAccounts()
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-swovel/databases/(default)/documents`, { method: 'DELETE' })
  await claimAccess(google('own'), 'own@example.test')
  for (const [uid, role] of [['mgr2', 'manager'], ['clo', 'closer']] as const) {
    await googleAccount(uid)
    await peopleActions.inviteStaff.run(await requireStaff('own', ['manager']), { email: `${uid}@example.test`, name: uid, role })
    await claimAccess(google(uid), '')
  }
})

const approve = async (uid: string, q: URLSearchParams) => (await connectorActions.approveClaude.run(await requireStaff(uid, connectorActions.approveClaude.roles), {
  clientId: q.get('client_id'), redirectUri: q.get('redirect_uri'), responseType: q.get('response_type'), state: q.get('state') ?? '', challenge: q.get('code_challenge'), challengeMethod: q.get('code_challenge_method'), resource: q.get('resource') ?? undefined,
})) as { redirect: string }

/** Behaves like Claude: finds the sign-in details from a 401, registers, and sends the person to the approval page. */
class ClaudeLike implements OAuthClientProvider {
  info?: OAuthClientInformationMixed; saved?: OAuthTokens; verifier = ''; page?: URL
  redirectUrl = CALLBACK
  clientMetadata = { redirect_uris: [CALLBACK], client_name: 'Claude', token_endpoint_auth_method: 'none' }
  state() { return 'xyz' }
  clientInformation() { return this.info }
  saveClientInformation(i: OAuthClientInformationMixed) { this.info = i }
  tokens() { return this.saved }
  saveTokens(t: OAuthTokens) { this.saved = t }
  redirectToAuthorization(u: URL) { this.page = u }
  saveCodeVerifier(v: string) { this.verifier = v }
  codeVerifier() { return this.verifier }
}
async function connect() {
  const claude = new ClaudeLike()
  expect(await oauth(claude, { serverUrl: `${url}/mcp` })).toBe('REDIRECT')
  expect(claude.page!.pathname).toBe('/connect-claude')
  const back = new URL((await approve('own', claude.page!.searchParams)).redirect)
  expect(back.origin + back.pathname).toBe(CALLBACK)
  expect(back.searchParams.get('state')).toBe('xyz')
  const code = back.searchParams.get('code')!
  expect(await oauth(claude, { serverUrl: `${url}/mcp`, authorizationCode: code })).toBe('AUTHORIZED')
  return { claude, code }
}
const rpc = (token?: string, method = 'tools/list') => fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }) })
const token = (form: Record<string, string>) => fetch(`${url}/oauth/token`, { method: 'POST', body: new URLSearchParams({ client_id: 'claude', ...form }) })
const tasks = async () => (await db.collection('tasks').get()).docs.map((d) => d.data())

describe('Claude connector', () => {
  it('signs in the way Claude does and adds a task only the owner sees', async () => {
    const { claude } = await connect()
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { authProvider: claude }))
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['add_task'])
    const r = await client.callTool({ name: 'add_task', arguments: { title: 'Fix the grinder', due: '2099-01-01' } })
    expect(JSON.stringify(r.content)).toContain('Thursday, January 1')
    expect(await tasks()).toMatchObject([{ title: 'Fix the grinder', due: '2099-01-01', ownerUid: 'own', status: 'open', sharedWith: [] }])
    const bad = await client.callTool({ name: 'add_task', arguments: { title: 'x', due: '2020-01-01' } })
    expect(bad.isError).toBe(true)
    await client.close()
  })

  it('turns away strangers, made-up tokens and other staff', async () => {
    const r = await rpc()
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp')
    await connect()
    for (const t of ['junk', `own.${'a'.repeat(43)}`, `clo.${'a'.repeat(43)}`]) expect((await rpc(t)).status).toBe(401)
    const q = new URLSearchParams({ client_id: 'claude', redirect_uri: CALLBACK, response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' })
    await expect(approve('mgr2', q)).rejects.toThrow(/owner/)
    await expect(approve('clo', q)).rejects.toThrow(/permission/)
    q.set('redirect_uri', 'https://evil.example/cb')
    await expect(approve('own', q)).rejects.toThrow(/not valid/)
    expect(await tasks()).toEqual([])
  })

  it('accepts each code and refresh token once, and needs the matching verifier', async () => {
    const { claude, code } = await connect()
    expect((await token({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: claude.verifier })).status).toBe(400)
    const old = claude.saved!
    const next = await (await token({ grant_type: 'refresh_token', refresh_token: old.refresh_token! })).json() as OAuthTokens
    expect((await rpc(next.access_token)).status).toBe(200)
    expect((await rpc(old.access_token)).status).toBe(401)
    const again = await token({ grant_type: 'refresh_token', refresh_token: old.refresh_token! })
    expect([again.status, await again.json()]).toEqual([400, { error: 'invalid_grant' }])

    const q = new URLSearchParams({ client_id: 'claude', redirect_uri: CALLBACK, response_type: 'code', code_challenge: createHash('sha256').update('right').digest('base64url'), code_challenge_method: 'S256' })
    const fresh = new URL((await approve('own', q)).redirect).searchParams.get('code')!
    expect((await token({ grant_type: 'authorization_code', code: fresh, redirect_uri: CALLBACK, code_verifier: 'wrong' })).status).toBe(400)
    expect((await token({ grant_type: 'authorization_code', code: fresh, redirect_uri: CALLBACK, code_verifier: 'right' })).status).toBe(200)
  })

  it('stops working when tokens expire, access is lost or the owner disconnects', async () => {
    const { claude } = await connect()
    const t = claude.saved!.access_token
    await db.doc('connectorLinks/own').update({ accessExpires: Date.now() - 1 })
    expect((await rpc(t)).status).toBe(401)
    await db.doc('connectorLinks/own').update({ accessExpires: Date.now() + 60_000 })
    await db.doc('users/own').update({ active: false })
    expect((await rpc(t)).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: claude.saved!.refresh_token! })).status).toBe(400)
    await db.doc('users/own').update({ active: true })
    expect((await rpc(t)).status).toBe(200)
    await connectorActions.disconnectClaude.run(await requireStaff('own', ['manager']), {})
    expect((await rpc(t)).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: claude.saved!.refresh_token! })).status).toBe(400)
  })

  it('uses shop time, sets reminders, refuses past times and saves a repeated call once', async () => {
    const own = await requireStaff('own', ['manager'])
    const at = Date.parse('2027-01-06T03:00:00Z') // Tuesday, January 5, 7 PM at the shop.
    expect(await addTask(own, { title: 'Order cups', remind_at: '20:30' }, at)).toContain('due Tuesday, January 5, with a reminder at 8:30 PM')
    expect(await addTask(own, { title: 'Order cups', remind_at: '20:30' }, at + 1000)).toContain('Already saved')
    const [task] = await tasks()
    expect(task).toMatchObject({ due: '2027-01-05', reminderSent: false })
    expect(task.remindAt.toMillis()).toBe(Date.parse('2027-01-06T04:30:00Z'))
    await expect(addTask(own, { title: 'x', remind_at: '18:00' }, at)).rejects.toThrow(/already passed/)
    await expect(addTask(own, { title: 'x', due: '2027-01-04' }, at)).rejects.toThrow(/Today is Tuesday/)
    await expect(addTask(own, { title: 'x', due: '2027-02-30' }, at)).rejects.toThrow(/not a date/)
    expect(await tasks()).toHaveLength(1)
  })
})
