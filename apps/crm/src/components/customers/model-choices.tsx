import { Alert16 } from '@/components/icons'
import { Checkbox, Notice } from '@/components/ui'
import styles from './forms.module.css'

/** Chọn nhiều model cho gói theo số bài. Model đã chọn nhưng không còn bật vẫn hiện để bỏ chọn được. */
export function ModelChoices({ name, legend, models, selected, empty, error }: {
  name: string, legend: string, models: { code: string, name: string }[], selected: string[], empty: string, error?: string
}) {
  const inactive = selected.filter(code => !models.some(model => model.code === code))
  return <fieldset className={styles.models}>
    <legend>{legend}</legend>
    <div>
      {models.map((model, index) => <Checkbox key={model.code} name={name} value={model.code}
        defaultChecked={selected.includes(model.code)} aria-invalid={index === 0 && !!error}>{model.name}</Checkbox>)}
      {inactive.map(code => <Checkbox key={code} name={name} value={code} defaultChecked>{code} · Không hoạt động</Checkbox>)}
      {!models.length && <Notice tone="warning">{empty}</Notice>}
    </div>
    {error && <span role="alert" className="field-error"><Alert16 />{error}</span>}
  </fieldset>
}
