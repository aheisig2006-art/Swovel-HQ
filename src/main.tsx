import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'

// Registered before sign-in too, so the app can be installed from the sign-in page.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(() => undefined)

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
