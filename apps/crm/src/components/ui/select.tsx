'use client'

import {
  Children, Fragment, isValidElement, useId, useRef, useState,
  type ComponentProps, type ReactElement, type ReactNode,
} from 'react'
import ReactSelect, { components, createFilter, type GroupBase, type InputProps, type ControlProps, type SelectInstance, type SingleValueProps } from 'react-select'
import { ChevronDown } from '@/components/icons'
import { focusInvalidControl } from './validation'

/**
 * Ô chọn có tìm kiếm (react-select), dùng như thẻ <select>: nhận <option>/<optgroup> làm con,
 * value/defaultValue/name/required/disabled, và onChange(event) với event.target.value.
 * Giá trị được gửi kèm form qua một ô ẩn cùng name.
 */

export type SelectOption = { value: string, label: string, disabled: boolean }
type Group = GroupBase<SelectOption>

export type SelectChange = { target: { value: string, name: string, form: HTMLFormElement | null } }

export type SelectProps = Omit<ComponentProps<'select'>, 'onChange' | 'value' | 'defaultValue' | 'children'> & {
  children?: ReactNode
  value?: string | number | null
  defaultValue?: string | number | null
  onChange?: (event: SelectChange) => void
  placeholder?: string
  /** Hiện giá trị đang chọn theo cách riêng (ví dụ thêm nhãn phụ). */
  renderValue?: (option: SelectOption) => ReactNode
  /** Biểu tượng ở đầu ô. */
  icon?: ReactNode
  /** Kiểu gọn, không viền: dùng cạnh nhãn trường. */
  compact?: boolean
  'data-custom'?: boolean
}

function text(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return text(node.props.children)
  return ''
}

type OptionElement = ReactElement<{ value?: string | number, disabled?: boolean, children?: ReactNode, label?: string }>

function collect(children: ReactNode): (SelectOption | Group)[] {
  const items: (SelectOption | Group)[] = []
  Children.forEach(children, child => {
    if (!isValidElement(child)) return
    const element = child as OptionElement
    if (element.type === Fragment) items.push(...collect(element.props.children))
    else if (element.type === 'optgroup') {
      items.push({ label: element.props.label ?? '', options: collect(element.props.children).flatMap(item => 'options' in item ? item.options : [item]) })
    } else if (element.type === 'option') {
      const label = text(element.props.children)
      items.push({ value: String(element.props.value ?? label), label, disabled: !!element.props.disabled })
    }
  })
  return items
}

const flat = (items: (SelectOption | Group)[]) => items.flatMap(item => 'options' in item ? [...item.options] : [item])

// Cho ô tìm kiếm của react-select nhận thêm aria-describedby từ Field.
function Input(props: InputProps<SelectOption, false, Group>) {
  const { describedBy, mandatory } = props.selectProps as { describedBy?: string, mandatory?: boolean }
  return <components.Input {...props} aria-required={mandatory}
    aria-describedby={[props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined} />
}

// Biểu tượng nằm trước vùng giá trị (vùng này dùng grid để chồng ô tìm lên giá trị đang chọn).
function Control(props: ControlProps<SelectOption, false, Group>) {
  const icon = (props.selectProps as { icon?: ReactNode }).icon
  return <components.Control {...props}>{icon && <span className="select-icon">{icon}</span>}{props.children}</components.Control>
}

function Chevron() {
  return <ChevronDown className="select-chevron" />
}

function Value(props: SingleValueProps<SelectOption, false, Group>) {
  const render = (props.selectProps as { renderValue?: SelectProps['renderValue'] }).renderValue
  return <components.SingleValue {...props}>{render ? render(props.data) : props.children}</components.SingleValue>
}

const filter = createFilter<SelectOption>({ ignoreAccents: true, ignoreCase: true, trim: true, matchFrom: 'any', stringify: option => option.label })

export function Select({
  children, value, defaultValue, onChange, name = '', required, disabled, id, placeholder, renderValue, icon, compact, className = '',
  form, autoFocus, ...rest
}: SelectProps) {
  const instance = useId()
  const options = collect(children)
  const all = flat(options)
  const first = all.find(option => !option.disabled)?.value ?? ''
  const [internal, setInternal] = useState(() => defaultValue != null ? String(defaultValue) : first)
  const controlled = value !== undefined
  // Như <select>: giá trị không có trong danh sách thì chọn mục đầu tiên.
  const raw = controlled ? (value == null ? '' : String(value)) : internal
  const current = all.some(option => option.value === raw) ? raw : controlled ? raw : first
  const selected = all.find(option => option.value === current) ?? null
  const field = useRef<HTMLInputElement>(null)
  const select = useRef<SelectInstance<SelectOption, false, Group>>(null)
  const [missing, setMissing] = useState(false)
  const error = required && !disabled && missing && !current
  const errorId = instance + '-required'

  return (
    <span className={`select-field ${compact ? 'select-compact' : ''} ${className}`} data-custom={rest['data-custom'] || undefined}>
      <ReactSelect<SelectOption, false, Group>
        ref={select}
        instanceId={instance}
        inputId={id}
        options={options}
        value={selected}
        isDisabled={disabled}
        isOptionDisabled={option => option.disabled}
        isSearchable
        tabSelectsValue={false}
        autoFocus={autoFocus}
        placeholder={placeholder ?? 'Chọn…'}
        noOptionsMessage={() => 'Không có kết quả phù hợp'}
        filterOption={filter}
        menuPosition="fixed"
        menuPlacement="auto"
        unstyled
        aria-label={rest['aria-label']}
        aria-invalid={error || rest['aria-invalid']}
        {...({ mandatory: required, describedBy: error ? errorId : rest['aria-describedby'], renderValue, icon } as object)}
        components={{ Input, SingleValue: Value, Control, IndicatorSeparator: null, DropdownIndicator: Chevron }}
        classNames={{
          control: state => `control select-control ${state.isFocused ? 'is-focused' : ''} ${state.isDisabled ? 'is-disabled' : ''}`,
          valueContainer: () => 'select-value',
          placeholder: () => 'select-placeholder',
          menu: () => 'select-menu',
          menuList: () => 'select-list',
          groupHeading: () => 'select-group',
          option: state => `select-option ${state.isFocused ? 'is-focused' : ''} ${state.isSelected ? 'is-selected' : ''} ${state.isDisabled ? 'is-disabled' : ''}`,
          noOptionsMessage: () => 'select-empty',
        }}
        onChange={option => {
          const next = option?.value ?? ''
          // Cập nhật ô gửi kèm form ngay, để onChange gọi requestSubmit() gửi đúng giá trị mới.
          if (field.current) field.current.value = next
          if (!controlled) setInternal(next)
          onChange?.({ target: { value: next, name, form: field.current?.form ?? null } })
        }}
      />
      {required
        ? <input ref={field} className="select-required" tabIndex={-1} aria-hidden="true" name={name || undefined} form={form} required
          disabled={disabled} value={current} onChange={() => undefined} onFocus={() => select.current?.focus()}
          onInvalid={event => {
            setMissing(true)
            focusInvalidControl(event, () => select.current?.focus())
          }} />
        : <input ref={field} type="hidden" name={name || undefined} form={form} disabled={disabled} value={current} />}
      {error && <span className="field-error" role="alert" id={errorId}>Vui lòng chọn một mục.</span>}
    </span>
  )
}
