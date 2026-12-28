import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { call, useBusy } from '../lib/data'
import { useMe } from '../lib/context'
import { Button, LinkButton, Loading, Notice, Page, Section } from '../components/ui'

/** Where Claude sends the owner to approve the connection. Opened on its own, it shows the status and a way to disconnect. */
export function ConnectClaude() {
  const [q] = useSearchParams()
  return q.has('client_id') ? <Approve q={q} /> : <Connection />
}

function Approve({ q }: { q: URLSearchParams }) {
  const me = useMe()
  const { busy, run } = useBusy()
  const allow = () => run(async () => {
    const { redirect } = await call<{ redirect: string }>('approveClaude', {
      clientId: q.get('client_id'), redirectUri: q.get('redirect_uri'), responseType: q.get('response_type'), state: q.get('state') ?? '',
      challenge: q.get('code_challenge'), challengeMethod: q.get('code_challenge_method'), ...(q.get('resource') && { resource: q.get('resource') }),
    })
    window.location.assign(redirect)
  })
  return (
    <Page title="Connect Claude">
      <Section title="Let Claude add tasks for you?"><div className="space-y-4">
        <p>Claude will be able to <strong>add tasks to your own list</strong>. It cannot see, change or delete anything, and it cannot touch inventory, orders or closing.</p>
        <p className="text-sm text-muted">Signed in as <span className="break-all">{me.email}</span>. Allowing this sends you back to claude.ai.</p>
        <Notice tone="warn">Only allow this if you just clicked Connect in your own Claude account. If someone sent you a link here, choose Cancel.</Notice>
        <Button variant="primary" big busy={busy} onClick={() => void allow()}>Allow</Button>
        <LinkButton to="/" className="w-full">Cancel</LinkButton>
      </div></Section>
    </Page>
  )
}

function Connection() {
  const [connected, setConnected] = useState<boolean | null>(null), [error, setError] = useState('')
  const { busy, run } = useBusy()
  useEffect(() => { call<{ connected: boolean }>('claudeStatus').then((s) => setConnected(s.connected), (e: Error) => setError(e.message)) }, [])
  return (
    <Page title="Claude connection" back="/more">
      {error ? <Notice tone="bad">{error}</Notice> : connected === null ? <Loading /> : connected
        ? <Notice tone="ok" title="Claude is connected" action={<Button variant="danger" busy={busy} onClick={() => void run(async () => { await call('disconnectClaude'); setConnected(false) }, 'Claude is disconnected')}>Disconnect</Button>}>It can add tasks to your own list, and nothing else.</Notice>
        : <Notice tone="info" title="Claude is not connected">To connect it, add Swovel HQ as a custom connector in your Claude settings.</Notice>}
    </Page>
  )
}
