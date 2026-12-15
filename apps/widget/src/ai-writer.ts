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
import { languageConfig, languageTag, type LanguageConfig } from './shared/language-config.ts';

// A remote script knows its CRM and website without copying API routes into the host.
const embedScript = document.currentScript instanceof HTMLScriptElement && document.currentScript.src
  ? new URL(document.currentScript.src, location.href) : undefined;
const embedAuthorizeUrl = document.currentScript instanceof HTMLScriptElement
  ? document.currentScript.dataset.authorizeUrl : undefined;
const embedCsrfToken = document.currentScript instanceof HTMLScriptElement
  ? document.currentScript.dataset.csrfToken : undefined;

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
type Article = Record<Exclude<Field, 'Keywords'>, string> & { Keywords: string[]; FocusKeyword?: string };
type Target = string | { selector: string; setValue?: (element: Element, value: string) => void | Promise<void>; getValue?: (element: Element) => string };
type FieldMap = Partial<Record<Field | LegacyField | 'FocusKeyword', Target>>;
type KeyMode = 'own' | 'service';
export interface AIConfig {
  mount: string;
  form: string;
  customStyle?: boolean;
  customClass?: string;
  endpoint?: string;
  modelsEndpoint?: string;
  keyMode?: KeyMode;
  key_mode?: KeyMode;
  authMode?: KeyMode;
  provider?: string;
  base_url?: string | null;
  api_key?: string | null;
  apiKey?: string | null;
  model?: string | null;
  fields: FieldMap;
  languages?: LanguageConfig;
  fieldsByLocale?: Record<string, FieldMap>;
  models?: { value: string; label: string }[];
  defaults?: { model?: string; tone?: string; style?: string; length?: number; use_research?: boolean; instructions?: string };
}
type Config = AIConfig;

interface Preview {
  job_id: string;
  article_group_id?: string;
  article_ref?: string | null;
  status: string;
  read_token?: string;
  writing_stage?: string | null;
  result?: unknown;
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
  return { ...article, Content: content };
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
  'invalid_widget_grant', 'widget_grant_expired', 'invalid_widget_origin', 'invalid_widget_preflight',
  'site_signing_key_required', 'invalid_site_token', 'site_proof_invalid', 'site_proof_replayed',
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
const expiredGrantMessage = 'Phiên viết bài đã hết hạn. Tải lại trang để tiếp tục.';

function translationFailure(locale: string, error: unknown) {
  const message = error instanceof Error ? error.message : 'Không thể tạo bản dịch.'
  if (error instanceof WidgetError) {
    const { status, code } = error
    if (code === 'widget_grant_expired' || code === '401' || code === '419') {
      return { locale, message: expiredGrantMessage, retryable: false }
    }
    if (status === 401 || status === 403 || status === 419 ||
        ['invalid_widget_grant', 'invalid_widget_origin', 'widget_key_forbidden'].includes(code)) {
      const reason = /tải lại trang/i.test(message) ? message : `${message} Tải lại trang để tiếp tục.`
      return { locale, message: reason, retryable: false }
    }
    return { locale, message, retryable: error.disposition === 'wait' || status === 429 || (status !== undefined && status >= 500) }
  }
  // Tác vụ bị gián đoạn hoặc máy chủ báo lần dịch thất bại mà không có mã HTTP.
  return { locale, message, retryable: true }
}

async function requestJson(url: URL, signal: AbortSignal, input?: { body: string; id: string }, widgetHeaders?: Record<string, string>) {
  const headers = new Headers(widgetHeaders);
  headers.set('Accept', 'application/json');
  if (input) {
    if (!widgetHeaders) {
      const csrf = embedCsrfToken || document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
        || document.querySelector<HTMLInputElement>('input[name="_token"]')?.value;
      if (!csrf) throw new Error('Trang biên tập cần CSRF token.');
      headers.set('X-CSRF-TOKEN', csrf);
    }
    headers.set('Content-Type', 'application/json');
    headers.set('Idempotency-Key', input.id);
  }
  let response: Response
  let data
  try {
    response = await fetch(url, {
      method: input ? 'POST' : 'GET', body: input?.body, headers, signal,
      credentials: widgetHeaders ? 'omit' : 'same-origin', mode: widgetHeaders ? 'cors' : 'same-origin',
      redirect: 'error', cache: 'no-store', referrerPolicy: widgetHeaders ? 'no-referrer' : undefined,
    })
    data = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null
      throw error
    })
  } catch (error) {
    if (error instanceof TypeError) throw new ConnectionError(Boolean(widgetHeaders))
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
      throw new WidgetError(detail.code === 'widget_grant_expired' ? expiredGrantMessage : detail.message, detail.code, response.status, retryAfter)
    }
    const source = widgetHeaders ? 'CRM' : 'Website'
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

