import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import type { Role } from '../shared/types'
import { ErrorBoundary } from './app/ErrorBoundary'
import { Overlays } from './app/overlays'
import { Shell } from './app/Shell'
import { InstallPrompt } from './app/InstallPrompt'
import { UpdatePrompt } from './app/UpdatePrompt'
import { Loading } from './components/ui'
import { SessionProvider, ShopProvider, useMe, useSession } from './lib/context'
import { CloserHome } from './pages/CloserHome'
import { Gate } from './pages/Gate'

// Closers only download the closing checklist; management screens load on demand.
const page = <T extends object>(load: () => Promise<T>, name: keyof T) => lazy(async () => ({ default: (await load())[name] as ComponentType }))
const dashboard = () => import('./pages/Dashboard'), tasks = () => import('./pages/Tasks'), inventory = () => import('./pages/Inventory'), counting = () => import('./pages/Counting')
const orders = () => import('./pages/Orders'), worksheet = () => import('./pages/Worksheet'), closing = () => import('./pages/ClosingAdmin'), training = () => import('./pages/Training'), more = () => import('./pages/More'), account = () => import('./pages/Account')

const Dashboard = page(dashboard, 'Dashboard'), SupervisorHome = page(() => import('./pages/SupervisorHome'), 'SupervisorHome')
function Home() {
  const { role } = useMe()
  return role === 'closer' ? <CloserHome /> : role === 'supervisor' ? <SupervisorHome /> : <Dashboard />
}
/** Convenience only. Firestore rules and Cloud Functions are what actually enforce access. */
function Only({ roles, children }: { roles: Role[]; children: ReactNode }) {
  return roles.includes(useMe().role) ? children : <Navigate to="/" replace />
}
const guard = (roles: Role[], routes: [string, ComponentType][]) => routes.map(([path, C]) => ({ path, element: <Only roles={roles}><C /></Only> }))
const M: Role[] = ['manager'], MS: Role[] = ['manager', 'supervisor'], ALL: Role[] = ['manager', 'supervisor', 'closer']

const router = createBrowserRouter([{
  element: <Shell />,
  errorElement: <ErrorBoundary><Broken /></ErrorBoundary>,
  children: [
    { path: '/', element: <Home /> },
    ...guard(ALL, [['/notifications', page(account, 'Notifications')], ['/account', page(account, 'Account')]]),
    ...guard(MS, [
      ['/inventory', page(inventory, 'InventoryHome')], ['/inventory/supplier/:id', page(inventory, 'SupplierPage')], ['/inventory/product/:id', page(inventory, 'ProductPage')],
      ['/inventory/reports', page(inventory, 'Reports')], ['/inventory/history', page(inventory, 'StockHistory')],
      ['/inventory/count', page(counting, 'CountStart')], ['/inventory/count/:id', page(counting, 'CountMode')],
      ['/orders', page(orders, 'OrdersHome')], ['/orders/po', page(orders, 'PoNumbers')], ['/orders/order/:id', page(orders, 'OrderPage')], ['/orders/history', page(orders, 'OrderHistory')],
      ['/orders/week/:week', page(worksheet, 'Worksheet')],
    ]),
    ...guard(M, [
      ['/preview', page(() => import('./pages/Preview'), 'Preview')], ['/close', CloserHome], ['/tasks', page(tasks, 'Tasks')], ['/tasks/:id', page(tasks, 'Tasks')],
      ['/operations', page(closing, 'Operations')], ['/operations/history', page(closing, 'ClosingHistory')], ['/operations/closing/:date', page(closing, 'ClosingRecord')],
      ['/operations/instructions', page(closing, 'Instructions')], ['/operations/template', page(closing, 'ClosingTemplate')],
      ['/operations/training', page(training, 'TrainingHome')], ['/operations/training/templates/:id', page(training, 'TrainingTemplate')], ['/operations/training/:id', page(training, 'TrainingPage')],
      ['/more', page(more, 'More')], ['/more/people', page(more, 'People')], ['/more/suppliers', page(more, 'Suppliers')], ['/more/suppliers/:id', page(more, 'SupplierSettings')],
      ['/more/business', page(more, 'Business')], ['/more/purchasing', page(more, 'PurchasingRules')], ['/more/data', page(more, 'DataTools')], ['/connect-claude', page(() => import('./pages/ConnectClaude'), 'ConnectClaude')],
    ]),
    { path: '*', element: <Navigate to="/" replace /> },
  ],
}])
function Broken(): ReactNode { throw new Error('Route failed to render') }

function Main() {
  const { access } = useSession()
  if (access !== 'ok') return <Gate />
  return <ShopProvider><Suspense fallback={<Loading />}><RouterProvider router={router} /><Overlays /></Suspense><UpdatePrompt /></ShopProvider>
}
export const App = () => <ErrorBoundary><SessionProvider><Main /></SessionProvider><InstallPrompt /></ErrorBoundary>
