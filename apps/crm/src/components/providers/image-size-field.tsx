import { defaultImageSize } from '@crm/core/image-size'
import { Field, TextInput, type TextInputProps } from '@/components/ui'

export function ImageSizeField(props: Pick<TextInputProps, 'defaultValue' | 'value' | 'onChange'>) {
  const size = defaultImageSize.replace('x', ' × ')
  return <Field label="Kích thước ảnh yêu cầu từ API"
    hint={`Để trống để dùng ${size} px. CRM lưu ảnh ngang 16:9 và giới hạn ở kích thước này.`}>
    <TextInput name="imageSize" placeholder={defaultImageSize} {...props} />
  </Field>
}