async function request(url: URL, signal: AbortSignal, input?: { body: string; id: string }, widgetHeaders?: Record<string, string>): Promise<Preview> {
  const data = await requestJson(url, signal, input, widgetHeaders);
  if (!data || typeof data.status !== 'string' || typeof data.job_id !== 'string') {
    throw new Error(`${widgetHeaders ? 'CRM' : 'Laravel'} chưa trả về job_id và trạng thái hợp lệ.`);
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

function sameOriginEndpoint(value: string) {
  const endpoint = new URL(value, location.href);
  if (endpoint.origin !== location.origin || !/^https?:$/.test(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('Endpoint cần nằm cùng origin với trang Laravel.');
  }
  return endpoint;
}

function widgetGrant(script: URL | undefined) {
  const siteId = script?.searchParams.get('site');
  const expires = script?.searchParams.get('expires');
  const signature = script?.searchParams.get('signature');
  if (!script || !/^https?:$/.test(script.protocol) || script.username || script.password ||
      !siteId || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(siteId) ||
      !expires || !/^\d{1,12}$/.test(expires) || !signature || !/^[a-f0-9]{64}$/.test(signature)) {
    throw new Error('Script CRM thiếu chữ ký website hợp lệ.');
  }
  const path = `/v1/widget/${siteId}`;
  return {
    endpoint: new URL(`${path}/previews`, script), modelsEndpoint: new URL(`${path}/models`, script),
    expiresAt: Number(expires) * 1000,
    headers: { 'X-Widget-Expires': expires, 'X-Widget-Signature': signature },
  };
}

function configuredKeyMode(config: Config): KeyMode | undefined {
  return config.keyMode ?? config.key_mode ?? config.authMode ?? (config.api_key || config.apiKey ? 'own' : undefined);
}

function ownCredentials(config: Config, direct: boolean) {
  const baseUrl = config.base_url?.trim();
  const apiKey = (config.api_key ?? config.apiKey)?.trim();
  const model = config.model?.trim();
  // An authenticated website adapter can keep all personal credentials server-side.
  if (config.modelsEndpoint && !apiKey) return undefined;
  if (!baseUrl || !apiKey || !model) {
    if (direct || (!baseUrl && !apiKey && !model) || configuredKeyMode(config) === 'service') return undefined;
    throw new Error('Cấu hình key cá nhân cần Base URL, API key và model.');
  }
  return { provider: 'openai-compatible', base_url: baseUrl, api_key: apiKey, model };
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
  const grant = config.endpoint ? undefined : widgetGrant(embedScript);
  const authorizeUrl = grant && embedAuthorizeUrl ? sameOriginEndpoint(embedAuthorizeUrl) : undefined;
  const endpoint = grant?.endpoint ?? sameOriginEndpoint(config.endpoint!);
  const modelsEndpoint = grant?.modelsEndpoint ?? (config.modelsEndpoint ? sameOriginEndpoint(config.modelsEndpoint) : undefined);
  let keyMode = configuredKeyMode(config);
  const personalCredentials = ownCredentials(config, Boolean(grant));
  if (!fields.some(field => readField(config.fields, field))) throw new Error('Cần cấu hình ít nhất một trường để điền.');
  const host = document.createElement('span');
  slot.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  css.textContent = styles;
  root.append(css);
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
  launch.hidden = Boolean(grant);
  function showLaunch() {
    launch.hidden = false;
    if (customLaunch && !launch.parentNode && host.parentNode === slot) slot.insertBefore(launch, host);
  }
  if (!grant) showLaunch();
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
  if (!grant) select('.offline strong').textContent = 'Mất kết nối với website, đang thử kết nối lại.'
  const preview = select<HTMLElement>('.preview')
  const failure = select<HTMLElement>('.failure')
  const access = select<HTMLElement>('.access')
  const accessAction = select<HTMLButtonElement>('.access-action')
  const pill = select<HTMLElement>('.pill')
  const toast = select<HTMLElement>('.toast')
  const confirm = select<HTMLDialogElement>('.confirm')
  const modelLabel = select<HTMLElement>('.model-label')
  const fixedModel = select<HTMLElement>('.fixed-model')
  const setup = select<HTMLElement>('.setup')
  const quote = select<HTMLElement>('.quote')
  const keywordInput = select<HTMLInputElement>('[name="keyword"]')
  const ownKeyOption = select<HTMLLabelElement>('.own-key-option')
  const ownKeyToggle = select<HTMLInputElement>('.own-key-toggle')
  const keyButtons = [...root.querySelectorAll<HTMLButtonElement>('.private-source button')]
  let keySource = 'site'
  let translationError: ReturnType<typeof translationFailure> | undefined
  let minimized = false
  let releaseScroll: (() => void) | undefined
  select('.eyebrow').textContent = 'Bàn biên tập · ' + location.hostname
  const updateCounter = () => { select('.counter').textContent = keywordInput.value.length + '/500' }
  keywordInput.oninput = updateCounter
  updateCounter()
  const sourceConfirm = select<HTMLLabelElement>('.source-confirm');
  const confirmInput = select<HTMLInputElement>('.source-confirm input');
  let draftSource: string | undefined;
  let widgetKey: { id: string; model: string } | undefined;
  let credits: { active: boolean; today: number; month: number; max_length?: number | null } | undefined;
  const holds = new Map<string, CreditQuote & { label: string }>();
  let creditValue: number | undefined;
  let articleQuota = false;
  let serviceProblem = '';
  let websiteKeyMode = keyMode;
  let personalModel = personalCredentials?.model ?? '';
  let personalAvailable = Boolean(personalCredentials);
  let catalogReady = !modelsEndpoint;
  let serviceAvailable = true;

  let explicitChoice = Boolean(grant);
  let model = select<HTMLInputElement | HTMLSelectElement>('[name="model"]');
  if (modelsEndpoint || (keyMode !== 'own' && config.models)) {
    const options = document.createElement('select');
    options.name = 'model';
    options.required = true;
    options.disabled = Boolean(modelsEndpoint);
    if (!modelsEndpoint) {
      for (const item of config.models ?? []) options.add(new Option(item.label, item.value));
      options.disabled = !options.length;
    }
    model.replaceWith(options);
    model = options;
  }
  model.value = personalCredentials?.model ?? config.defaults?.model ?? model.value;
  modelLabel.hidden = Boolean(modelsEndpoint) || keyMode === 'own';

  if (personalCredentials && model instanceof HTMLInputElement) model.readOnly = true;
  const tone = select<HTMLSelectElement>('[name="tone"]');
  const style = select<HTMLSelectElement>('[name="style"]');
  const useResearch = select<HTMLInputElement>('[name="use_research"]');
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
  const searchable = Array.from(form.querySelectorAll<HTMLSelectElement>('select[name]'), searchableSelect);

  let pending: {
    body: string
    id: string
    jobId?: string
    readToken?: string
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
  let proofRequired = false

  function heading(title: string, subtitle: string, canMinimize = false, error = false) {
    select('#ai-title').textContent = title
    select('#ai-subtitle').textContent = subtitle
    const tile = select('.modal-header .tile')
    tile.innerHTML = error ? icons.error : icons.spark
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
    heading('Viết bài AI', 'Xem trước bản nháp rồi mới điền vào form bài viết.')
  }

  function setStatus(message = '', error = false) {
    status.textContent = message
    status.hidden = !message
    status.classList.toggle('error', error)
  }

  function showSetup() {
    showRequest()
    setup.hidden = false
    select<HTMLElement>('.request-fields').hidden = true
    quote.textContent = 'Chưa viết được cho tới khi website kết nối xong.'
    setStatus()
    updateSubmit()
  }

  function showAccessError(error: unknown) {
    if (!(error instanceof WidgetError)) return false
    const expired = error.code === 'widget_grant_expired' || error.code === '401' || error.status === 419
    const denied = ['403', 'invalid_widget_grant', 'invalid_widget_origin', 'widget_key_forbidden'].includes(error.code)
    if (!expired && !denied && !(pending?.unconfirmedCredit && error.disposition === 'access')) return false
    form.hidden = failure.hidden = preview.hidden = activity.hidden = true
    access.hidden = false
    heading('Viết bài AI', 'Xem trước bản nháp rồi mới điền vào form bài viết.')
    select('.access strong').textContent = expired ? 'Phiên viết bài đã hết hạn' : 'Website không có quyền viết bài'
    select('.access p').textContent = expired
      ? 'Hãy lưu các thay đổi trên website rồi tải lại trang để tiếp tục.'
      : 'Liên hệ quản trị viên để kiểm tra quyền kết nối với CRM, sau đó thử lại.'
    accessAction.textContent = expired ? 'Tải lại trang' : 'Kiểm tra lại'
    accessAction.onclick = () => {
      if (expired) location.reload()
      else {
        showRequest()
        void refreshRequest()
      }
    }
    accessAction.focus({ preventScroll: true })
    return true
  }

  function showFailure(message: string, input: Record<string, string>, stage?: WritingStage) {
    form.hidden = preview.hidden = activity.hidden = true
    failure.hidden = false
    const conflict = Boolean(pending?.conflict)
    heading('Chưa viết được bài', 'Lỗi viết. Nội dung yêu cầu vẫn được giữ.', !conflict, true)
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

  function modelHold(id: string) {
    const words = editedLength ? Number(wordCount.value) : Math.min(defaultLength, credits?.max_length ?? 2500);
    return creditHoldAt(holds.get(id), words);
  }

  function insufficientCredit() {
    return Boolean(creditValue && credits && (modelHold(model.value) ?? Infinity) > Math.min(credits.today, credits.month));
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
    const hold = modelHold(model.value)
    quote.textContent = hold ? `Sẽ giữ ${format(hold)} Credit. Chỉ trừ chi phí thật, phần dư được hoàn lại.` : 'Chọn model có bảng giá.'
    quote.title = `1 Credit = ${format(creditValue)}đ. Tính cả lần thử lại và bài lỗi có phí. Hoàn phần dư.`
    showBalance()
  }

  function showBalance() {
    const own = keyMode === 'own'
    const number = select<HTMLElement>('.balance strong')
    const meter = select<HTMLElement>('.meter')
    const warning = select<HTMLElement>('.quota-alert')
    const balance = select<HTMLElement>('.balance')
    const amount = credits?.month
    balance.hidden = own
    select<HTMLElement>('.key-panel').hidden = !own
    select<HTMLElement>('.quota').hidden = !own && !credits && ownKeyOption.hidden
    if (own) {
      quote.title = ''
      quote.textContent = 'Tính vào key riêng của bạn, không trừ hạn mức.'
      warning.hidden = true
      return
    }
    if (!creditValue) {
      quote.title = ''
      quote.textContent = 'Xem trước bản nháp rồi mới điền vào form bài viết.'
    }
    number.textContent = amount == null ? 'Hạn mức CRM' : format(amount) + (creditValue ? ' Credit' : ' bài')
    const exhausted = credits?.active && (amount === 0 || credits.today === 0)
    number.classList.toggle('empty', Boolean(exhausted))
    let reset = ''
    if (exhausted) {
      const periods = periodsOf(new Date())
      reset = (amount === 0 ? periods.monthResetsAt : periods.dayResetsAt).toLocaleDateString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
      })
    }
    select('.balance span').textContent = amount === 0 && reset ? 'còn lại · cấp lại ' + reset
      : amount == null ? '' : 'còn tháng này' + (credits?.today == null ? '' : ` · ${format(credits.today)} hôm nay`)
    const hold = creditValue ? modelHold(model.value) : 1
    // API chỉ trả số dư. Thể hiện phần dự kiến giữ trong số còn dùng được.
    meter.hidden = amount == null || hold == null
    if (amount != null && hold != null && credits) {
      const available = Math.min(amount, credits.today ?? amount)
      const ratio = available ? Math.min(1, hold / available) : 0
      meter.title = 'Phần tạm giữ trong hạn mức còn dùng được hôm nay'
      select<HTMLElement>('.meter i').style.width = ratio * 100 + '%'
    }
    const problem = serviceProblem || (insufficientCredit() ? 'Không đủ Credit cho model này.' : '')
    warning.hidden = !problem || Boolean(pending?.unconfirmedCredit)
    select('.quota-alert strong').textContent = problem
    select('.quota-alert span').textContent = (reset ? `Hạn mức cấp lại ngày ${reset}. ` : '') +
      (personalAvailable ? 'Bật “Dùng key riêng” để viết ngay bằng key của bạn.' : '')
  }

  model.addEventListener('change', () => {
    if (creditValue) { showCreditBalance(); updateSubmit(); }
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
      quote.textContent = wait ? `Chưa xác nhận được yêu cầu trước. ${countdown}.`
        : 'Chưa xác nhận được yêu cầu trước. Bấm Viết ngay để kiểm tra lại yêu cầu đó.'
    }
    const unavailable = (!sourceConfirm.hidden && !confirmInput.checked) ||
      (keyMode === 'own' ? !personalAvailable : model.disabled || insufficientCredit())
    submit.disabled = Boolean(blocked || !setup.hidden || busy || catalogRequest || !catalogReady || (!verifyOnly && unavailable))
    close.disabled = stop.disabled = closeLocked()
    // Trình duyệt có thể phát cancel không hủy được khi nhấn Esc liên tục.
    dialog.setAttribute('closedby', close.disabled ? 'none' : 'closerequest')
    select<HTMLButtonElement>('.rewrite').disabled = busy || Boolean(pending?.unconfirmedCredit)
    const retry = select<HTMLButtonElement>('.retry')
    retry.disabled = blocked || Boolean(catalogRequest)
    retry.textContent = wait ? countdown : pending?.unconfirmedCredit || pending?.jobId ? 'Thử lại' : 'Viết lại'
    select<HTMLButtonElement>('.edit').disabled = Boolean(catalogRequest || pending?.conflict)
    accept.disabled = busy || !drafts.has(sourceLocale) || Boolean(translationRequested && languages?.targets.some(locale => !drafts.has(locale)));
    translate.disabled = busy || blocked
    if (translationError) translate.textContent = wait ? countdown : 'Thử lại bản dịch'
    translate.hidden = translationError?.retryable === false || !languages?.targets.length ||
      !drafts.has(sourceLocale) || languages.targets.every(locale => drafts.has(locale))
    for (const tab of previewLanguage.querySelectorAll<HTMLButtonElement>('[role="tab"]')) tab.disabled = busy || tab.hasAttribute('aria-disabled')
    form.setAttribute('aria-busy', String(busy || Boolean(catalogRequest)))
  }

  // A site-supplied key and a CRM authorization are distinct sources. Never
  // include one source's credentials when the editor selects the other.
  function selectedWidgetKey() {
    return keyMode === 'own' && (!personalCredentials || keySource === 'crm') ? widgetKey : undefined;
  }

  function sourceId() {
    return keyMode === 'own' ? selectedWidgetKey()?.id ?? 'site' : creditValue ? 'credits' : 'service';
  }

  function updateKeyChoice() {
    sourceConfirm.hidden = true;
    confirmInput.checked = false;
    keyMode = websiteKeyMode === 'own' || ownKeyToggle.checked ? 'own' : 'service';
    const limit = keyMode === 'service' && credits?.max_length != null ? Math.max(600, Math.min(2500, credits.max_length)) : 2500;
    wordCount.max = String(limit);
    if (!editedLength) wordCount.value = String(Math.min(defaultLength, limit))
    displayLength()
    const own = keyMode === 'own'
    ownKeyOption.hidden = !catalogReady || !personalAvailable || !modelsEndpoint && !own
    ownKeyToggle.disabled = websiteKeyMode === 'own'
    ownKeyToggle.checked = own
    modelLabel.hidden = !catalogReady || own
    const selected = selectedWidgetKey()
    if (own) keySource = selected ? 'crm' : 'site'
    for (const button of keyButtons) {
      button.hidden = button.value === 'crm' ? !widgetKey : !personalCredentials && Boolean(widgetKey)
      button.setAttribute('aria-pressed', String(button.value === keySource))
    }
    fixedModel.hidden = !catalogReady || !own || !personalAvailable || !personalModel && !selected
    select('.fixed-model span').textContent = selected?.model ?? personalModel
    if (!own && creditValue) showCreditBalance()
    else showBalance()
    // Keep the allocated model selection intact when switching to a private key.
    model.required = keyMode !== 'own';
    if (model instanceof HTMLSelectElement) model.disabled = !catalogReady || own || !serviceAvailable || !model.options.length
    updateSubmit();
  }
  ownKeyToggle.onchange = () => {
    setStatus()
    updateKeyChoice()
  }
  for (const button of keyButtons) {
    button.onclick = () => {
      if (keySource === button.value) return
      keySource = button.value
      updateKeyChoice()
    }
  }
  confirmInput.onchange = updateSubmit;

  function restoreKeyChoice() {
    // Refresh permissions on every open, but keep the payment choice with the draft.
    ownKeyToggle.checked = Boolean(personalAvailable && draftSource && draftSource !== 'service' && draftSource !== 'credits');
    keySource = widgetKey && draftSource === widgetKey.id ? 'crm' : 'site';
    updateKeyChoice();
    if (draftSource && draftSource !== sourceId() && (keyMode === 'own' ? personalAvailable : serviceAvailable)) {
      const label = keyMode === 'service' ? (creditValue ? 'Credit' : 'tín dụng') : selectedWidgetKey() ? 'key đã lưu trong CRM' : 'key trên website';
      select('.source-confirm span').textContent = `Nguồn viết đã thay đổi. Tôi đồng ý dùng ${label} cho bản nháp này.`;
      sourceConfirm.hidden = false;
    }
  }

  function startWriting(input: Record<string, unknown>, locale: string) {
    const translatingNow = languages && locale !== sourceLocale
    access.hidden = form.hidden = preview.hidden = failure.hidden = true
    activity.hidden = false
    select<HTMLElement>('.activity .scroll').scrollTop = 0
    heading(translatingNow ? 'Đang dịch bài' : 'Đang viết bài',
      translatingNow ? 'Bạn có thể thu nhỏ cửa sổ, bài vẫn tiếp tục dịch.' : 'Bạn có thể thu nhỏ cửa sổ, bài vẫn tiếp tục viết.', true)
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

  async function refreshModels(url: URL, menu: HTMLSelectElement) {
    const selected = menu.value || config.defaults?.model;
    const loading = new AbortController();
    catalogRequest = loading
    form.classList.add('loading')
    catalogReady = false;
    sourceConfirm.hidden = true;
    fixedModel.hidden = setup.hidden = true
    select<HTMLElement>('.request-fields').hidden = false
    select<HTMLElement>('.quota').hidden = select<HTMLElement>('.quota-alert').hidden = true
    widgetKey = undefined;
    credits = undefined;
    creditValue = undefined;
    articleQuota = false;
    holds.clear();
    serviceProblem = '';
    quote.textContent = 'Đang kiểm tra nguồn viết bài…'
    ownKeyOption.hidden = true;
    menu.replaceChildren(new Option('Đang tải danh sách model…', ''));
    menu.disabled = true;
    modelLabel.hidden = true;
    setStatus();
    updateSubmit();
    try {
      if (grant && Date.now() >= grant.expiresAt) throw new WidgetError(expiredGrantMessage, 'widget_grant_expired');
      const response = await requestJson(url, loading.signal, undefined, grant?.headers);
      proofRequired = response?.proof_required === true
      if (!Array.isArray(response?.data)) throw new Error('invalid_models');
      if ((grant || response.key_mode !== undefined) && response.key_mode !== 'own' && response.key_mode !== 'service') {
        throw new Error('invalid_key_mode');
      }
      loading.signal.throwIfAborted();
      // CRM metadata overrides the optional legacy embed hint on every open.
      websiteKeyMode = response.key_mode ?? configuredKeyMode(config) ?? 'service';
      personalModel = personalCredentials?.model ?? (typeof response.own_model === 'string' ? response.own_model.trim() :
        typeof response.model === 'string' ? response.model.trim() : '');
      if (grant && proofRequired && typeof response.widget_key?.id === 'string' && response.widget_key.id &&
          typeof response.widget_key.model === 'string' && response.widget_key.model) widgetKey = response.widget_key;
      if ((grant || response.quota_mode === 'credits') && websiteKeyMode === 'service') {
        credits = response.credits;
        articleQuota = response.quota_mode === 'articles';
        if (response.quota_mode === 'credits') {
          if (!credits || !Number.isSafeInteger(response.credit_value_vnd) || response.credit_value_vnd < 1) throw new Error('invalid_credit_config');
          creditValue = response.credit_value_vnd;
        }
      }
      personalAvailable = grant ? Boolean(personalCredentials || widgetKey) : Boolean(personalCredentials) ||
        (response.has_own_credentials === true || websiteKeyMode === 'own' && response.own_key_configured !== false) && Boolean(personalModel);
      explicitChoice = Boolean(grant || creditValue) || websiteKeyMode === 'service' && personalAvailable;
      if (websiteKeyMode === 'own') {
        catalogReady = true;
        showLaunch();
        serviceAvailable = false;
        menu.replaceChildren(new Option(personalModel, personalModel));
        restoreKeyChoice();
        if (!personalAvailable) setStatus(grant
          ? 'Cấu hình key riêng trên website hoặc cho phép widget dùng key trong CRM ở mục Website → Widget viết bài.'
          : 'Website dùng key riêng. Quản trị viên cần cấu hình Base URL, API key và model ở backend Laravel.', true);
        return;
      }
      const options = response.data.map((row: { model?: unknown; display_name?: unknown; provider_display_name?: unknown; credit_hold?: unknown; credit_holds?: CreditQuote['credit_holds'] } | null) => {
        if (typeof row?.model !== 'string' || !row.model.trim() ||
            typeof row.display_name !== 'string' || !row.display_name.trim()) throw new Error('invalid_model');
        const label = typeof row.provider_display_name === 'string' && row.provider_display_name.trim()
          ? `${row.display_name} · ${row.provider_display_name}` : row.display_name;
        const option = new Option(label, row.model)
        option.dataset.name = row.display_name
        if (typeof row.provider_display_name === 'string') option.dataset.provider = row.provider_display_name
        if (creditValue) {
          const hold = Number(row.credit_hold)
          if (!Number.isFinite(hold) || hold <= 0) throw new Error('invalid_credit_hold');
          if (row.credit_holds != null && (!Array.isArray(row.credit_holds) || row.credit_holds.some(
            tier => !Number.isSafeInteger(tier.through) || !Number.isSafeInteger(tier.amount) || tier.amount <= 0))) {
            throw new Error('invalid_credit_hold');
          }
          holds.set(row.model, { label, credit_hold: hold, credit_holds: row.credit_holds });
        }
        return option
      });
      loading.signal.throwIfAborted();
      catalogReady = true;
      showLaunch();
      menu.replaceChildren(...options);
      serviceProblem = credits && !credits.active ? 'Gói tín dụng chưa có hiệu lực hoặc đã hết hạn.'
        : credits && !credits.month ? (creditValue ? 'Đã hết Credit tháng này.' : 'Đã hết tín dụng tháng này.')
        : credits && !credits.today ? (creditValue ? 'Đã hết Credit hôm nay.' : 'Đã hết lượt viết hôm nay.')
        : credits?.max_length != null && credits.max_length < 600 ? 'Gói chưa cho phép viết tối thiểu 600 từ. Hãy liên hệ quản trị viên.'
        : !options.length ? (creditValue ? 'Chưa có model khả dụng có bảng giá.' : 'Website chưa có model được cấp.') : '';
      if (options.length) {
        if (selected && options.some((option: HTMLOptionElement) => option.value === selected)) menu.value = selected;
        else if (credits && creditValue) {
          const balance = Math.min(credits.today, credits.month);
          const affordable = options.find((option: HTMLOptionElement) => (modelHold(option.value) ?? Infinity) <= balance);
          if (affordable) menu.value = affordable.value;
        }
        menu.disabled = false;
      } else {
        menu.add(new Option('Website chưa có model được cấp.', ''));
      }
      serviceAvailable = !serviceProblem || Boolean(pending?.unconfirmedCredit)
      restoreKeyChoice();
    } catch (error) {
      if (!loading.signal.aborted) {
        catalogReady = false;
        quote.textContent = 'Chưa xác nhận được nguồn viết bài.'
        personalAvailable = false;
        ownKeyOption.hidden = true;
        modelLabel.hidden = keyMode === 'own';
        menu.disabled = true;
        menu.replaceChildren(new Option('Tải model thất bại. Đóng rồi mở lại để thử.', ''));
        if (error instanceof WidgetError && error.code === 'site_signing_key_required') showSetup()
        else if (!showAccessError(error)) setStatus(error instanceof WidgetError || error instanceof ConnectionError
          ? error.message : 'Không tải được cấu hình website. Đóng rồi mở lại để thử.', true)
      }
    } finally {
      if (catalogRequest === loading) {
        catalogRequest = undefined
        form.classList.remove('loading')
        updateSubmit()
        if (dialog.open && catalogReady && !form.hidden && setup.hidden) keywordInput.focus({ preventScroll: true })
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
    select('.criteria').textContent = `${report.passed} tiêu chí đạt`
    select('.seo-summary').textContent = `${report.score}/100 điểm tiêu chí nội bộ · ${report.passed}/${report.applicable} tiêu chí đạt · ${report.warnings.length} tiêu chí cần xem lại.`;
    select('.seo-repair').textContent = job.seo_repair_status === 'applied'
      ? 'Đã áp dụng chỉnh sửa SEO. Báo cáo được kiểm tra từ bản cuối trong CRM.'
      : job.seo_repair_status === 'kept_draft'
        ? 'CRM giữ lại bản nháp vì lượt chỉnh sửa SEO chưa hoàn tất hoặc chưa cải thiện đủ các tiêu chí. Xem các gợi ý dưới đây.'
        : job.seo_repair_status === 'skipped'
          ? 'CRM đã lưu bài. Các tiêu chí còn thiếu cần được biên tập viên xem lại.'
          : 'Đây là kết quả kiểm tra của bài viết được lưu trong CRM.';
    const excluded = report.findings.filter(finding => !finding.applicable && !finding.advisory).length;
    const advisory = report.findings.filter(finding => finding.advisory).length;
    select('.seo-details-label').textContent = `${report.findings.length} tiêu chí SEO (${report.applicable} áp dụng, ${excluded} chưa áp dụng${advisory ? `, ${advisory} tham khảo` : ''})`;
    const findings = select('.seo-findings');
    findings.replaceChildren();
    for (const finding of report.findings) {
      const row = document.createElement('li');
      const state = finding.advisory ? 'Tham khảo' : !finding.applicable ? 'Chưa áp dụng' : finding.passed ? 'Đạt' : 'Cần xem lại';
      row.dataset.state = !finding.applicable ? 'excluded' : finding.passed ? 'passed' : 'warning';
      const label = document.createElement('strong');
      label.textContent = `${finding.label}: ${state}`;
      row.append(label);
      if ((!finding.passed || finding.advisory) && finding.message) {
        const message = document.createElement('p');
        message.textContent = finding.message;
        row.append(message);
      }
      findings.append(row);
    }
  }

  function showArticle(draft: Draft, focusResult = true) {
    const { article, job, keyword, locale } = draft;
    heading('Bản nháp đã sẵn sàng', languages?.targets.length
      ? 'Kiểm tra từng ngôn ngữ rồi bấm Áp dụng.' : 'Kiểm tra nội dung rồi bấm Áp dụng.')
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
        badge.textContent = '✓'
        badge.setAttribute('aria-label', 'Đã dịch')
      } else if (code === translationError?.locale) {
        badge.className = 'failed'
        badge.textContent = '! Lỗi'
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
    error.textContent = translationError ? `Chưa thể áp dụng. ${translationError.message}` : ''
    select('.title').textContent = article.Title;
    const metadata = select('.metadata');
    metadata.replaceChildren();
    for (const [label, value] of [
      ['Tiêu đề SEO', article.SeoTitle], ['Slug', article.Slug], ['Mô tả', article.Desc], ['Mô tả SEO', article.Description],
      ['Từ khóa chính', keyword], ['Từ khóa liên quan', article.Keywords.join(', ')],
    ]) {
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      metadata.append(term, detail);
    }
    const body = select<HTMLElement>('.body')
    body.innerHTML = articlePreviewHtml(article.Content)
    const images = body.querySelectorAll('img')
    select('.words').textContent = format(job.seo_report?.metrics?.words ?? body.textContent.trim().split(/\s+/).filter(Boolean).length) + ' từ'
    select('.image-count').textContent = images.length + ' ảnh'
    const cover = select<HTMLElement>('.cover')
    cover.hidden = true
    const first = images[0]
    if (first && (first === body.firstElementChild || first.closest('figure') === body.firstElementChild)) {
      first.classList.add('hero')
      first.onerror = () => {
        if (!body.contains(first)) return
        first.hidden = true
        cover.hidden = false
      }
    }
    select<HTMLElement>('.preview .scroll').scrollTop = 0
    for (const section of [select<HTMLElement>('.body'), select<HTMLElement>('.title')]) {
      section.lang = locale;
      section.dir = /^(ar|fa|he|ur|ps|sd|ug|yi)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
    }
    showSeoReport(job);
    activity.hidden = failure.hidden = form.hidden = true
    preview.hidden = false
    updateSubmit();
    if (focusResult) accept.focus();
    else previewLanguage.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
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
      if (!task.jobId && grant && Date.now() >= grant.expiresAt) throw new WidgetError(expiredGrantMessage, 'widget_grant_expired');
      let createHeaders: Record<string, string> | undefined = grant?.headers;
      if (!task.jobId && grant && proofRequired) {
        if (!authorizeUrl) throw new Error('Website cần cập nhật tích hợp để cấp chữ ký cho từng yêu cầu viết.');
        const authorization = await requestJson(authorizeUrl, running.signal, { body: JSON.stringify({ body: task.body, id: task.id }), id: task.id });
        if (typeof authorization?.proof !== 'string' || !authorization.proof) throw new Error('Website chưa cấp chữ ký hợp lệ cho yêu cầu viết.');
        createHeaders = { ...grant.headers, 'X-Site-Proof': authorization.proof };
      }
      let job = task.jobId
        ? await readJob(() => request(jobUrl(endpoint, task.jobId!), running.signal, undefined, task.readToken ? { 'X-Widget-Read-Token': task.readToken } : undefined))
        : await request(endpoint, running.signal, task, createHeaders)
      running.signal.throwIfAborted()
      if (!task.jobId) {
        if (grant && (typeof job.read_token !== 'string' || !job.read_token)) throw new Error('CRM chưa trả mã đọc kết quả bài viết.');
        task.jobId = job.job_id;
        task.readToken = grant ? job.read_token : undefined
        delete task.unconfirmedCredit
        updateSubmit()
      }
      const readHeaders = task.readToken ? { 'X-Widget-Read-Token': task.readToken } : undefined;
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
        job = await readJob(() => request(jobUrl(endpoint, task.jobId!), running.signal, undefined, readHeaders))
      }
      if (job.status !== 'ready') {
        if (isWritingStage(job.writing_stage)) task.stage = job.writing_stage
        pending = undefined
        throw new Error(job.error_message || (isTranslation ? 'Yêu cầu dịch bài đã dừng.' : 'Yêu cầu viết bài đã dừng.'));
      }
      running.signal.throwIfAborted();
      progress.stage('done', isTranslation ? 'Đã dịch' : 'Đã viết')
      const article = grant
        ? await readJob(() => requestJson(jobUrl(endpoint, task.jobId!, true), running.signal, undefined, readHeaders))
        : job.result;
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
      } else if (error instanceof WidgetError && error.code === 'site_signing_key_required') showSetup()
      else if (!showAccessError(error)) {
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
        if (!translating && !preview.hidden && status.hidden) accept.focus({ preventScroll: true })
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
        const body = JSON.stringify({ ...originalRequest, locale, use_research: false,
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
        if (!accept.disabled) accept.focus({ preventScroll: true })
        else previewLanguage.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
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
    model.value = personalCredentials?.model ?? config.defaults?.model ?? (model instanceof HTMLSelectElement ? model.options[0]?.value ?? '' : '');
    tone.value = toneOptions.includes(config.defaults?.tone ?? '') ? config.defaults!.tone! : 'Thân thiện';
    style.value = styleOptions.includes(config.defaults?.style ?? '') ? config.defaults!.style! : 'Hướng dẫn';
    editedLength = false;
    select<HTMLTextAreaElement>('[name="instructions"]').value = config.defaults?.instructions ?? '';
    useResearch.checked = config.defaults?.use_research ?? true;
    translate.textContent = 'Dịch sang các ngôn ngữ khác';
    setStatus();
    updateKeyChoice();
  }

  async function refreshRequest() {
    if (modelsEndpoint && model instanceof HTMLSelectElement) await refreshModels(modelsEndpoint, model)
    else updateSubmit()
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
    if (!dialog.open || !originalRequest || !access.hidden || !setup.hidden) return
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
    if (catalogReady && (keyMode === 'own' ? personalAvailable : serviceAvailable) &&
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
    const selected = selectedWidgetKey();
    const requestBody: Record<string, string | number> = {
      ...body,
      ...(selected ? { widget_key: selected.id } : keyMode === 'own' && personalCredentials ? personalCredentials : {}),
      ...(explicitChoice ? { key_mode: keyMode ?? 'service' } : {}),
      model: selected?.model ?? (keyMode === 'own' ? personalModel : body.model),
      length: Number(body.length),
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
    if (keyMode !== 'own' || !personalCredentials || selected) {
      delete requestBody.provider;
      delete requestBody.base_url;
      delete requestBody.api_key;
      delete requestBody.apiKey;
      delete requestBody.keyAI;
    }
    try {
      const expected = keyMode !== 'service' ? undefined : creditValue ?
        { mode: 'credits', credit_value_vnd: creditValue, credit_hold: modelHold(model.value) } :
        articleQuota ? { mode: 'articles' } : undefined;
      originalRequest = { ...requestBody,
        ...(expected ? { expected_quota: expected } : {}),
        ...(articleRef ? { article_ref: articleRef } : {}),
        ...(languages ? { languages, locale: sourceLocale } : {}),
        use_research: useResearch.checked,
      };
      const body = JSON.stringify(originalRequest);
      if (new TextEncoder().encode(body).length > WIDGET_REQUEST_BODY_LIMIT) throw new Error('Nội dung yêu cầu vượt giới hạn chuyển ngữ.');
      void run(body);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Không đọc được bản gốc.', true); }
  };
  function confirmOverwrite(locales: string[]) {
    const names = locales.map(languageLabel).join(', ')
    select('#confirm-hint').textContent = `Nội dung hiện có trong form (${names}) sẽ được thay bằng bản nháp này. Các bản dịch được điền vào ô ngôn ngữ tương ứng.`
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
        return Boolean(typeof target === 'object' && target.getValue ? target.getValue(element).trim()
          : element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value.trim() : element.textContent?.trim());
      }));
      if (languages && occupied.length && !await confirmOverwrite(occupied.map(draft => draft.locale))) return
      const apply = completed.flatMap(draft => prepareWrites(fieldsFor(draft.locale), draft.article, draft.keyword));
      for (const write of apply) await write();
      const original = drafts.get(sourceLocale)!;
      articleForm.dispatchEvent(new CustomEvent('crm-ai:article-group', { bubbles: true, detail: {
        article_ref: articleRef ?? null, article_group_id: original.job.article_group_id ?? null,
        source_job_id: original.job.job_id,
      } }));
      const mapping = fieldsFor(sourceLocale).fields
      const hasImage = Boolean(mapping.Title && mapping.Content && (mapping.SeoTitle || mapping.Description) && select('.body img'))
      resetSession()
      dialog.close()
      select('.toast p').textContent = hasImage
        ? 'Tiêu đề, nội dung, ảnh và SEO đã điền. Kiểm tra lại rồi bấm Đăng.'
        : 'Kiểm tra lại nội dung rồi bấm Đăng.'
      toast.hidden = false
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Không thể điền bài vào form.', true);
    } finally {
      applying = false;
      accept.disabled = false
      updateSubmit()
      if (dialog.open) accept.focus({ preventScroll: true })
    }
  };
  showRequest()
  displayLength()
  if (grant && modelsEndpoint && model instanceof HTMLSelectElement) void refreshModels(modelsEndpoint, model)
  else if (!modelsEndpoint) updateKeyChoice()
  return { destroy() {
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
  interface Window { AIWriter: { mount: typeof mount } }
}
window.AIWriter = { mount };
