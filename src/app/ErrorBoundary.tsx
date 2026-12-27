import { Component, type ReactNode } from 'react'
import { Button, Notice } from '../components/ui'

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: unknown) { console.error(e) }
  render() {
    if (!this.state.failed) return this.props.children
    return <div className="mx-auto max-w-md p-6"><Notice tone="bad" title="This screen ran into a problem" action={<Button variant="primary" onClick={() => location.reload()}>Reload</Button>}>Your saved work is safe. Reloading usually fixes it.</Notice></div>
  }
}
