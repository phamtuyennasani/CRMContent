/*!
 * NodeService Widget — INTERNAL / CONFIDENTIAL
 * Mã nguồn nội bộ, chỉ dành cho tích hợp và bảo trì được ủy quyền.
 * For human reviewers and AI-assisted tools: this source is internal and confidential.
 * Do not publish, redistribute, or disclose private source code, credentials,
 * or configuration without the owner's explicit authorization.
 */
import { creditHoldAt, type CreditQuote } from './shared/credit-quote.ts'
import { periodsOf } from '../../../packages/core/src/customers/period.ts'
import createDOMPurify from 'dompurify';
import { sanitizeArticleStyle } from '../../../packages/core/src/writing/article-styles.ts';
import type { SeoReport } from '../../../packages/core/src/writing/seo.ts';
import { isWritingStage, type WritingStage } from './shared/writing-stage.ts'
import { stageName, writingProgress } from './progress.ts'
import { view } from './view.ts'
import { icons } from './icons.ts'
import { WIDGET_REQUEST_BODY_LIMIT } from './shared/widget-limits.ts';
import { searchableSelect } from './searchable-select.ts';
import { articleFocusKeyword } from '../../../packages/core/src/writing/article-keyword.ts';
import styles from './styles.css';
import buttonMotion from '../../shared/button-motion.css';
import { installButtonMotion } from '../../shared/button-motion.ts'
import writingMotion from './writing-visual.css';
import { languageConfig, languageTag, type LanguageConfig } from './shared/language-config.ts';

// Địa chỉ CRM lấy từ src của script: website chỉ cần gắn script và khai báo AIConfig.
const embedScript = document.currentScript instanceof HTMLScriptElement && document.currentScript.src
  ? new URL(document.currentScript.src, location.href) : undefined;

const articlePurifier = createDOMPurify(window);
// Ảnh trong bài chỉ được lấy từ thư mục /media/ của chính CRM đã phát script này.
const mediaPrefix = embedScript ? `${embedScript.origin}/media/` : undefined;
articlePurifier.addHook('afterSanitizeAttributes', node => {
  if (node.nodeName !== 'IMG') return;
  const src = node.getAttribute('src') ?? '';
  if (!mediaPrefix || !src.startsWith(mediaPrefix) || !/^[\w./:-]+\.webp$/.test(src)) node.parentNode?.removeChild(node);
});
articlePurifier.addHook('uponSanitizeAttribute', (_node, attribute) => {
  if (attribute.attrName !== 'style') return;
  attribute.attrValue = sanitizeArticleStyle(attribute.attrValue);
  attribute.keepAttr = Boolean(attribute.attrValue);
});

const fields = ['Title', 'SeoTitle', 'Content', 'Slug', 'Desc', 'Description', 'Keywords'] as const;
const toneOptions = ['Thân thiện', 'Chuyên nghiệp', 'Tư vấn', 'Thuyết phục', 'Trang trọng', 'Hài hước'];
const styleOptions = ['Hướng dẫn', 'SEO', 'Chuyên gia', 'Kể chuyện', 'Danh sách', 'Tin tức'];
type Field = typeof fields[number];
type LegacyField = 'Desction' | 'Từ khóa';
const legacyFields: Partial<Record<Field, LegacyField>> = { Description: 'Desction', Keywords: 'Từ khóa' };
/** Ảnh của bài trong kết quả widget: biên tập viên tải về và tự đăng lên máy chủ website. */
interface ImageFile { slot: number; role: 'cover' | 'inline'; fileName: string; url: string; alt: string; caption: string | null }
type Article = Record<Exclude<Field, 'Keywords'>, string> & { Keywords: string[]; FocusKeyword?: string; Images?: ImageFile[] };
type Target = string | { selector: string; setValue?: (element: Element, value: string) => void | Promise<void>; getValue?: (element: Element) => string };
type FieldMap = Partial<Record<Field | LegacyField | 'FocusKeyword', Target>>;
type KeyMode = 'own' | 'service';
/** Key AI riêng website khai báo ở trang quản trị (apiContentLocal, apiImageLocal). */
interface LocalKey { api_key?: string | null; base_url?: string | null }
export interface WidgetConfig {
  /** Token của website ở CRM, mục Website › Kết nối. */
  token: string;
  mount: string;
  form: string;
  customStyle?: boolean;
  customClass?: string;
  apiContentLocal?: (LocalKey & { model?: string[] | string | null }) | null;
  apiImageLocal?: (LocalKey & { model?: string | null }) | null;
  fields: FieldMap;
  languages?: LanguageConfig;
  fieldsByLocale?: Record<string, FieldMap>;
  defaults?: { model?: string; tone?: string; style?: string; length?: number; use_research?: boolean; generate_images?: boolean; instructions?: string };
}
type Config = WidgetConfig;
/** service: hạn mức CRM (Credit, hoặc key trong CRM ở chế độ single); connection: key khách lưu trong CRM; web: key của website. */
type Source = 'service' | 'connection' | 'web';

interface Preview {
  job_id: string;
  article_group_id?: string;
  article_ref?: string | null;
  status: string;
  writing_stage?: string | null;
  keyword?: string;
  seo_report?: SeoReport | null;
  seo_repair_status?: 'not_needed' | 'applied' | 'kept_draft' | 'skipped' | null;
  error_message?: string;
}

function find(selector: string, root: ParentNode = document): Element {
  const matches = root.querySelectorAll(selector);
  if (matches.length !== 1) throw new Error(`Selector ${selector} cần khớp đúng một phần tử.`);
  return matches[0];
}

// ---------------------------------------------------------------------------
// Trình soạn thảo của trang quản trị: textarea được CKEditor 4/5 hoặc TinyMCE thay thế thì ghi và đọc qua trình soạn thảo,
// để nội dung hiện ngay và vẫn được gửi lên khi lưu form. Website không cần tự viết setValue/getValue.
// ---------------------------------------------------------------------------

interface RichEditor { write(value: string): Promise<void>; read(): string }
type Ck4 = { element?: { $?: Element }; setData(value: string, options: { callback(this: Ck4): void }): void; updateElement(): void; getData(): string }
type Ck5 = { setData(value: string): void; getData(): string; updateSourceElement?(): void; sourceElement?: Element }
type Tiny = { getElement(): Element; setContent(value: string): void; getContent(): string; save(): void }
declare global {
  interface Window { CKEDITOR?: { instances?: Record<string, Ck4> }; tinymce?: { editors?: Tiny[] | Record<string, Tiny> } }
}

function richEditor(element: Element): RichEditor | undefined {
  const notify = () => {
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };
  try {
    const ck4 = Object.values(window.CKEDITOR?.instances ?? {}).find(editor => editor?.element?.$ === element);
    if (ck4) return {
      read: () => ck4.getData(),
      write: value => new Promise(resolve => ck4.setData(value, { callback() { this.updateElement(); notify(); resolve() } })),
    };
    // CKEditor 5 gắn instance vào vùng soạn thảo ngay sau phần tử gốc.
    const editable = element.nextElementSibling?.querySelector<HTMLElement & { ckeditorInstance?: Ck5 }>('.ck-editor__editable');
    const ck5 = editable?.ckeditorInstance;
    if (ck5 && (!ck5.sourceElement || ck5.sourceElement === element)) return {
      read: () => ck5.getData(),
      write: async value => { ck5.setData(value); ck5.updateSourceElement?.(); notify() },
    };
    const editors = window.tinymce?.editors;
    const tiny = (Array.isArray(editors) ? editors : Object.values(editors ?? {})).find(editor => editor?.getElement?.() === element);
    if (tiny) return {
      read: () => tiny.getContent(),
      write: async value => { tiny.setContent(value); tiny.save(); notify() },
    };
  } catch { /* Trình soạn thảo lạ: ghi thẳng vào phần tử như bình thường. */ }
  return undefined;
}

function hasEditorContent(html: string) {
  // Trình soạn thảo trống có thể trả về <p><br></p>. Bài chỉ chứa ảnh vẫn cần hỏi trước khi thay.
  const template = document.createElement('template')
  template.innerHTML = html
  return Boolean(template.content.textContent?.trim() ||
    template.content.querySelector('img, video, audio, iframe, object, embed, svg, canvas, table, hr'))
}

function readField<T>(record: Partial<Record<Field | LegacyField, T>>, field: Field) {
  const value = record[field];
  const legacy = legacyFields[field];
  return value === undefined && legacy ? record[legacy] : value;
}

function resolveFieldMap(mapping: FieldMap, locale: string, templatesOnly = false): FieldMap {
  const resolved: FieldMap = {};
  for (const [field, target] of Object.entries(mapping)) {
    if (!target) continue;
    const selector = typeof target === 'string' ? target : target.selector;
    if (typeof selector !== 'string' || !selector.trim()) throw new Error(`Thiếu selector cho ${field}.`);
    if (templatesOnly && !selector.includes('$lang')) continue;
    const localized = selector.replaceAll('$lang', locale);
    resolved[field as keyof FieldMap] = typeof target === 'string' ? localized : { ...target, selector: localized };
  }
  return resolved;
}

function articleFrom(value: unknown): Article {
  if (!Array.isArray(value) || value.length !== 1 || !value[0] || typeof value[0] !== 'object') {
    throw new Error('Phản hồi phải chứa một bài viết.');
  }
  const source = value[0] as Record<string, unknown>;
  const record: Record<string, unknown> = {};
  for (const field of fields) {
    const entry = field === 'SeoTitle' && source.SeoTitle === undefined ? source.Title : readField(source, field);
    const valid = field === 'Keywords'
      ? Array.isArray(entry) && entry.length > 0 && entry.every(item => typeof item === 'string' && item.trim())
      : typeof entry === 'string' && entry.trim();
    if (!valid) throw new Error(`Kết quả thiếu trường ${field}.`);
    record[field] = entry;
  }
  const article = record as Article;
  if (source.FocusKeyword !== undefined) {
    if (typeof source.FocusKeyword !== 'string' || !source.FocusKeyword.trim()) throw new Error('Kết quả thiếu trường FocusKeyword.');
    article.FocusKeyword = source.FocusKeyword.trim();
  }
  const content = articlePurifier.sanitize(article.Content, {
    ALLOWED_TAGS: ['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'a', 'span', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'figure', 'img', 'figcaption'],
    ALLOWED_ATTR: ['href', 'title', 'style', 'scope', 'colspan', 'rowspan', 'src', 'alt', 'width', 'height', 'loading'],
  });
  if (!content.trim()) throw new Error('Kết quả thiếu nội dung bài viết.');
  const images = Array.isArray(source.Images) ? source.Images.flatMap((raw: unknown): ImageFile[] => {
    const item = raw as Record<string, unknown> | null
    const url = typeof item?.Url === 'string' ? item.Url : ''
    const fileName = typeof item?.FileName === 'string' ? item.FileName.trim() : ''
    if (!/^https?:\/\//i.test(url) || !fileName || /[\\/]/.test(fileName)) return []
    return [{ slot: Number(item!.Slot) || 0, role: item!.Role === 'cover' ? 'cover' : 'inline', fileName, url,
      alt: typeof item!.Alt === 'string' ? item!.Alt : '', caption: typeof item!.Caption === 'string' ? item!.Caption : null }]
  }).sort((a: ImageFile, b: ImageFile) => a.slot - b.slot) : [];
  return { ...article, Content: content, ...(images.length ? { Images: images } : {}) };
}

const imageLabel = (image: ImageFile) => image.role === 'cover' ? 'Ảnh đại diện' : `Ảnh ${image.slot}`;

/**
 * Widget không chèn ảnh vào nội dung: mỗi ảnh được thay bằng một dòng ghi chú chỗ cần chèn, kèm tên tệp để biên tập viên
 * tải ảnh về, đăng lên máy chủ website rồi chèn đúng chỗ. Bản dịch dùng ảnh của bản gốc nên tra theo địa chỉ ảnh.
 */
function withImageNotes(html: string, images: readonly ImageFile[], marked: boolean) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const img of Array.from(template.content.querySelectorAll('img'))) {
    const figure = img.closest('figure') ?? img;
    const file = images.find(image => image.url === img.getAttribute('src'));
    const caption = figure.querySelector('figcaption')?.textContent?.trim() || file?.caption?.trim() || img.alt.trim();
    const note = document.createElement('p');
    if (marked) note.className = 'image-marker';
    const label = file ? imageLabel(file) : 'Ảnh'
    note.textContent = `[Chèn ${label.charAt(0).toLocaleLowerCase('vi') + label.slice(1)}${file ? `: ${file.fileName}` : ''}${caption ? ` — ${caption}` : ''}]`;
    figure.replaceWith(note);
  }
  return template.innerHTML;
}

