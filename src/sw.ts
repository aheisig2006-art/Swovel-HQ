/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] }

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
// /__/ paths belong to Firebase Hosting's own sign-in pages.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/__\//] }))

self.addEventListener('message', (e) => { if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting() })
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data: Record<string, string> = {}
  try { data = event.data?.json().data ?? {} } catch { /* Still show something: browsers require it. */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Swovel HQ', { body: data.body || 'You have a new notification.', icon: '/icon-192.png', badge: '/icon-192.png', tag: data.id, data: { link: data.link || '/notifications' } }))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.link ?? '/', self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0]
    if (!open) return void (await self.clients.openWindow(url.href))
    await open.focus()
    open.postMessage({ type: 'OPEN', link: url.pathname })
  })())
})
