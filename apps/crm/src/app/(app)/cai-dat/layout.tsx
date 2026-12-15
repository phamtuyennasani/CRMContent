import { featureMetadata, requirePage } from '@/server/session'
import { settingsDates } from '@/server/settings'
import { SettingsHeader } from './settings-header'
import styles from './settings.module.css'

export const generateMetadata = featureMetadata('settings')

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { env } = await requirePage('settings')
  return (
    <div className={styles.settings}>
      <SettingsHeader mode={env.mode} dates={await settingsDates()} />
      {children}
    </div>
  )
}