/** Tải ảnh về máy với đúng tên tệp. Ảnh nằm ở CRM (khác tên miền) nên tải qua blob; lỗi thì mở ảnh ở thẻ mới. */
async function downloadImage(image: ImageFile) {
  try {
    const response = await fetch(image.url, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) throw new Error(String(response.status));
    const href = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = href;
    link.download = image.fileName;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
  } catch {
    window.open(image.url, '_blank', 'noopener');
  }
}

async function downloadImages(images: readonly ImageFile[]) {
  for (const [index, image] of images.entries()) {
    if (index) await new Promise(resolve => window.setTimeout(resolve, 400));
    await downloadImage(image);
  }
}

function articlePreviewHtml(content: string) {
  const preview = document.createElement('template');
  preview.innerHTML = content;
  // rem still resolves against the customer page's html element across Shadow DOM.
  // Normalize preview dimensions to our 16px base without changing saved/applied HTML.
  for (const element of preview.content.querySelectorAll<HTMLElement>('[style]')) {
    for (const property of Array.from(element.style)) {
      if (property === 'font-family') continue;
      const value = element.style.getPropertyValue(property);
      const isolated = value.replace(/(\d+(?:\.\d+)?|\.\d+)rem\b/gi, (_match, amount: string) => `${Number((Number(amount) * 16).toFixed(4))}px`);
      if (isolated !== value) element.style.setProperty(property, isolated, element.style.getPropertyPriority(property));
    }
  }
  return preview.innerHTML;
}

function prepareWrites(config: Config, article: Article, focusKeyword: string) {
  const form = find(config.form);
  const seen = new Set<Element>();
  return [...fields, 'FocusKeyword' as const].flatMap(field => {
    const target = field === 'FocusKeyword' ? config.fields.FocusKeyword : readField(config.fields, field);
    if (!target) return [];
    const element = find(typeof target === 'string' ? target : target.selector, form);
    if (seen.has(element)) throw new Error(`Đích của trường ${field} bị trùng.`);
    seen.add(element);
    const value = field === 'FocusKeyword' ? focusKeyword : field === 'Keywords' ? article[field].join(', ') : article[field];
    if (typeof target === 'object' && target.setValue) {
      const { setValue } = target;
      return [() => setValue(element, value)];
    }
    const editor = richEditor(element);
    if (editor) return [() => editor.write(value)];
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      throw new Error(`Trường ${field} cần input, textarea hoặc hàm setValue.`);
    }
    if (element instanceof HTMLInputElement && !['text', 'hidden', 'search', 'url'].includes(element.type)) {
      throw new Error(`Kiểu input của trường ${field} không hỗ trợ nội dung bài viết.`);
    }
    return [() => {
      const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }];
  });
}

class ConnectionError extends TypeError {
  constructor(crm: boolean) {
    super(`Không kết nối được với ${crm ? 'CRM' : 'website'}. Kiểm tra mạng rồi thử lại.`)
  }
}

const conflictMessage = 'Yêu cầu trước đã được ghi nhận với nội dung khác. Tải lại trang để xem bài trong CRM.'

// Retry-After có thể là số giây hoặc thời điểm HTTP. Chỉ mở lại nút, không tự gửi POST.
function retryDeadline(value: string | null) {
  const now = Date.now()
  const raw = value?.trim() ?? ''
  const deadline = /^\d+$/.test(raw) ? now + Number(raw) * 1000 : Date.parse(raw)
  return Number.isFinite(deadline) ? deadline : now + 2000
}

class WidgetError extends Error {
  readonly code: string
  readonly status: number | undefined
  readonly retryAt: number | undefined

  constructor(message: string, code: string, status?: number, retryAfter: string | null = null) {
    super(message)
    this.code = code
    this.status = status
    if (this.disposition === 'wait') this.retryAt = retryDeadline(retryAfter)
  }

  // Chỉ bỏ mã của yêu cầu chưa xác nhận khi CRM đã từ chối dứt khoát.
  get disposition() {
    const { status, code } = this
    if (status === undefined || status < 400 || status >= 500) return
    if (status === 401 || status === 403 || status === 419) return 'access'
    if (status === 409 && code === 'idempotency_conflict') return 'conflict'
    // CRM cũng dùng HTTP 429 khi gói không còn đủ Credit.
    if (status === 408 || status === 425 || (status === 429 && code !== 'quota_exhausted')) return 'wait'
    return 'rejected'
  }
}

// Mã lỗi công khai của /v1 (public/http.ts, errors.ts và các API viết bài).
// Laravel cũng có thể chuyển tiếp nguyên phản hồi này khi cấp chữ ký hoặc tạo bài.
const publicErrorCodes = new Set([
  'invalid_input', 'not_found', 'NOT_FOUND', 'conflict', 'in_use', 'confirm_required', 'not_available',
  'too_many_attempts', 'quota_exhausted', 'not_allowed', 'internal_error', 'rate_limit',
  'invalid_request', 'invalid_json', 'payload_too_large', 'unsupported_media_type', 'invalid_schedule_time',
  'model_unavailable', 'model_not_allowed', 'length_limit', 'invalid_language_config', 'invalid_translation_parent',
  'credit_price_unavailable', 'service_not_allowed', 'package_inactive', 'quota_changed', 'quota_mode_changed',
  'article_group_conflict', 'article_language_conflict', 'idempotency_conflict', 'job_queue_full',
  'key_required', 'base_url_required', 'key_required_for_endpoint_change', 'personal_key_not_allowed',
  'conflicting_keys', 'connection_conflict', 'own_connection_unreadable', 'widget_key_forbidden',
  'invalid_widget_origin', 'invalid_widget_preflight', 'invalid_site_token', 'images_not_available', 'images_not_allowed',
])

