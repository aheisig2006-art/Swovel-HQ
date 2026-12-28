import { Boxes, Hash, TriangleAlert } from 'lucide-react'
import { formatDate } from '../../shared/dates'
import { missingPo } from '../../shared/purchasing'
import { WEEK_STATUS_LABEL } from '../../shared/types'
import { useMe, useShop } from '../lib/context'
import { preview } from '../lib/preview'
import { openReport } from '../app/overlays'
import { Badge, Button, Empty, LinkButton, Notice, Page, Status } from '../components/ui'
import { useRecentOrders } from './Orders'
import { PdfButtons, useWeek, WeekSummary } from './Worksheet'

export function SupervisorHome() {
  const me = useMe()
  const previewing = preview.use()
  const s = useShop()
  const week = useWeek(s.weekStart)
  const need = useRecentOrders().data.filter((o) => missingPo(o) && o.weekStart <= s.weekStart)
  const w = week.data
  return (
    <Page title={`Hello, ${previewing ? me.name : me.name.split(' ')[0]}`} sub={`Purchasing plan for the week of ${formatDate(s.weekStart, { month: 'long', day: 'numeric' })}`}>
      <Status of={week} empty={<Empty title="This week's plan is not ready yet">Your manager will share it here.</Empty>}>
        {w && <>
          {(w.status === 'draft' || w.status === 'ready') && <Notice>{w.status === 'draft' ? 'Your manager is still preparing this plan. The numbers may change.' : 'This plan is ready for you to look over.'}</Notice>}
          <div className="flex items-center justify-between"><span className="text-muted">Status</span><Badge tone="info">{WEEK_STATUS_LABEL[w.status]}</Badge></div>
          <WeekSummary lines={w.lines} />
          <PdfButtons week={w} big />
          <LinkButton to={`/orders/week/${w.weekStart}`} big>See the full plan</LinkButton>
        </>}
      </Status>
      <LinkButton to="/orders/po" big icon={Hash} variant={need.length ? 'outline' : 'quiet'}>Enter PO numbers{need.length > 0 && ` (${need.length} needed)`}</LinkButton>
      <LinkButton to="/inventory" big icon={Boxes}>View inventory</LinkButton>
      <Button big icon={TriangleAlert} onClick={openReport}>Report low stock</Button>
    </Page>
  )
}
