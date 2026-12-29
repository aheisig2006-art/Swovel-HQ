import { useNavigate } from 'react-router'
import { BookOpen, ClipboardCheck, ShoppingCart } from 'lucide-react'
import { ROLE_LABEL } from '../../shared/types'
import { preview, type PreviewRole } from '../lib/preview'
import { List, Page, Row } from '../components/ui'

export function Preview() {
  const navigate = useNavigate()
  const open = (role: PreviewRole) => { preview.set(role); void navigate('/') }
  return (
    <Page title="Preview" sub="See the app the way other people see it. Tap anything you like: nothing is saved, and nobody is notified."><List>
      <Row onClick={() => open('closer')} icon={ClipboardCheck} title={ROLE_LABEL.closer} sub="Your real closing checklist and notes" />
      <Row onClick={() => open('supervisor')} icon={ShoppingCart} title={ROLE_LABEL.supervisor} sub="Your real purchasing plan, PO numbers and inventory" />
      <Row onClick={() => open('employee')} icon={BookOpen} title={ROLE_LABEL.employee} sub="Only the files you share with everyone" />
    </List></Page>
  )
}