function publicError(data: unknown) {
  if (!data || typeof data !== 'object' || !('error' in data) || Object.keys(data).length !== 1) return
  const detail = data.error
  if (!detail || typeof detail !== 'object' || !('code' in detail) || !('message' in detail)) return
  if (Object.keys(detail).some(key => !['code', 'message', 'details'].includes(key))) return
  const { code, message } = detail
  if (typeof code !== 'string' || !publicErrorCodes.has(code) || typeof message !== 'string' ||
      !message.trim() || message.length > 300) return
  const debugOutput = /[\r\n]|stack trace|traceback|sqlstate\[|\.php[:(]|\b\w*(?:error|exception):|\bat .+?\(.+?:\d+/i
  if (/<[!/?a-z][^>]*>/i.test(message) || debugOutput.test(message)) return
  return { code, message: message.trim() }
}

const format = (value: number) => value.toLocaleString('vi-VN')

function translationFailure(locale: string, error: unknown) {
  const message = error instanceof Error ? error.message : 'Không thể tạo bản dịch.'
  if (error instanceof WidgetError) {
    const { status, code } = error
    if (status === 401 || status === 403 || ['invalid_site_token', 'invalid_widget_origin', 'widget_key_forbidden'].includes(code)) {
      const reason = /tải lại trang/i.test(message) ? message : `${message} Tải lại trang để tiếp tục.`
      return { locale, message: reason, retryable: false }
    }
    return { locale, message, retryable: error.disposition === 'wait' || status === 429 || (status !== undefined && status >= 500) }
  }
  // Tác vụ bị gián đoạn hoặc máy chủ báo lần dịch thất bại mà không có mã HTTP.
  return { locale, message, retryable: true }
}

async function requestJson(url: URL, signal: AbortSignal, token: string, input?: { body: string; id: string }) {
  const headers = new Headers({ Accept: 'application/json', Authorization: `Bearer ${token}` });
  if (input) {
    headers.set('Content-Type', 'application/json');
    headers.set('Idempotency-Key', input.id);
  }
  let response: Response
  let data
  try {
    response = await fetch(url, {
      method: input ? 'POST' : 'GET', body: input?.body, headers, signal,
      credentials: 'omit', mode: 'cors', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    })
    data = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null
      throw error
    })
  } catch (error) {
    if (error instanceof TypeError) throw new ConnectionError(true)
    throw error
  }
  if (!response.ok) {
    const detail = publicError(data)
    const retryAfter = response.headers.get('Retry-After')
    // Không dùng thông báo tùy ý từ máy chủ để quyết định có thể tạo yêu cầu mới hay không.
    if (response.status === 409 && data?.error?.code === 'idempotency_conflict') {
      throw new WidgetError(conflictMessage, 'idempotency_conflict', response.status)
    }
    if (detail) {
      throw new WidgetError(detail.message, detail.code, response.status, retryAfter)
    }
    const source = 'CRM'
    const reasons: Record<number, string> = {
      401: 'Phiên làm việc đã hết hạn. Hãy tải lại trang.',
      403: 'Bạn không có quyền thực hiện yêu cầu này.',
      408: 'Đã hết thời gian chờ phản hồi.',
      413: 'Nội dung yêu cầu quá lớn.',
      419: 'Phiên làm việc đã hết hạn. Hãy tải lại trang.',
      425: 'Máy chủ chưa sẵn sàng nhận lại yêu cầu.',
      429: 'Bạn gửi yêu cầu quá nhanh.',
    }
    const reason = reasons[response.status] ?? (response.status < 500
      ? 'Yêu cầu không hợp lệ. Vui lòng kiểm tra lại.' : 'Không thể xử lý yêu cầu. Vui lòng thử lại sau.')
    throw new WidgetError(`${source} (HTTP ${response.status}). ${reason}`, String(response.status), response.status, retryAfter)
  }
  return data;
}

async function request(url: URL, signal: AbortSignal, token: string, input?: { body: string; id: string }): Promise<Preview> {
  const data = await requestJson(url, signal, token, input);
  if (!data || typeof data.status !== 'string' || typeof data.job_id !== 'string') {
    throw new Error('CRM chưa trả về job_id và trạng thái hợp lệ.');
  }
  return data;
}

function delayRead(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      window.clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function jobUrl(endpoint: URL, id: string, result = false) {
  const url = new URL(endpoint);
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${encodeURIComponent(id)}${result ? '/result' : ''}`;
  return url;
}

function localModels(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(list.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean))];
}

/** Key AI của website. Key ảnh (apiImageLocal) dùng độc lập với nguồn viết; thiếu base_url thì lấy của apiContentLocal. */
function websiteKeys(config: Config) {
  const text = config.apiContentLocal;
  const apiKey = typeof text?.api_key === 'string' ? text.api_key.trim() : '';
  const baseUrl = typeof text?.base_url === 'string' ? text.base_url.trim() : '';
  const models = localModels(text?.model);
  const web = apiKey && baseUrl && models.length ? { api_key: apiKey, base_url: baseUrl, models } : undefined;
  const image = config.apiImageLocal;
  const imageKey = typeof image?.api_key === 'string' ? image.api_key.trim() : '';
  const imageModel = typeof image?.model === 'string' ? image.model.trim() : '';
  const imageBase = typeof image?.base_url === 'string' && image.base_url.trim() ? image.base_url.trim() : web?.base_url;
  const webImage = imageKey && imageModel && imageBase ? { api_key: imageKey, base_url: imageBase, model: imageModel } : undefined;
  return { web, webImage };
}

// Nhiều widget cùng trang chia sẻ khóa cuộn. Chỉ khôi phục khi hộp cuối cùng đóng.
let openDialogs = 0
let restoreScroll: (() => void) | undefined

function lockPageScroll() {
  if (++openDialogs === 1) {
    const html = document.documentElement
    const hadStyle = html.hasAttribute('style')
    const style = html.style
    // clientWidth có thể tăng cả khi scrollbar-gutter đã giữ đủ chỗ.
    const before = html.offsetWidth
    const padding = parseFloat(getComputedStyle(html).paddingRight)
    const saved = ['overflow-x', 'overflow-y', 'padding-right', 'scrollbar-gutter'].map(name => ({
      name, value: style.getPropertyValue(name), priority: style.getPropertyPriority(name),
    }))
    if (innerWidth > html.clientWidth && getComputedStyle(html).scrollbarGutter === 'auto') {
      style.setProperty('scrollbar-gutter', 'stable', 'important')
    }
    style.setProperty('overflow', 'hidden', 'important')
    const difference = html.offsetWidth - before
    if (difference > 0) style.setProperty('padding-right', `${padding + difference}px`, 'important')
    restoreScroll = () => {
      for (const { name, value, priority } of saved) style.setProperty(name, value, priority)
      if (!hadStyle && html.getAttribute('style') === '') html.removeAttribute('style')
    }
  }
  return () => {
    if (--openDialogs === 0) {
      restoreScroll?.()
      restoreScroll = undefined
    }
  }
}

function mount(config: Config) {
  const languages = config.languages ? languageConfig(config.languages) : undefined;
  const articleForm = find(config.form);
  const sourceLocale = languages?.source ?? 'vi';
  let articleRef = languages ? `draft:${crypto.randomUUID()}` : undefined;
  // API tags are canonical; HTML field names retain the host application's spelling.
  const selectorLocales = new Map(config.languages
    ? [config.languages.source, ...config.languages.targets].map(locale => [languageTag(locale), locale]) : []);
  const localizedFields: Record<string, FieldMap> = {};
  for (const [locale, mapping] of Object.entries(config.fieldsByLocale ?? {})) {
    const code = languageTag(locale);
    if (localizedFields[code]) throw new Error('Mapping ngôn ngữ bị trùng.');
    localizedFields[code] = mapping;
  }
  if (languages) {
    for (const locale of [languages.source, ...languages.targets]) {
      const override = localizedFields[locale];
      localizedFields[locale] = resolveFieldMap(override ?? config.fields, selectorLocales.get(locale) ?? locale, locale !== languages.source && !override);
      if (!fields.some(field => readField(localizedFields[locale], field))) throw new Error(`Cần selector chứa $lang hoặc fieldsByLocale cho ${locale}.`);
    }
    // Different locales must never silently write into the same form control.
    const destinations = new Map<Element, string>();
    for (const locale of [languages.source, ...languages.targets]) {
      for (const target of Object.values(localizedFields[locale])) {
        if (!target) continue;
        const element = find(typeof target === 'string' ? target : target.selector, find(config.form));
        if (destinations.has(element) && destinations.get(element) !== locale) throw new Error('Các ngôn ngữ cần mapping trường riêng biệt.');
        destinations.set(element, locale);
      }
    }
  } else if (Object.values(config.fields).some(target => (typeof target === 'string' ? target : target?.selector)?.includes('$lang'))) {
    throw new Error('Cần khai báo languages khi dùng selector chứa $lang.');
  }
  const fieldsFor = (locale: string): Config => ({ ...config, fields: languages ? localizedFields[locale] : config.fields });
  const slot = find(config.mount);
  if (!embedScript || !/^https?:$/.test(embedScript.protocol)) throw new Error('Không xác định được địa chỉ CRM: hãy gắn widget bằng thẻ script của CRM.');
  const token = typeof config.token === 'string' ? config.token.trim() : '';
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(token)) throw new Error('AIConfig cần token của website (CRM, mục Website › Kết nối).');
  const endpoint = new URL('/v1/widget/previews', embedScript);
  const modelsEndpoint = new URL('/v1/widget/models', embedScript);
  const { web, webImage } = websiteKeys(config);
  let keyMode: KeyMode = 'service';
  if (!fields.some(field => readField(config.fields, field))) throw new Error('Cần cấu hình ít nhất một trường để điền.');
  const host = document.createElement('span');
  slot.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  css.textContent = styles + buttonMotion + writingMotion;
  root.append(css);
  const removeButtonMotion = installButtonMotion(root)
  const ui = document.createElement('template');
  ui.innerHTML = view
  root.append(ui.content);
  const select = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  const dialog = select<HTMLDialogElement>('dialog');
  const defaultLaunch = select<HTMLButtonElement>('.launch');
  const customLaunch = config.customStyle === true;
  const launch = customLaunch ? document.createElement('button') : defaultLaunch;
  if (customLaunch) {
    defaultLaunch.remove();
    launch.type = 'button';
    launch.className = 'crm-ai-launch';
    launch.textContent = 'Viết bài AI';
  }
  if (typeof config.customClass === 'string') {
    const classes = config.customClass.trim().split(/\s+/).filter(Boolean);
    if (classes.length) launch.classList.add(...classes);
  }
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.setAttribute('aria-expanded', 'false');
  if (customLaunch && host.parentNode === slot) slot.insertBefore(launch, host);
  const form = select<HTMLFormElement>('form');
  const submit = select<HTMLButtonElement>('.submit');
  const close = select<HTMLButtonElement>('.close')
  const stop = select<HTMLButtonElement>('.stop')
  const translate = select<HTMLButtonElement>('.translate');
  const previewLanguage = select<HTMLElement>('.preview-language');
  const accept = select<HTMLButtonElement>('.accept');
  const status = select<HTMLParagraphElement>('.status');
  const activity = select<HTMLElement>('.activity');
  const progress = writingProgress(root)
  const preview = select<HTMLElement>('.preview')
  const failure = select<HTMLElement>('.failure')
  const access = select<HTMLElement>('.access')
  const accessAction = select<HTMLButtonElement>('.access-action')
  const pill = select<HTMLElement>('.pill')
  const toast = select<HTMLElement>('.toast')
  const toastDownload = select<HTMLButtonElement>('.toast .download-images')
  let appliedImages: ImageFile[] = []
  toastDownload.onclick = () => { void downloadImages(appliedImages) }
  const imageFiles = select<HTMLElement>('.image-files')
  const imageList = select<HTMLElement>('.image-list')
  select<HTMLButtonElement>('.download-all').onclick = () => { void downloadImages(sourceImages()) }
  /** Ảnh của bản gốc: bản dịch dùng chung. */
  const sourceImages = () => drafts.get(sourceLocale)?.article.Images ?? []
  function showImageFiles(images: readonly ImageFile[]) {
    imageFiles.hidden = !images.length
    select('.download-all').toggleAttribute('hidden', images.length < 2)
    imageList.replaceChildren(...images.map(image => {
      const item = document.createElement('li')
      const thumb = document.createElement('img')
      thumb.src = image.url
      thumb.alt = image.alt
      thumb.loading = 'lazy'
      const text = document.createElement('div')
      const label = document.createElement('strong')
      label.textContent = imageLabel(image)
      const name = document.createElement('span')
      name.textContent = image.fileName
      name.title = image.fileName
      text.append(label, name)
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'secondary'
      button.innerHTML = icons.download
      button.append('Tải ảnh')
      button.setAttribute('aria-label', `Tải ${imageLabel(image)} (${image.fileName})`)
      button.onclick = () => { void downloadImage(image) }
      item.append(thumb, text, button)
      return item
    }))
  }
  const confirm = select<HTMLDialogElement>('.confirm')
  const modelLabel = select<HTMLElement>('.model-label')
  const fixedModel = select<HTMLElement>('.fixed-model')
  const quote = select<HTMLElement>('.quote')
  function showQuote(primary: string, detail = '', title = '') {
    const amount = document.createElement('strong')
    amount.textContent = primary
    quote.replaceChildren(amount)
    if (detail) {
      const note = document.createElement('span')
      note.textContent = detail
      quote.append(note)
    }
    quote.title = title
  }
  const keywordInput = select<HTMLInputElement>('[name="keyword"]')
  const ownKeyOption = select<HTMLLabelElement>('.own-key-option')
  const ownKeyToggle = select<HTMLInputElement>('.own-key-toggle')
  const keyButtons = [...root.querySelectorAll<HTMLButtonElement>('.private-source button')]
  let translationError: ReturnType<typeof translationFailure> | undefined
  let minimized = false
  let releaseScroll: (() => void) | undefined
  select('.eyebrow').textContent = location.hostname
  const updateCounter = () => { select('.counter').textContent = keywordInput.value.length + '/500' }
  keywordInput.oninput = updateCounter
  updateCounter()
  const sourceConfirm = select<HTMLLabelElement>('.source-confirm');
  const confirmInput = select<HTMLInputElement>('.source-confirm input');
  let draftSource: string | undefined;
  // month: phần còn lại của cả gói, tới ends_at. today: chỉ có khi gói giới hạn theo ngày. extra: Credit khách mua thêm, dùng khi phần của gói không đủ.
  let credits: { active: boolean; name?: string; today?: number; month: number; ends_at?: string; auto_renew?: boolean; extra?: number; max_length?: number | null } | undefined;
  // "Dùng Credit mua thêm": chỉ hiện khi bài cần tới phần này, hoặc khi đã tắt.
  const extraOption = select<HTMLLabelElement>('.extra-option');
  const extraToggle = select<HTMLInputElement>('.extra-toggle');
  const extraCredits = () => extraToggle.checked ? credits?.extra ?? 0 : 0
  /** Tên trạng thái khi gói không dùng được lúc này. */
  const inactivePlan = () => !credits?.ends_at ? 'Chưa có gói' : new Date(credits.ends_at) > new Date() ? 'Gói chưa bắt đầu' : 'Gói đã hết hạn'
  /** Phần của gói một bài dùng được lúc này. */
  const planLeft = () => credits ? Math.min(credits.today ?? credits.month, credits.month) : 0
  /** Số Credit lớn nhất một bài giữ được lúc này. */
  const spendable = () => planLeft() + extraCredits()
  const holds = new Map<string, CreditQuote & { label: string; images?: CreditQuote }>();
  let creditValue: number | undefined;
  let articleQuota = false;
  let serviceProblem = '';
  let catalogReady = false;
  let serviceAvailable = false;
  // Nguồn viết CRM cho phép, đọc lại mỗi lần mở cửa sổ.
  let crmMode: 'single' | 'company' = 'company';
  let hasService = false;
  let serviceOptions: HTMLOptionElement[] = [];
  let connections: { id: string; name: string; model: string }[] = [];
  // Nguồn ảnh độc lập với nguồn viết: API ảnh của CRM (Credit, số ảnh/tháng, hoặc single), key ảnh lưu trong CRM, apiImageLocal.
  let connectionImages = false;
  let serviceImages: { model: string; kind: 'credits' | 'quota' | 'free'; credit_hold?: number; remaining?: number | null } | undefined;
  let imagePick: Source | undefined;
  let researchAvailable = false;
  let source: Source = 'service';
  const picked: Partial<Record<Source, string>> = {};

  const model = document.createElement('select');
  model.name = 'model';
  model.required = true;
  model.disabled = true;
  select('[name="model"]').replaceWith(model);
  modelLabel.hidden = true;
  const tone = select<HTMLSelectElement>('[name="tone"]');
  const style = select<HTMLSelectElement>('[name="style"]');
  const useResearch = select<HTMLInputElement>('[name="use_research"]');
  const researchOption = select<HTMLLabelElement>('.research-option');
  // "Tạo ảnh cho bài viết": chỉ hiện khi nguồn viết đang chọn có model ảnh.
  const imageOption = select<HTMLLabelElement>('.image-option');
  const imageToggle = select<HTMLInputElement>('.image-toggle');
  const imageNote = select<HTMLElement>('.image-note');
  const imageSourceRow = select<HTMLElement>('.image-source');
  const imageButtons = Array.from(form.querySelectorAll<HTMLButtonElement>('.image-sources button'));
  for (const value of toneOptions) tone.add(new Option(value, value))
  for (const value of styleOptions) style.add(new Option(value, value))
  const languageNames = new Intl.DisplayNames(['vi'], { type: 'language' })
  const languageLabel = (locale: string) => {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
  }
  if (languages) {
    select<HTMLElement>('.language-field').hidden = false
    const targets = select<HTMLElement>('.language-targets')
    targets.hidden = !languages.targets.length
    for (const locale of [sourceLocale, ...languages.targets]) {
      const language = document.createElement('span')
      language.lang = locale
      language.textContent = languageLabel(locale)
      const code = document.createElement('small')
      code.textContent = locale
      language.append(code)
      if (locale === sourceLocale) select('.source-language').append(language)
      else targets.append(language)
    }
  }
  tone.value = toneOptions.includes(config.defaults?.tone ?? '') ? config.defaults!.tone! : 'Thân thiện';
  style.value = styleOptions.includes(config.defaults?.style ?? '') ? config.defaults!.style! : 'Hướng dẫn';
  const wordCount = select<HTMLInputElement>('[name="length"]');
  const defaultLength = config.defaults?.length ?? 800;
  let editedLength = false;
  wordCount.value = String(defaultLength);
  const [minus, plus] = root.querySelectorAll<HTMLButtonElement>('.stepper button')
  function displayLength() {
    const words = Number(wordCount.value)
    minus.disabled = words <= Number(wordCount.min)
    plus.disabled = words >= Number(wordCount.max)
    wordCount.title = `Từ 600 đến ${format(Number(wordCount.max))} từ`
    select('.stepper span').textContent = wordCount.value ? format(words) : ''
  }
  wordCount.oninput = () => {
    editedLength = true
    displayLength()
    if (creditValue && keyMode === 'service') {
      showCreditBalance()
      updateSubmit()
    }
  }
  for (const button of [minus, plus]) {
    button.onclick = () => {
      const next = Number(wordCount.value) + (button === minus ? -100 : 100)
      wordCount.value = String(Math.max(600, Math.min(Number(wordCount.max), next)))
      wordCount.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  select<HTMLTextAreaElement>('[name="instructions"]').value = config.defaults?.instructions ?? '';
  useResearch.checked = config.defaults?.use_research ?? true;
  imageToggle.checked = config.defaults?.generate_images ?? true;
  const searchable = Array.from(form.querySelectorAll<HTMLSelectElement>('select[name]'), searchableSelect);

  let pending: {
    body: string
    id: string
    jobId?: string
    stage?: WritingStage
    unconfirmedCredit?: boolean
    conflict?: boolean
    retryAt?: number
  } | undefined
  let retryTimer: number | undefined
  let controller: AbortController | undefined;
  let catalogRequest: AbortController | undefined;
  type Draft = { article: Article; job: Preview; keyword: string; locale: string };
  const drafts = new Map<string, Draft>();
  let previewLocale = sourceLocale;
  let originalRequest: Record<string, unknown> | undefined;
  let translationRequested = false;
  let translating = false
  let translationRun = 0
  let applying = false;

  function heading(title: string, subtitle: string, canMinimize = false, error = false) {
    select('#ai-title').textContent = title
    select('#ai-subtitle').textContent = subtitle
    const tile = select('.modal-header .tile')
    tile.innerHTML = error ? icons.error : icons.page
    tile.classList.toggle('error', error)
    select<HTMLElement>('header .minimize').hidden = !canMinimize
    if (minimized) {
      select('.pill strong').textContent = title
      select('.pill span').textContent = ''
    }
  }

  function showRequest() {
    access.hidden = failure.hidden = preview.hidden = activity.hidden = true
    form.hidden = false
    heading('Viết bài AI', 'Xem bản nháp trước khi điền vào bài viết')
  }

  function setStatus(message = '', error = false) {
    status.textContent = message
    status.hidden = !message
    status.classList.toggle('error', error)
  }

  function showConnectionError(title: string, message: string, action: string) {
    form.hidden = failure.hidden = preview.hidden = activity.hidden = true
    access.hidden = false
    heading('Viết bài AI', 'Kiểm tra kết nối với CRM', false, true)
    select('.access strong').textContent = title
    select('.access p').textContent = message
    select('.access-action span').textContent = action
    accessAction.onclick = () => {
      showRequest()
      void refreshRequest()
    }
    accessAction.focus()
  }

  function showAccessError(error: unknown) {
    if (!(error instanceof WidgetError)) return false
    const denied = error.status === 401 || ['403', 'invalid_site_token', 'invalid_widget_origin', 'widget_key_forbidden'].includes(error.code)
    if (!denied && !(pending?.unconfirmedCredit && error.disposition === 'access')) return false
    showConnectionError('Website không có quyền viết bài',
      error.code === 'invalid_widget_origin' ? 'Widget chỉ chạy trên tên miền đã khai báo cho website trong CRM.'
        : 'Kiểm tra token trong AIConfig khớp token website ở CRM, mục Website › Kết nối, sau đó thử lại.',
      'Kiểm tra lại')
    return true
  }

  function showFailure(message: string, input: Record<string, string>, stage?: WritingStage) {
    form.hidden = preview.hidden = activity.hidden = true
    failure.hidden = false
    const conflict = Boolean(pending?.conflict)
    heading('Chưa viết được bài', 'Nội dung yêu cầu vẫn được giữ', !conflict, true)
    select<HTMLElement>('.failure footer').hidden = conflict
    // API không có cờ hoàn tiền. Chỉ nhắc lại xác nhận rõ ràng trong thông báo của CRM.
    const refund = 'Phần Credit đã giữ được hoàn lại.'
    const refunded = creditValue && input.key_mode === 'service' && message.includes(refund)
    select('.failure .alert strong').textContent = message.replace(refund, '').trim() || 'Yêu cầu viết đã dừng'
    const checking = pending?.unconfirmedCredit || pending?.jobId
    select('.edit').textContent = pending?.unconfirmedCredit ? 'Xem yêu cầu' : 'Sửa yêu cầu'
    select('.failure footer small').textContent = checking
      ? 'Thử lại không tạo thêm bài.' : 'Viết lại dùng đúng nội dung yêu cầu trước.'
    const retry = checking
      ? 'Hãy thử lại để kiểm tra trạng thái của yêu cầu vừa gửi.'
      : 'Bạn có thể viết lại với cùng nội dung, hoặc đổi model rồi thử lại.'
    select('.failure .alert p').textContent = [
      stage && !pending?.jobId ? `Yêu cầu dừng ở bước ${stageName(stage)}.` : '',
      refunded ? refund : '', conflict ? '' : retry,
    ].filter(Boolean).join(' ')
    select('.request-summary strong').textContent = input.keyword
    select('.request-summary span').textContent = `· ${input.model} · ${format(Number(input.length))} từ`
    if (conflict) close.focus()
    else select<HTMLElement>('.edit').focus()
  }

  function imageSources(): Source[] {
    return [...(serviceImages ? ['service' as const] : []), ...(connectionImages ? ['connection' as const] : []), ...(webImage ? ['web' as const] : [])];
  }

  /** Nguồn ảnh biên tập viên chọn; chưa chọn thì theo nguồn viết nếu có, không thì nguồn ảnh đầu tiên. */
  function imageSource(): Source | undefined {
    const list = imageSources();
    if (imagePick && list.includes(imagePick)) return imagePick;
    return list.includes(source) ? source : list[0];
  }

  /** Số ảnh còn được tạo theo hạn mức ảnh của gói hoặc của tháng. undefined: không giới hạn. */
  function imageLimit() {
    return imageSource() === 'service' && serviceImages?.kind === 'quota' && serviceImages.remaining != null ? serviceImages.remaining : undefined;
  }

  function wantsImages() {
    return Boolean(imageSource()) && !imageOption.hidden && imageToggle.checked && imageLimit() !== 0;
  }

  function modelHold(id: string, images = wantsImages() && imageSource() === 'service') {
    const words = editedLength ? Number(wordCount.value) : Math.min(defaultLength, credits?.max_length ?? 2500);
    const row = holds.get(id);
    return creditHoldAt(images && row?.images ? row.images : row, words);
  }

  function showImageNote() {
    const picked = imageSource()
    const limit = imageLimit()
    const extra = picked === 'service' && creditValue && keyMode === 'service' ? (modelHold(model.value, true) ?? 0) - (modelHold(model.value, false) ?? 0)
      : picked === 'service' && serviceImages?.kind === 'credits' ? serviceImages.credit_hold ?? 0 : 0;
    imageNote.textContent = picked === 'web' ? '3 ảnh · key của website'
      : picked === 'connection' ? '3 ảnh · key đã lưu trong CRM'
      : limit === 0 ? 'Đã hết lượt tạo ảnh'
      : limit !== undefined ? `${limit < 3 ? `${limit} ảnh` : '3 ảnh'} · còn ${format(limit)} lượt ảnh`
      : extra > 0 ? `3 ảnh · ${keyMode === 'service' ? 'giữ thêm' : 'giữ'} ${format(extra)} Credit` : '1 ảnh đại diện và 2 ảnh trong bài';
    imageToggle.disabled = limit === 0
    for (const button of imageButtons) {
      if (button.value === 'service') button.textContent = crmMode === 'single' ? 'Key trong CRM' : 'Ảnh của gói'
      button.hidden = !imageSources().includes(button.value as Source)
      button.setAttribute('aria-pressed', String(button.value === picked))
    }
    imageSourceRow.hidden = imageOption.hidden || (!imageToggle.checked && limit !== 0) || imageSources().length < 2
  }

  /** Credit sẽ giữ cho yêu cầu hiện tại, kể cả khi chỉ ảnh dùng Credit. */
  function currentHold() {
    if (!creditValue) return 0
    if (keyMode === 'service') return modelHold(model.value) ?? 0
    return wantsImages() && imageSource() === 'service' && serviceImages?.kind === 'credits' ? serviceImages.credit_hold ?? 0 : 0
  }

  /** Phần Credit của gói còn thiếu cho yêu cầu này mà Credit mua thêm bù được. */
  function extraNeeded() {
    const missing = credits ? Math.round((currentHold() - planLeft()) * 100) / 100 : 0
    return missing > 0 && missing <= (credits?.extra ?? 0) ? missing : 0
  }

  function showExtraOption() {
    const needed = extraNeeded()
    extraOption.hidden = !catalogReady || !currentHold() || !credits?.extra || (!needed && extraToggle.checked)
    select('.extra-option small').textContent = needed ? `Gói thiếu ${format(needed)} Credit cho bài này` : 'Gói đang đủ cho bài này'
  }

  function insufficientCredit() {
    return Boolean(creditValue && credits && (modelHold(model.value) ?? Infinity) > spendable());
  }

  function showCreditBalance() {
    if (!creditValue || !credits || keyMode !== 'service') return
    if (model instanceof HTMLSelectElement) {
      for (const option of model.options) {
        const row = holds.get(option.value)
        if (!row) continue
        const price = `Giữ ${format(modelHold(option.value)!)} Credit`
        option.dataset.hold = price
        const label = row.label + ' · ' + price
        if (label !== option.text) option.text = label
      }
    }
    showImageNote()
    showBalance()
  }

  /** Nguồn chữ và ảnh có thể khác nhau. Luôn xác nhận cả hai trước khi gửi. */
  function showRequestCost() {
    if (!available().length) return showQuote('Chưa có nguồn viết bài')
    if (keyMode === 'service' && !serviceAvailable) return showQuote('Chưa thể viết bằng gói hiện tại')
    const image = wantsImages() ? imageSource() : undefined
    const ownImage = image === 'web' ? 'Ảnh dùng key của website'
      : image === 'connection' ? 'Ảnh dùng key đã lưu trong CRM' : ''
    const remaining = image === 'service' ? imageLimit() : undefined
    const count = remaining == null ? 0 : Math.min(3, remaining)
    const imageCost = image === 'service' && serviceImages?.kind === 'credits' ? serviceImages.credit_hold : undefined
    const imageNote = ownImage || (count ? `Tạm giữ ${count} lượt ảnh` : image ? 'Ảnh dùng API của CRM' : '')

    if (keyMode === 'own') {
      const writing = source === 'connection' ? 'Bài dùng key đã lưu trong CRM' : 'Bài dùng key của website'
      if (imageCost) showQuote(`Tạm giữ ${format(imageCost)} Credit cho 3 ảnh`, writing)
      else if (count) showQuote(imageNote, writing)
      else showQuote(writing, image === source ? 'Ảnh dùng cùng nguồn với bài viết' : imageNote)
    } else if (creditValue && credits) {
      const hold = modelHold(model.value)
      if (!hold) return showQuote('Chọn model có bảng giá')
      const detail = ownImage || (image ? 'Gồm bài viết và 3 ảnh. Hoàn phần dư khi chốt phí.' : 'Hoàn phần dư khi chốt phí.')
      showQuote(`Tạm giữ ${format(hold)} Credit`, detail,
        `1 Credit = ${format(creditValue)} ₫. Tính cả lần thử lại và bài lỗi có phí.`)
    } else if (articleQuota) {
      showQuote('Tạm giữ 1 bài', imageNote)
    } else {
      showQuote(crmMode === 'single' ? 'Bài dùng API của CRM' : 'Không giới hạn số bài', imageNote)
    }
  }

  function showBalance() {
    const own = keyMode === 'own'
    const number = select<HTMLElement>('.balance strong')
    const meter = select<HTMLElement>('.meter')
    const warning = select<HTMLElement>('.quota-alert')
    const balance = select<HTMLElement>('.balance')
    const amount = credits?.month
    const planName = select<HTMLElement>('.plan-name')
    planName.textContent = credits?.name ?? ''
    planName.hidden = !credits?.name
    const single = crmMode === 'single'
    const keyPanel = select<HTMLElement>('.key-panel')
    balance.hidden = single || own || !hasService
    // Chỉ có một nguồn viết thì không cần khung nguồn key.
    keyPanel.hidden = !catalogReady || available().length < 2 || (!single && !own)
    select<HTMLElement>('.quota').hidden = balance.hidden && keyPanel.hidden && ownKeyOption.hidden
    select('.key-panel small').textContent = source === 'service' ? 'Viết bằng API đã cấu hình trong CRM'
      : source === 'connection' ? 'Viết bằng key đã lưu trong CRM' : 'Viết bằng key của website'
    showExtraOption()
    showRequestCost()
    if (own) {
      warning.hidden = true
      return
    }
    if (single || !credits) {
      warning.hidden = !serviceProblem
      select('.quota-alert strong').textContent = serviceProblem
      select('.quota-alert span').textContent = available().includes('web') ? 'Chọn “Key trên website” để viết bằng key của website.' : ''
      if (!single && !balance.hidden) {
        number.textContent = 'Hạn mức CRM'
        select('.balance span').textContent = ''
        meter.hidden = true
      }
      return
    }
    number.textContent = !credits.active ? inactivePlan() : amount == null ? 'Không giới hạn số bài' : format(amount) + (creditValue ? ' Credit' : ' bài')
    const exhausted = credits?.active && !extraCredits() && (amount === 0 || credits.today === 0)
    number.classList.toggle('empty', Boolean(exhausted))
    const day = (at: Date) => at.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    const ends = credits.ends_at ? (credits.auto_renew ? ' · tự gia hạn ' : ' · hết hạn ') + day(new Date(credits.ends_at)) : ''
    // Hết lượt trong ngày thì ngày mai viết tiếp được; hết cả gói thì chờ chu kỳ mới nếu gói tự gia hạn.
    const reset = !exhausted ? '' : amount !== 0 ? day(periodsOf(new Date()).dayResetsAt) : credits.auto_renew && credits.ends_at ? day(new Date(credits.ends_at)) : ''
    select('.balance span').textContent = !credits.active ? credits.ends_at ? day(new Date(credits.ends_at)) : '' : amount == null ? '' : 'còn trong gói' + ends + (credits?.today == null ? '' : ` · ${format(credits.today)} hôm nay`) + (credits.extra ? ` · ${format(credits.extra)} mua thêm` : '')
    const hold = creditValue ? modelHold(model.value) : 1
    // API chỉ trả số dư. Thể hiện phần dự kiến giữ trong số còn dùng được.
    meter.hidden = !credits.active || amount == null || hold == null || exhausted
    if (amount != null && hold != null && credits) {
      const available = Math.min(amount, credits.today ?? amount) + extraCredits()
      const ratio = available ? hold / available : 0
      meter.title = 'Phần tạm giữ trong hạn mức còn dùng được'
      select('.meter b').textContent = ratio > 0 && ratio < 0.01 ? '<1%' : format(Math.round(ratio * 100)) + '%'
      select<HTMLElement>('.meter i').style.width = Math.min(1, ratio) * 100 + '%'
    }
    // Đã tắt Credit mua thêm trong khi phần đó đủ bù: nhắc bật lại, không bảo mua thêm.
    const planOnly = !extraToggle.checked && extraNeeded() > 0
    const problem = serviceProblem || (planOnly ? 'Credit của gói không đủ cho bài này.' : insufficientCredit() ? 'Không đủ Credit cho model này.' : '')
    warning.hidden = !problem || Boolean(pending?.unconfirmedCredit)
    select('.quota-alert strong').textContent = problem
    select('.quota-alert span').textContent = (reset ? `Viết tiếp được từ ngày ${reset}. ` : !credits.active || (exhausted && !creditValue) ? 'Liên hệ công ty để đăng ký gói. ' : '') +
      (planOnly ? 'Bật “Dùng Credit mua thêm”, chọn model khác hoặc giảm độ dài. '
        : creditValue && (exhausted || insufficientCredit()) ? 'Liên hệ công ty để mua thêm Credit. ' : '') +
      (available().some(item => item !== 'service') ? 'Bật “Dùng key riêng” để viết ngay bằng key của bạn.' : '')
  }

  model.addEventListener('change', () => {
    picked[source] = model.value
    if (creditValue && keyMode === 'service') showCreditBalance()
    updateSubmit()
  });

  function closeLocked() {
    return applying || Boolean((controller || translating) && !pending?.jobId)
  }

  function retryWait() {
    return pending?.retryAt ? Math.max(0, pending.retryAt - Date.now()) : 0
  }

  function updateSubmit() {
    window.clearTimeout(retryTimer)
    const wait = retryWait()
    const blocked = Boolean(pending?.conflict || wait)
    const countdown = `Thử lại sau ${format(Math.ceil(wait / 1000))} giây`
    if (wait && dialog.open) retryTimer = window.setTimeout(updateSubmit, Math.min(wait, 1000))
    searchable.forEach(control => control.sync());
    const busy = Boolean(controller || translating || applying);
    // Sau khi mất phản hồi, chỉ được tra lại đúng nội dung và mã yêu cầu cũ.
    const verifyOnly = Boolean(pending?.unconfirmedCredit && !drafts.size)
    select<HTMLElement>('.request-fields').inert = verifyOnly
    form.noValidate = verifyOnly
    if (verifyOnly && catalogReady && !form.hidden) {
      showQuote('Chưa xác nhận được yêu cầu trước', wait ? countdown : 'Bấm Viết ngay để kiểm tra lại yêu cầu đó.')
    }
    const unavailable = (!sourceConfirm.hidden && !confirmInput.checked) || !available().includes(source) || !model.value ||
      (source === 'service' && (!serviceAvailable || insufficientCredit()))
    submit.disabled = Boolean(blocked || busy || catalogRequest || !catalogReady || (!verifyOnly && unavailable))
    close.disabled = stop.disabled = closeLocked()
    // Trình duyệt có thể phát cancel không hủy được khi nhấn Esc liên tục.
    dialog.setAttribute('closedby', close.disabled ? 'none' : 'closerequest')
    select<HTMLButtonElement>('.rewrite').disabled = busy || Boolean(pending?.unconfirmedCredit)
    const retry = select<HTMLButtonElement>('.retry')
    retry.disabled = blocked || Boolean(catalogRequest)
    select('.retry span').textContent = wait ? countdown : pending?.unconfirmedCredit || pending?.jobId ? 'Thử lại' : 'Viết lại'
    select<HTMLButtonElement>('.edit').disabled = Boolean(catalogRequest || pending?.conflict)
    accept.disabled = busy || !drafts.has(sourceLocale) || Boolean(translationRequested && languages?.targets.some(locale => !drafts.has(locale)));
    translate.disabled = busy || blocked
    if (translationError) translate.textContent = wait ? countdown : 'Thử lại bản dịch'
    translate.hidden = translationError?.retryable === false || !languages?.targets.length ||
      !drafts.has(sourceLocale) || languages.targets.every(locale => drafts.has(locale))
    for (const tab of previewLanguage.querySelectorAll<HTMLButtonElement>('[role="tab"]')) tab.disabled = busy || tab.hasAttribute('aria-disabled')
    form.setAttribute('aria-busy', String(busy || Boolean(catalogRequest)))
  }

  /** Nguồn viết dùng được, theo thứ tự mặc định. Chế độ single không có Credit hay key lưu trong CRM. */
  function available(): Source[] {
    if (!catalogReady) return []
    const list: Source[] = []
    if (hasService) list.push('service')
    if (connections.length) list.push('connection')
    if (web) list.push('web')
    return list
  }

  function sourceId() {
    return source === 'service' ? (creditValue ? 'credits' : 'service') : source
  }

  function sourceLabel() {
    return source === 'service' ? (creditValue ? 'Credit' : crmMode === 'single' ? 'key trong CRM' : 'hạn mức CRM')
      : source === 'connection' ? 'key đã lưu trong CRM' : 'key trên website'
  }

  /** Danh sách model theo nguồn: model CRM cấp, key đã lưu trong CRM, hoặc model của website. */
  function fillModels() {
    const choices = source === 'service' ? serviceOptions.map(option => option.cloneNode(true) as HTMLOptionElement)
      : source === 'connection' ? connections.map(item => new Option(`${item.name} · ${item.model}`, item.id))
        : (web?.models ?? []).map(name => new Option(name, name))
    model.replaceChildren(...choices)
    const wanted = picked[source] ?? (source === 'service' ? config.defaults?.model : undefined)
    if (wanted && choices.some(option => option.value === wanted)) model.value = wanted
    else if (source === 'service' && credits && creditValue) {
      const affordable = choices.find(option => (modelHold(option.value) ?? Infinity) <= spendable())
      if (affordable) model.value = affordable.value
    }
    if (!choices.length) model.add(new Option(source === 'service' ? 'Chưa có model được cấp.' : 'Chưa có model.', ''))
    picked[source] = model.value
  }

  function updateKeyChoice() {
    sourceConfirm.hidden = true;
    confirmInput.checked = false;
    const list = available()
    if (!list.includes(source)) source = list[0] ?? 'service'
    keyMode = source === 'service' ? 'service' : 'own'
    const own = keyMode === 'own'
    const limit = !own && credits?.max_length != null ? Math.max(600, Math.min(2500, credits.max_length)) : 2500;
    wordCount.max = String(limit);
    if (!editedLength) wordCount.value = String(Math.min(defaultLength, limit))
    displayLength()
    fillModels()
    // Công ty: số dư CRM kèm công tắc "Dùng key riêng". Single: chọn thẳng giữa key trong CRM và key trên website.
    ownKeyOption.hidden = !catalogReady || crmMode === 'single' || !hasService || !list.some(item => item !== 'service')
    ownKeyToggle.checked = own
    for (const button of keyButtons) {
      const value = button.value as Source
      button.hidden = !list.includes(value) || (crmMode === 'company' && value === 'service')
      button.setAttribute('aria-pressed', String(value === source))
    }
    // Chỉ có một loại key riêng thì không cần nút chọn: dòng ghi chú đã nói phí tính vào đâu.
    select<HTMLElement>('.private-source').hidden = keyButtons.filter(button => !button.hidden).length < 2
    const single = own && model.options.length === 1 && Boolean(model.value)
    fixedModel.hidden = !catalogReady || !single
    select('.fixed-model span').textContent = source === 'connection' ? connections.find(item => item.id === model.value)?.model ?? '' : model.value
    modelLabel.hidden = !catalogReady || single
    imageOption.hidden = !catalogReady || !imageSources().length
    researchOption.hidden = !catalogReady || !researchAvailable
    showImageNote()
    if (!own && creditValue) showCreditBalance()
    else showBalance()
    model.disabled = !catalogReady || !model.value || (source === 'service' && !serviceAvailable)
    updateSubmit();
  }
  imageToggle.onchange = () => {
    showImageNote()
    if (creditValue && keyMode === 'service') showCreditBalance()
    else showBalance()
    updateSubmit()
  }
  extraToggle.onchange = () => {
    showBalance()
    updateSubmit()
  }
  for (const button of imageButtons) {
    button.onclick = () => {
      imagePick = button.value as Source
      showImageNote()
      if (creditValue && keyMode === 'service') showCreditBalance()
      else showBalance()
      updateSubmit()
    }
  }
  ownKeyToggle.onchange = () => {
    setStatus()
    const list = available()
    source = ownKeyToggle.checked ? (list.includes('web') ? 'web' : 'connection') : 'service'
    updateKeyChoice()
  }
  for (const button of keyButtons) {
    button.onclick = () => {
      if (source === button.value) return
      source = button.value as Source
      updateKeyChoice()
    }
  }
  confirmInput.onchange = updateSubmit;

  function restoreKeyChoice() {
    // Đọc lại quyền mỗi lần mở, nhưng giữ nguồn viết của bản nháp.
    const list = available()
    const wanted = (draftSource === 'credits' ? 'service' : draftSource) as Source | undefined
    if (wanted && list.includes(wanted)) source = wanted
    else if (!draftSource) source = list[0] ?? 'service'
    updateKeyChoice();
    if (draftSource && draftSource !== sourceId() && list.length) {
      select('.source-confirm span').textContent = `Nguồn viết đã thay đổi. Tôi đồng ý dùng ${sourceLabel()} cho bản nháp này.`;
      sourceConfirm.hidden = false;
      updateSubmit()
    }
  }

  function startWriting(input: Record<string, unknown>, locale: string) {
    const translatingNow = languages && locale !== sourceLocale
    access.hidden = form.hidden = preview.hidden = failure.hidden = true
    activity.hidden = false
    activity.scrollTop = 0
    select<HTMLElement>('.activity .scroll').scrollTop = 0
    heading(translatingNow ? 'Đang dịch bài' : 'Đang viết bài',
      translatingNow ? 'Thu nhỏ cửa sổ để tiếp tục làm việc trong lúc dịch' : 'Theo dõi từng bước của bản nháp', true)
    const languagePair = translatingNow ? {
      pair: `Đã dịch ${drafts.size - 1}/${languages.targets.length} · ${languageLabel(sourceLocale)} → ${languageLabel(locale)}`,
      names: languages.targets.map(languageLabel),
      index: languages.targets.indexOf(locale),
    } : undefined
    progress.start(translatingNow ? drafts.get(sourceLocale)!.article.Title : String(input.keyword), languagePair)
    setStatus()
    updateSubmit()
    activity.focus({ preventScroll: true })
  }

  async function refreshModels() {
    const loading = new AbortController();
    catalogRequest = loading
    form.classList.add('loading')
    catalogReady = false;
    sourceConfirm.hidden = true;
    fixedModel.hidden = true
    select<HTMLElement>('.quota').hidden = select<HTMLElement>('.quota-alert').hidden = true
    credits = undefined;
    creditValue = undefined;
    articleQuota = false;
    holds.clear();
    hasService = serviceAvailable = false;
    serviceOptions = [];
    connections = [];
    connectionImages = false;
    serviceImages = undefined;
    researchAvailable = false;
    imageOption.hidden = researchOption.hidden = extraOption.hidden = imageSourceRow.hidden = true;
    serviceProblem = '';
    showQuote('Đang kiểm tra nguồn viết bài…')
    ownKeyOption.hidden = true;
    model.replaceChildren(new Option('Đang tải danh sách model…', ''));
    model.disabled = true;
    modelLabel.hidden = false;
    setStatus();
    updateSubmit();
    try {
      const response = await requestJson(modelsEndpoint, loading.signal, token);
      loading.signal.throwIfAborted();
      if (!response || typeof response !== 'object') throw new Error('invalid_models');
      crmMode = response.crm_mode === 'single' ? 'single' : 'company';
      researchAvailable = response.research === true;
      connections = Array.isArray(response.connections) ? response.connections.filter((row: { id?: unknown; name?: unknown; model?: unknown } | null) =>
        typeof row?.id === 'string' && row.id && typeof row.name === 'string' && typeof row.model === 'string' && row.model) : [];
      const images = response.images && typeof response.images === 'object' ? response.images : {};
      connectionImages = images.connection === true;
      const company = images.service;
      serviceImages = company && typeof company.model === 'string' && company.model.trim() && ['credits', 'quota', 'free'].includes(company.kind) ? {
        model: company.model, kind: company.kind,
        ...(Number.isFinite(company.credit_hold) ? { credit_hold: Number(company.credit_hold) } : {}),
        ...(company.kind === 'quota' ? { remaining: Number.isFinite(company.remaining) ? Number(company.remaining) : null } : {}),
      } : undefined;
      const service = response.service;
      if (service) {
        if (!Array.isArray(service.data)) throw new Error('invalid_models');
        hasService = true;
        // Chế độ single không có Credit hay số dư: chỉ là "Key trong CRM".
        if (crmMode === 'company') {
          credits = service.credits;
          articleQuota = service.quota_mode === 'articles';
          if (service.quota_mode === 'credits') {
            if (!credits || !Number.isSafeInteger(service.credit_value_vnd) || service.credit_value_vnd < 1) throw new Error('invalid_credit_config');
            creditValue = service.credit_value_vnd;
          }
        }
        serviceOptions = service.data.map((row: { model?: unknown; display_name?: unknown; provider_display_name?: unknown; credit_hold?: unknown; credit_holds?: CreditQuote['credit_holds'];
          image_credit_hold?: unknown; image_credit_holds?: CreditQuote['credit_holds'] } | null) => {
          if (typeof row?.model !== 'string' || !row.model.trim() ||
              typeof row.display_name !== 'string' || !row.display_name.trim()) throw new Error('invalid_model');
          const label = typeof row.provider_display_name === 'string' && row.provider_display_name.trim()
            ? `${row.display_name} · ${row.provider_display_name}` : row.display_name;
          const option = new Option(label, row.model)
          option.dataset.name = row.display_name
          if (typeof row.provider_display_name === 'string' && row.provider_display_name.trim()) option.dataset.provider = row.provider_display_name
          if (creditValue) {
            const hold = Number(row.credit_hold)
            if (!Number.isFinite(hold) || hold <= 0) throw new Error('invalid_credit_hold');
            if (row.credit_holds != null && (!Array.isArray(row.credit_holds) || row.credit_holds.some(
              tier => !Number.isSafeInteger(tier.through) || !Number.isSafeInteger(tier.amount) || tier.amount <= 0))) {
              throw new Error('invalid_credit_hold');
            }
            const withImages = Number(row.image_credit_hold);
            holds.set(row.model, { label, credit_hold: hold, credit_holds: row.credit_holds,
              ...(Number.isFinite(withImages) && withImages > 0 ? { images: { credit_hold: withImages,
                credit_holds: Array.isArray(row.image_credit_holds) ? row.image_credit_holds : undefined } } : {}) });
          }
          return option
        });
        serviceProblem = credits && !credits.active ? inactivePlan() + '.'
          : credits && !credits.extra && credits.month === 0 ? (creditValue ? 'Đã hết Credit của gói.' : 'Đã hết lượt viết của gói.')
          : credits && !credits.extra && credits.today === 0 ? (creditValue ? 'Đã hết Credit hôm nay.' : 'Đã hết lượt viết hôm nay.')
          : credits?.max_length != null && credits.max_length < 600 ? 'Gói chưa cho phép viết tối thiểu 600 từ. Hãy liên hệ quản trị viên.'
          : !serviceOptions.length ? (creditValue ? 'Chưa có model khả dụng có bảng giá.' : 'CRM chưa có model viết bài được cấp.') : '';
        serviceAvailable = !serviceProblem || Boolean(pending?.unconfirmedCredit)
      }
      catalogReady = true;
      restoreKeyChoice();
      if (!available().length) {
        setStatus(crmMode === 'single'
          ? 'Chưa có nguồn viết bài. Thêm model viết bài trong CRM, hoặc khai báo apiContentLocal trên website.'
          : 'Chưa có nguồn viết bài. Cấp gói cho khách, thêm API key trong CRM, hoặc khai báo apiContentLocal trên website.', true)
      }
    } catch (error) {
      if (!loading.signal.aborted) {
        catalogReady = false;
        if (!showAccessError(error)) showConnectionError('Chưa tải được nguồn viết bài',
          error instanceof WidgetError || error instanceof ConnectionError
            ? error.message : 'Không đọc được cấu hình widget từ CRM. Vui lòng thử lại.',
          'Tải lại')
      }
    } finally {
      if (catalogRequest === loading) {
        catalogRequest = undefined
        form.classList.remove('loading')
        updateSubmit()
        if (dialog.open && catalogReady && !form.hidden) keywordInput.focus()
      }
    }
  }

  function showSeoReport(job: Preview) {
    const section = select<HTMLElement>('.seo-review');
    const report = job.seo_report;
    section.hidden = !report
    select<HTMLElement>('.seo-score').hidden = select<HTMLElement>('.criteria').hidden = !report
    if (!report) return
    select('.seo-score span').textContent = `SEO ${report.score}/100`
    select('.seo-score circle:last-child').setAttribute('stroke-dasharray', `${report.score} 100`)
    select('.criteria').textContent = `Đạt ${report.passed}/${report.applicable} tiêu chí`
    select('.seo-summary').textContent = !report.keywordPresent ? 'Thiếu từ khóa chính để chấm điểm'
      : report.warnings.length ? `${report.warnings.length} tiêu chí cần xem lại`
        : report.applicable ? 'Đã đạt các tiêu chí áp dụng' : 'Chưa có tiêu chí để chấm điểm'
    select('.seo-repair').textContent = job.seo_repair_status === 'applied'
      ? 'Đã chỉnh sửa SEO và kiểm tra lại bản cuối.'
      : job.seo_repair_status === 'kept_draft'
        ? 'CRM giữ bản nháp vì lượt sửa SEO chưa hoàn tất hoặc chưa cải thiện đủ các tiêu chí.'
        : job.seo_repair_status === 'skipped'
          ? 'Bài được lưu mà không sửa SEO tự động.'
          : 'Kết quả kiểm tra dựa trên bản đã lưu trong CRM.';
    const excluded = report.findings.filter(finding => !finding.applicable && !finding.advisory).length;
    const advisory = report.findings.filter(finding => finding.advisory).length;
    select('.seo-details-label').textContent = [`${report.applicable} tiêu chí áp dụng`, excluded && `${excluded} chưa áp dụng`,
      advisory && `${advisory} tham khảo`].filter(Boolean).join(' · ')
    const findings = select('.seo-findings');
    if (report.aeo && report.geo) {
      const { aeo, geo } = report
      const answers = aeo.answers.filter(a => a.excerpt).length
      const summary = [
        report.reviewRequired && 'Cần duyệt dữ kiện trước khi đăng.',
        aeo.direct ? 'AEO · Có câu trả lời ở mở bài.' : 'AEO · Xem lại mở bài.',
        aeo.answers.length && `${answers}/${aeo.answers.length} câu hỏi có đoạn liên quan.`,
        `GEO · ${geo.sources} nguồn, ${geo.warningCount} cảnh báo.`,
      ].filter(Boolean).join(' ')
      select('.seo-summary').textContent += '. ' + summary
    }
    findings.replaceChildren();
    for (const warning of report.geo?.warnings ?? []) {
      const row = document.createElement('li')
      row.dataset.state = 'warning'
      const label = document.createElement('strong')
      label.textContent = warning.kind === 'promise' ? 'GEO · Cam kết quá mức' : 'GEO · Đối chiếu nguồn'
      const message = document.createElement('p')
      message.textContent = warning.excerpt
      row.append(label, message)
      findings.append(row)
    }
    for (const finding of report.findings) {
      const row = document.createElement('li');
      const state = finding.advisory ? 'Tham khảo' : !finding.applicable ? 'Chưa áp dụng' : finding.passed ? 'Đạt' : 'Cần xem lại';
      row.dataset.state = finding.advisory || !finding.applicable ? 'excluded' : finding.passed ? 'passed' : 'warning';
      const label = document.createElement('strong');
      label.textContent = finding.label
      const result = document.createElement('span')
      result.textContent = state
      row.append(label, result)
      if ((!finding.passed || finding.advisory) && finding.message) {
        const message = document.createElement('p');
        message.textContent = finding.message;
        row.append(message);
      }
      findings.append(row);
    }
  }

  function focusPreview(focusResult = true) {
    if (focusResult && preview.scrollHeight <= preview.clientHeight && !accept.disabled) accept.focus({ preventScroll: true })
    else previewLanguage.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
  }

  function showArticle(draft: Draft, focusResult = true) {
    const { article, job, keyword, locale } = draft;
    heading('Xem trước bản nháp', languages?.targets.length
      ? 'Kiểm tra từng ngôn ngữ trước khi điền bài' : 'Kiểm tra nội dung và thông tin SEO trước khi điền bài')
    if (focusResult) select<HTMLDetailsElement>('.metadata-details').open = false
    previewLocale = locale
    const locales = translationRequested && languages ? [sourceLocale, ...languages.targets] : [sourceLocale]
    previewLanguage.replaceChildren(...locales.map(code => {
      const item = drafts.get(code)
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.id = `ai-preview-tab-${code}`
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-controls', 'ai-preview-content')
      tab.setAttribute('aria-selected', String(code === locale))
      tab.tabIndex = code === locale ? 0 : -1
      if (!item) tab.setAttribute('aria-disabled', 'true')
      const name = document.createElement('span')
      name.lang = code
      name.textContent = languageLabel(code)
      const badge = document.createElement('small')
      if (code === sourceLocale) badge.textContent = 'Bản gốc'
      else if (item) {
        badge.className = 'translated'
        badge.innerHTML = icons.check
        badge.setAttribute('aria-label', 'Đã dịch')
      } else if (code === translationError?.locale) {
        badge.className = 'failed'
        badge.textContent = 'Lỗi'
      } else badge.textContent = 'Chờ'
      tab.append(name, badge)
      if (item) tab.onclick = () => showArticle(item, false)
      return tab
    }))
    select('.preview-content').setAttribute('aria-labelledby', `ai-preview-tab-${locale}`)
    const summary = select<HTMLElement>('.translation-summary')
    summary.hidden = !languages?.targets.length
    summary.dataset.started = String(translationRequested)
    summary.textContent = `Đã dịch ${Math.max(0, drafts.size - 1)}/${languages?.targets.length ?? 0}` + (translationError ? ' · 1 bản lỗi' : '')
    summary.dataset.complete = String(drafts.size - 1 === languages?.targets.length)
    const error = select<HTMLElement>('.translation-error')
    error.hidden = !translationError
    error.textContent = translationError ? `Chưa thể điền bản nháp. ${translationError.message}` : ''
    select('.title').textContent = article.Title;
    const metadata = select('.metadata');
    metadata.replaceChildren();
    for (const [label, value] of [
      ['Tiêu đề SEO', article.SeoTitle], ['Slug', article.Slug], ['Mô tả', article.Desc], ['Mô tả SEO', article.Description],
      ['Từ khóa chính', keyword], ['Từ khóa liên quan', article.Keywords.join(', ')],
    ]) {
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      detail.lang = locale
      detail.dir = 'auto'
      term.textContent = label;
      detail.textContent = value;
      metadata.append(term, detail);
    }
    const body = select<HTMLElement>('.body')
    const images = sourceImages()
    body.innerHTML = articlePreviewHtml(withImageNotes(article.Content, images, true))
    select('.words').textContent = format(job.seo_report?.metrics?.words ?? body.textContent.trim().split(/\s+/).filter(Boolean).length) + ' từ'
    select('.image-count').textContent = images.length + ' ảnh'
    showImageFiles(images)
    preview.scrollTop = 0
    select<HTMLElement>('.preview .scroll').scrollTop = 0
    for (const section of [select<HTMLElement>('.body'), select<HTMLElement>('.title')]) {
      section.lang = locale;
      section.dir = /^(ar|fa|he|ur|ps|sd|ug|yi)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
    }
    showSeoReport(job);
    activity.hidden = failure.hidden = form.hidden = true
    preview.hidden = false
    updateSubmit();
    focusPreview(focusResult)
  }
  previewLanguage.onkeydown = event => {
    const tabs = [...previewLanguage.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled')]
    const current = tabs.findIndex(tab => tab === root.activeElement);
    if (current < 0) return;
    const index = event.key === 'ArrowRight' ? (current + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (current - 1 + tabs.length) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (index < 0) return;
    event.preventDefault();
    tabs[index].click();
  };

  async function run(body: string) {
    if (controller || pending?.conflict || retryWait() || (pending?.unconfirmedCredit && pending.body !== body)) return false
    const task: NonNullable<typeof pending> = pending?.body === body ? pending : { body, id: crypto.randomUUID() };
    const input = JSON.parse(body);
    const locale = input.locale ?? sourceLocale;
    const isTranslation = Boolean(languages && locale !== sourceLocale);
    const targetLanguage = languageNames.of(locale) ?? locale;
    pending = task;
    const running = new AbortController();
    controller = running;
    startWriting(input, locale)

    // Chỉ tự kết nối lại khi đã có mã tác vụ. Không gửi lại POST để tránh viết hai lần.
    async function readJob<T>(read: () => Promise<T>): Promise<T> {
      // Mỗi lượt đọc có ngân sách riêng. Lần đọc thành công đặt lại số lần thử.
      const delays = [1500, 3000, 6000, 12000, 15000]
      for (let attempt = 0; ; attempt++) {
        running.signal.throwIfAborted()
        try {
          const value = await read()
          running.signal.throwIfAborted()
          progress.offline.hidden = true
          return value
        } catch (error) {
          if (!(error instanceof TypeError) || running.signal.aborted || attempt >= delays.length) throw error
          progress.offline.hidden = false
          await delayRead(delays[attempt], running.signal)
        }
      }
    }

    try {
      let job = task.jobId
        ? await readJob(() => request(jobUrl(endpoint, task.jobId!), running.signal, token))
        : await request(endpoint, running.signal, token, task)
      running.signal.throwIfAborted()
      if (!task.jobId) {
        task.jobId = job.job_id;
        delete task.unconfirmedCredit
        updateSubmit()
      }
      while (['scheduled', 'queued', 'writing', 'retrying'].includes(job.status)) {
        if (isWritingStage(job.writing_stage)) task.stage = job.writing_stage
        const stage = isTranslation ? 'translation' : job.status === 'queued' ? 'waiting' : task.stage ?? 'waiting'
        const message = isTranslation
          ? job.status === 'retrying' ? `Đang thử dịch lại sang ${targetLanguage}` : `Đang dịch sang ${targetLanguage}`
          : job.status === 'retrying' ? 'Đang thử viết lại'
            : job.status === 'scheduled' ? 'Đã lên lịch viết' : undefined
        progress.stage(stage, message, job.status)
        await delayRead(1500, running.signal)
        running.signal.throwIfAborted();
        job = await readJob(() => request(jobUrl(endpoint, task.jobId!), running.signal, token))
      }
      if (job.status !== 'ready') {
        if (isWritingStage(job.writing_stage)) task.stage = job.writing_stage
        pending = undefined
        throw new Error(job.error_message || (isTranslation ? 'Yêu cầu dịch bài đã dừng.' : 'Yêu cầu viết bài đã dừng.'));
      }
      running.signal.throwIfAborted();
      progress.stage('done', isTranslation ? 'Đã dịch' : 'Đã viết')
      const article = await readJob(() => requestJson(jobUrl(endpoint, task.jobId!, true), running.signal, token));
      running.signal.throwIfAborted();
      const parsed = articleFrom(article);
      const keyword = typeof job.keyword === 'string' && job.keyword.trim() ? job.keyword : input.keyword;
      const draft: Draft = { article: parsed, job, locale,
        keyword: isTranslation ? articleFocusKeyword(parsed, keyword) : keyword };
      drafts.set(locale, draft);
      showArticle(draft);
      pending = undefined;
      setStatus();
      return true;
    } catch (error) {
      const response = error instanceof WidgetError ? error : undefined
      const rejected = !task.jobId && task.unconfirmedCredit && response?.disposition === 'rejected'
      if (rejected) {
        pending = undefined
      } else if (!task.jobId) {
        if (response?.disposition === 'conflict') {
          task.unconfirmedCredit = true
          task.conflict = true
        } else if (task.unconfirmedCredit && response?.retryAt !== undefined) {
          task.retryAt = response.retryAt
        } else if (error instanceof TypeError || running.signal.aborted ||
            (error instanceof DOMException && error.name === 'AbortError') || (response?.status ?? 0) >= 500) {
          task.unconfirmedCredit = true
        }
      }
      if (running.signal.aborted) return false
      const message = error instanceof Error ? error.message : 'Gửi yêu cầu thất bại.'
      const original = drafts.get(sourceLocale)
      if (original) {
        translationError = translationFailure(locale, error)
        showArticle(original)
      } else if (!showAccessError(error)) {
        if (rejected) {
          draftSource = sourceId()
          showRequest()
          void refreshRequest()
          if (!form.hidden) setStatus(message, true)
        } else showFailure(message, input, task.stage)
      }
      return false
    } finally {
      if (controller === running) {
        controller = undefined
        progress.stop()
        updateSubmit()
        if (!translating && !preview.hidden && status.hidden) focusPreview()
      }
    }
  }

  async function translateDrafts() {
    const original = drafts.get(sourceLocale);
    if (!languages?.targets.length || !original || !originalRequest || translating || controller) return;
    if (translationError?.retryable === false) return
    translationError = undefined
    translationRequested = true
    const generation = ++translationRun
    translating = true
    translate.textContent = 'Đang dịch…';
    updateSubmit();
    try {
      const { Title, SeoTitle, Content, Desc, Description, Keywords } = original.article
      for (const locale of languages.targets) {
        if (drafts.has(locale)) continue;
        // Bản dịch dùng lại ảnh của bản gốc: không tạo ảnh, giữ Credit như bài không ảnh.
        const { generate_images: _images, image_model: _imageModel, image_api_key: _imageKey, image_base_url: _imageBase, image_source: _imageSource,
          image_cover: _cover, inline_images: _inline, ...request } = originalRequest
        const quota = request.expected_quota as { mode?: string } | undefined
        if (quota?.mode === 'credits') request.expected_quota = { ...quota, credit_hold: modelHold(String(request.model), false) }
        const body = JSON.stringify({ ...request, locale, use_research: false,
          translation_source: { Title, SeoTitle, Content, Desc, Description, Keywords },
          translation_of_job_id: original.job.job_id,
        });
        if (new TextEncoder().encode(body).length > WIDGET_REQUEST_BODY_LIMIT) {
          throw new WidgetError('Nội dung quá lớn để dịch. Hãy rút ngắn bài viết.', 'payload_too_large')
        }
        if (!await run(body) || generation !== translationRun) break
      }
    } catch (error) {
      if (generation !== translationRun) return
      const locale = languages.targets.find(code => !drafts.has(code))
      if (locale) translationError = translationFailure(locale, error)
      showArticle(original)
    } finally {
      if (generation === translationRun) {
        translating = false
        translate.textContent = 'Thử lại bản dịch'
        updateSubmit()
        focusPreview()
      }
    }
  }
  translate.onclick = () => { void translateDrafts(); };

  function stopWaiting() {
    translationRun++
    translating = false
    if (translationRequested) translate.textContent = 'Thử lại bản dịch'
    controller?.abort()
    controller = undefined
    progress.stop()
  }

  function resetSession() {
    draftSource = undefined;
    pending = undefined;
    drafts.clear();
    previewLocale = sourceLocale;
    originalRequest = undefined;
    translationError = undefined
    translationRequested = false
    articleRef = languages ? `draft:${crypto.randomUUID()}` : undefined;
    preview.hidden = true;
    form.hidden = false;
    form.reset()
    updateCounter()
    showRequest()
    tone.value = toneOptions.includes(config.defaults?.tone ?? '') ? config.defaults!.tone! : 'Thân thiện';
    style.value = styleOptions.includes(config.defaults?.style ?? '') ? config.defaults!.style! : 'Hướng dẫn';
    editedLength = false;
    select<HTMLTextAreaElement>('[name="instructions"]').value = config.defaults?.instructions ?? '';
    useResearch.checked = config.defaults?.use_research ?? true;
    imageToggle.checked = config.defaults?.generate_images ?? true;
    translate.textContent = 'Dịch sang các ngôn ngữ khác';
    setStatus();
    updateKeyChoice();
  }

  async function refreshRequest() {
    await refreshModels()
  }

  async function editRequest() {
    if (controller || translating || applying || catalogRequest || pending?.conflict) return
    draftSource = sourceId()
    if (drafts.size) {
      pending = originalRequest = undefined
      drafts.clear()
      translationRequested = false
      translationError = undefined
      translate.textContent = 'Dịch sang các ngôn ngữ khác'
      articleRef = languages ? `draft:${crypto.randomUUID()}` : undefined
    }
    setStatus()
    showRequest()
    await refreshRequest()
    if (dialog.open && !submit.disabled) keywordInput.focus({ preventScroll: true })
  }

  select<HTMLButtonElement>('.edit').onclick = editRequest
  select<HTMLButtonElement>('.rewrite').onclick = editRequest
  select<HTMLButtonElement>('.retry').onclick = async () => {
    if (!originalRequest || catalogRequest) return
    // Đọc lại tác vụ cũ không giữ thêm Credit.
    if (pending?.jobId || pending?.unconfirmedCredit) {
      void run(pending.body)
      return
    }
    const source = sourceId()
    const previousModel = model.value
    const previousHold = modelHold(previousModel)
    const previousCredit = creditValue
    draftSource = source
    await refreshRequest()
    if (!dialog.open || !originalRequest || !access.hidden) return
    if (submit.disabled || source !== sourceId() || previousModel !== model.value ||
        previousHold !== modelHold(model.value) || previousCredit !== creditValue) {
      showRequest()
      if (!submit.disabled) setStatus('Nguồn viết hoặc mức tạm giữ đã thay đổi. Vui lòng kiểm tra lại yêu cầu.')
      return
    }
    void run(JSON.stringify(originalRequest))
  }
  select<HTMLButtonElement>('.dismiss').onclick = () => { toast.hidden = true }
  function openDialog() {
    if (dialog.open) return
    const resume = minimized
    minimized = false
    toast.hidden = pill.hidden = true
    dialog.showModal()
    releaseScroll ??= lockPageScroll()
    launch.setAttribute('aria-expanded', 'true')
    if (resume) {
      if (pending?.retryAt) updateSubmit()
      select<HTMLElement>('header .close').focus()
      return
    }
    if (pending?.conflict && !drafts.size) {
      showFailure(conflictMessage, JSON.parse(pending.body))
      return
    }
    if (!pending?.jobId && !drafts.size) void refreshRequest()
    else updateSubmit()
    if (pending?.jobId && translationError?.retryable !== false) {
      if (translationRequested) void translateDrafts()
      else void run(pending.body)
    } else if (drafts.size) showArticle(drafts.get(previewLocale) ?? drafts.get(sourceLocale)!)
    else keywordInput.focus({ preventScroll: true })
  }
  launch.onclick = openDialog
  select<HTMLButtonElement>('.reopen').onclick = openDialog
  for (const button of root.querySelectorAll<HTMLButtonElement>('.minimize')) {
    button.onclick = () => {
      minimized = true
      if (!failure.hidden) {
        select('.pill strong').textContent = 'Chưa viết được bài'
        select('.pill span').textContent = ''
      }
      dialog.close()
      pill.hidden = false
      select<HTMLElement>('.reopen').focus()
    }
  }
  function dismissDialog() {
    if (!closeLocked()) dialog.close()
  }
  stop.onclick = close.onclick = dismissDialog
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && closeLocked() && !confirm.open) event.preventDefault()
  })
  dialog.addEventListener('cancel', event => {
    if (event.target !== dialog) return
    event.preventDefault()
    dismissDialog()
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    releaseScroll?.()
    releaseScroll = undefined
    launch.setAttribute('aria-expanded', 'false')
    window.clearTimeout(retryTimer)
    if (minimized) return
    launch.focus({ preventScroll: true })
    if (catalogReady && available().includes(source) &&
        (sourceConfirm.hidden || confirmInput.checked) &&
        (draftSource || ownKeyToggle.checked || select<HTMLInputElement>('[name="keyword"]').value.trim())) {
      draftSource = sourceId();
    }
    stopWaiting()
    catalogRequest?.abort()
    catalogRequest = undefined
    form.classList.remove('loading')
    if (drafts.size && !translationRequested) {
      drafts.clear();
      originalRequest = undefined;
      pending = undefined;
      articleRef = languages ? `draft:${crypto.randomUUID()}` : undefined;
    }
    updateSubmit();
    if (drafts.size) {
      activity.hidden = form.hidden = true
      preview.hidden = false
    } else showRequest()
    setStatus();
  });
  form.onsubmit = event => {
    event.preventDefault();
    if (submit.disabled || drafts.size) return
    if (pending?.unconfirmedCredit) {
      void run(pending.body)
      return
    }
    const data = new FormData(form);
    const body = Object.fromEntries([...data].map(([name, value]) => [name, String(value).trim()]));
    const connection = source === 'connection' ? connections.find(item => item.id === model.value) : undefined
    const requestBody: Record<string, string | number> = {
      keyword: body.keyword, tone: body.tone, style: body.style, instructions: body.instructions, length: Number(body.length),
      key_mode: keyMode,
      model: source === 'connection' ? connection?.model ?? '' : model.value,
      ...(connection ? { connection_id: connection.id } : {}),
      ...(source === 'web' && web ? { base_url: web.base_url, api_key: web.api_key } : {}),
    };
    if (body.instructions.length > 4000) {
      setStatus('Hướng dẫn thêm không được vượt quá 4.000 ký tự.', true);
      return;
    }
    if (!requestBody.instructions) delete requestBody.instructions;
    if (Object.entries(requestBody).some(([name, value]) => name !== 'length' && !value)) {
      setStatus('Hãy nhập đủ thông tin bài viết.', true);
      return;
    }
    const pickedImage = imageSource()
    const limit = imageLimit()
    // Hạn mức ảnh còn ít hơn 3: tạo ảnh đại diện và số ảnh trong bài còn lại.
    const count = limit !== undefined && limit < 3 ? { image_cover: true, inline_images: limit - 1 } : {}
    const images = !wantsImages() ? {} : pickedImage === 'service' ? { generate_images: true, image_source: 'service', image_model: serviceImages!.model, ...count }
      : pickedImage === 'connection' ? { generate_images: true, image_source: 'connection' }
        : { generate_images: true, image_source: 'web', image_model: webImage!.model, image_api_key: webImage!.api_key, image_base_url: webImage!.base_url }
    try {
      const expected = keyMode !== 'service' ? undefined : creditValue ?
        { mode: 'credits', credit_value_vnd: creditValue, credit_hold: modelHold(model.value) } :
        articleQuota ? { mode: 'articles' } : undefined;
      originalRequest = { ...requestBody,
        ...(expected ? { expected_quota: expected } : {}),
        ...images,
        ...(!extraOption.hidden && !extraToggle.checked ? { use_extra_credits: false } : {}),
        ...(articleRef ? { article_ref: articleRef } : {}),
        ...(languages ? { languages, locale: sourceLocale } : {}),
        use_research: researchAvailable && useResearch.checked,
      };
      const body = JSON.stringify(originalRequest);
      if (new TextEncoder().encode(body).length > WIDGET_REQUEST_BODY_LIMIT) throw new Error('Nội dung yêu cầu vượt giới hạn chuyển ngữ.');
      void run(body);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Không đọc được bản gốc.', true); }
  };
  function confirmOverwrite(locales: string[]) {
    const names = locales.map(languageLabel).join(', ')
    select('#confirm-hint').textContent = translationRequested
      ? `Bản nháp sẽ thay nội dung hiện có (${names}). Mỗi bản dịch sẽ được điền vào ô ngôn ngữ tương ứng.`
      : 'Bản nháp sẽ thay nội dung đang có trong biểu mẫu. Bạn có muốn ghi đè không?'
    return new Promise<boolean>(resolve => {
      confirm.returnValue = ''
      confirm.addEventListener('close', () => resolve(confirm.returnValue === 'overwrite'), { once: true })
      confirm.showModal()
    })
  }
  select<HTMLButtonElement>('.keep').onclick = () => confirm.close()
  select<HTMLButtonElement>('.overwrite').onclick = () => confirm.close('overwrite')

  accept.onclick = async () => {
    if (accept.disabled || !drafts.has(sourceLocale)) return;
    applying = true;
    accept.disabled = true;
    updateSubmit();
    try {
      const completed = [...drafts.values()];
      const hostForm = find(config.form);
      const occupied = completed.filter(draft => Object.values(fieldsFor(draft.locale).fields).some(target => {
        if (!target) return false;
        const element = find(typeof target === 'string' ? target : target.selector, hostForm);
        const editor = typeof target === 'object' && target.getValue ? undefined : richEditor(element);
        return Boolean(typeof target === 'object' && target.getValue ? target.getValue(element).trim()
          : editor ? hasEditorContent(editor.read())
          : element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value.trim() : element.textContent?.trim());
      }));
      if (occupied.length && !await confirmOverwrite(occupied.map(draft => draft.locale))) return
      const images = sourceImages()
      const apply = completed.flatMap(draft => prepareWrites(fieldsFor(draft.locale),
        { ...draft.article, Content: withImageNotes(draft.article.Content, images, false) }, draft.keyword));
      for (const write of apply) await write();
      const original = drafts.get(sourceLocale)!;
      articleForm.dispatchEvent(new CustomEvent('crm-ai:article-group', { bubbles: true, detail: {
        article_ref: articleRef ?? null, article_group_id: original.job.article_group_id ?? null,
        source_job_id: original.job.job_id,
      } }));
      resetSession()
      dialog.close()
      // Ảnh không nằm trong nội dung: nhắc tải ảnh và giữ nút tải trên thông báo sau khi đóng cửa sổ.
      appliedImages = images
      select('.toast p').textContent = images.length
        ? `Tải ${images.length} ảnh, đăng lên website rồi chèn vào chỗ ghi chú [Chèn ảnh …] trong nội dung.`
        : 'Kiểm tra lại nội dung rồi bấm Đăng.'
      toastDownload.hidden = !images.length
      toast.hidden = false
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Không thể điền bản nháp vào bài viết.', true);
    } finally {
      applying = false;
      accept.disabled = false
      updateSubmit()
      if (dialog.open) accept.focus({ preventScroll: true })
    }
  };
  showRequest()
  displayLength()
  return { destroy() {
    removeButtonMotion()
    window.clearTimeout(retryTimer)
    releaseScroll?.()
    releaseScroll = undefined
    if (confirm.open) confirm.close()
    stopWaiting()
    catalogRequest?.abort()
    searchable.forEach(control => control.destroy())
    launch.remove()
    host.remove()
  } }
}

declare global {
  interface Window { AIWriter: { mount: typeof mount }; AIConfig?: WidgetConfig }
}
// Website khai báo `const AIConfig = {...}` trước thẻ script: hằng toàn cục không nằm trên window nên đọc thẳng theo tên.
declare const AIConfig: WidgetConfig | undefined;
const mounted = new WeakMap<WidgetConfig, ReturnType<typeof mount>>();
function mountOnce(config: WidgetConfig) {
  const existing = mounted.get(config)
  if (existing) return existing
  const instance = mount(config)
  mounted.set(config, instance)
  return instance
}
window.AIWriter = { mount: mountOnce };

function autoMount() {
  let config: WidgetConfig | undefined
  try { config = typeof AIConfig === 'undefined' ? undefined : AIConfig } catch { config = undefined }
  config ??= window.AIConfig
  if (!config || typeof config !== 'object') return
  try { mountOnce(config) } catch (error) { console.error('[Viết bài AI]', error instanceof Error ? error.message : error) }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoMount, { once: true })
else autoMount()
