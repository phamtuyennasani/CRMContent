import { routes } from '@crm/core/mode'
import { Plus } from '@/components/icons'
import { ButtonLink, Topbar } from '@/components/ui'
import styles from './shell.module.css'

export function PageTopbar({ title, canWrite = true }: { title: string, canWrite?: boolean }) {
  return (
    <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: title }]} actions={(
      <>
        <span className={`live-label ${styles.live}`}><span className="pulse-dot" />Trực tiếp</span>
        {canWrite && <ButtonLink href={`${routes.articles}?tao=1`} icon={<Plus />}>Viết bài</ButtonLink>}
      </>
    )} />
  )
}
