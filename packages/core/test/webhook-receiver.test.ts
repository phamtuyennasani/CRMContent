import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { sendWebhook, type WebhookMessage } from '../src/deliveries/webhook.ts'
import { webhookReceiverLaravel, webhookReceiverPhp, webhookSecretPlaceholder } from '../src/sites/webhook-receiver.ts'

// Chạy file nhận bài PHP thật bằng máy chủ có sẵn của PHP; bỏ qua khi máy không có PHP.
const php = spawnSync('php', ['-v']).status === 0
const secret = "khoa-'thu\\nghiem-123"
const crm = 'https://crm.example'
let dir = ''
let server: ChildProcess | undefined
let url = ''

async function freePort() {
  return new Promise<number>(resolve => {
    const socket = createServer().listen(0, '127.0.0.1', () => {
      const { port } = socket.address() as { port: number }
      socket.close(() => resolve(port))
    })
  })
}

beforeAll(async () => {
  if (!php) return
  dir = mkdtempSync(join(tmpdir(), 'crm-webhook-'))
  const source = webhookReceiverPhp({ secret, siteName: 'Web */ thử', crmUrl: crm })
  // Hàm lưu bài mẫu: ghi bài nhận được ra tệp để kiểm tra.
  const saved = source.replace(/function crm_save_article\(array \$article\): int\|string\n\{[\s\S]*?\n\}/,
    `function crm_save_article(array $article): int|string\n{\n    file_put_contents(__DIR__ . '/saved-' . count(glob(__DIR__ . '/saved-*')) . '.json', json_encode($article));\n    return 41 + count(glob(__DIR__ . '/saved-*'));\n}`)
  expect(saved).not.toBe(source)
  writeFileSync(join(dir, 'crm-webhook.php'), saved)
  expect(spawnSync('php', ['-l', join(dir, 'crm-webhook.php')]).status).toBe(0)
  const port = await freePort()
  server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', dir], { stdio: 'ignore' })
  url = `http://127.0.0.1:${port}/crm-webhook.php`
  for (let i = 0; i < 50; i++) {
    const ok = await fetch(url).then(() => true, () => false)
    if (ok) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
})

afterAll(() => {
  server?.kill()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

async function article() {
  const webp = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#4a7' } }).webp().toBuffer()
  const inline = `${crm}/media/thu-dan-4cbd02c7eac1.webp`
  return JSON.stringify([{
    Title: 'Chọn đàn', Slug: 'chon-dan', Content: `<p>Mở bài</p><figure><img src="${inline}" alt="Thử"><figcaption>Thử đàn</figcaption></figure>`,
    Image: { Url: `${crm}/media/chon-dan-4cbd02c7eac1.webp`, Alt: 'Bìa' },
    Images: [
      { Slot: 0, Role: 'cover', FileName: 'chon-dan-4cbd02c7eac1.webp', Url: `${crm}/media/chon-dan-4cbd02c7eac1.webp`, MimeType: 'image/webp', Width: 8, Height: 6, Base64: webp.toString('base64') },
      { Slot: 1, Role: 'inline', FileName: 'thu-dan-4cbd02c7eac1.webp', Url: inline, MimeType: 'image/webp', Width: 8, Height: 6, Base64: webp.toString('base64') },
    ],
  }])
}

const send = (message: Partial<WebhookMessage> & { body: string }) => sendWebhook({
  url, secret, event: 'article.ready', eventId: 'su-kien-1', jobId: 'job-1', clientRequestId: 'req-1', ...message,
}, { policy: { allowPrivate: true } })

test.skipIf(!php)('file nhận bài kiểm chữ ký, lưu ảnh, thay đường dẫn và trả mã bài', async () => {
  const body = await article()
  const first = await send({ body })
  expect(first.status).toBe(200)
  expect(first.acknowledgement).toEqual({ success: true, id_post: 42 })
  expect(readdirSync(join(dir, 'uploads/crm')).sort()).toEqual(['chon-dan-4cbd02c7eac1.webp', 'thu-dan-4cbd02c7eac1.webp'])
  const stored = JSON.parse(readFileSync(join(dir, 'saved-0.json'), 'utf8'))
  expect(stored.Image.Url).toBe('/uploads/crm/chon-dan-4cbd02c7eac1.webp')
  expect(stored.Content).toContain('<img src="/uploads/crm/thu-dan-4cbd02c7eac1.webp" alt="Thử">')
  expect(stored.Content).not.toContain(crm)
  expect(JSON.stringify(stored.Images)).not.toContain('Base64')

  // Gửi lại cùng X-Event-Id: trả mã bài cũ, không lưu thêm bài.
  const again = await send({ body })
  expect(again.acknowledgement).toEqual({ success: true, id_post: 42 })
  expect(existsSync(join(dir, 'saved-1.json'))).toBe(false)
})

test.skipIf(!php)('từ chối chữ ký sai, yêu cầu cũ và sự kiện khác article.ready', async () => {
  const body = await article()
  expect((await sendWebhook({ url, secret: 'khoa-khac', event: 'article.ready', eventId: 'e2', jobId: 'j', clientRequestId: 'r', body },
    { policy: { allowPrivate: true } })).status).toBe(401)
  const old = String(Math.floor(Date.now() / 1000) - 600)
  expect((await send({ body, eventId: 'e3', timestamp: old })).status).toBe(401)
  const failed = await send({ event: 'article.failed', eventId: 'e4', body: JSON.stringify({ error: { code: 'x', message: 'y' } }) })
  expect(failed.status).toBe(400)
  expect(existsSync(join(dir, 'saved-1.json'))).toBe(false)
  expect((await fetch(url)).status).toBe(405)
})

test.skipIf(!php)('article.updated: chưa viết hàm cập nhật thì từ chối, đã viết thì ghi đè đúng bài và không tạo bài mới', async () => {
  const [item] = JSON.parse(await article()) as [Record<string, unknown>]
  const body = JSON.stringify([{ ...item, Title: 'Chọn đàn (đã sửa)', IdPost: 42 }])
  // Code mẫu chưa viết crm_update_article: HTTP 400, CRM dừng gửi.
  const unsupported = await send({ event: 'article.updated', eventId: 'u1', body })
  expect(unsupported.status).toBe(400)
  expect(unsupported.acknowledgement).toBeNull()

  const source = readFileSync(join(dir, 'crm-webhook.php'), 'utf8')
  const updating = source.replace(/function crm_update_article\(int\|string \$idPost, array \$article\): int\|string\|null\n\{[\s\S]*?\n\}/,
    `function crm_update_article(int|string $idPost, array $article): int|string|null\n{\n    file_put_contents(__DIR__ . '/updated.json', json_encode(['id' => $idPost, 'article' => $article]));\n    return $idPost;\n}`)
  expect(updating).not.toBe(source)
  writeFileSync(join(dir, 'cap-nhat.php'), updating)
  expect(spawnSync('php', ['-l', join(dir, 'cap-nhat.php')]).status).toBe(0)
  const target = url.replace('crm-webhook.php', 'cap-nhat.php')
  const update = (message: Partial<WebhookMessage> & { body: string }) => sendWebhook({
    url: target, secret, event: 'article.updated', eventId: 'u2', jobId: 'job-1', clientRequestId: 'req-1', ...message }, { policy: { allowPrivate: true } })
  const saves = () => readdirSync(dir).filter(name => name.startsWith('saved-')).length
  const before = saves()
  expect((await update({ body })).acknowledgement).toEqual({ success: true, id_post: 42 })
  const stored = JSON.parse(readFileSync(join(dir, 'updated.json'), 'utf8'))
  expect(stored).toMatchObject({ id: 42, article: { Title: 'Chọn đàn (đã sửa)', Image: { Url: '/uploads/crm/chon-dan-4cbd02c7eac1.webp' } } })
  expect(stored.article.Content).toContain('<img src="/uploads/crm/thu-dan-4cbd02c7eac1.webp" alt="Thử">')
  expect(saves()).toBe(before)
  // Thiếu mã bài thì không đoán: từ chối, không tạo bài mới.
  expect((await update({ eventId: 'u3', body: JSON.stringify([item]) })).status).toBe(400)
  expect(saves()).toBe(before)
})

test.skipIf(!php)('code mẫu chưa dán khóa thì không nhận bài', async () => {
  const sample = join(dir, 'mau.php')
  writeFileSync(sample, webhookReceiverPhp({ secret: null, crmUrl: crm }))
  expect(spawnSync('php', ['-l', sample]).status).toBe(0)
  const result = await sendWebhook({ url: url.replace('crm-webhook.php', 'mau.php'), secret: webhookSecretPlaceholder, event: 'article.ready',
    eventId: 'e5', jobId: 'j', clientRequestId: 'r', body: await article() }, { policy: { allowPrivate: true } })
  expect(result.status).toBe(500)
  expect(result.acknowledgement).toBeNull()
})

test('khóa và tên website được đặt an toàn trong file PHP', () => {
  const source = webhookReceiverPhp({ secret: "a'b\\c", siteName: 'x */ <?php', crmUrl: crm })
  expect(source).toContain("const CRM_WEBHOOK_SECRET = 'a\\'b\\\\c';")
  expect(source).not.toContain('x */')
})

// Bản Laravel: chạy controller thật trên lớp giả tối thiểu của Request, Cache, Storage, Log thay cho framework.
const laravelShim = `<?php
namespace Illuminate\\Contracts\\Cache { class LockTimeoutException extends \\Exception {} }
namespace Illuminate\\Http {
  class Request {
    public function getContent(): string { return (string) file_get_contents('php://input'); }
    public function header(string $name): ?string { return $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', $name))] ?? null; }
  }
  class JsonResponse { public function __construct(public array $data, public int $status = 200) {} }
}
namespace Illuminate\\Support\\Facades {
  class Cache {
    private static function file(string $key): string { return __DIR__ . '/cache-' . md5($key); }
    public static function has(string $key): bool { return is_file(self::file($key)); }
    public static function get(string $key): mixed { return json_decode(file_get_contents(self::file($key)), true); }
    public static function forever(string $key, mixed $value): void { file_put_contents(self::file($key), json_encode($value)); }
    public static function lock(string $key, int $seconds): object {
      return new class { public function block(int $wait, callable $run): mixed { return $run(); } };
    }
  }
  class Log { public static function info(...$a): void {} public static function error(...$a): void {} }
  class Storage {
    public static function disk(string $name): object {
      return new class {
        private function path(string $p): string { return __DIR__ . '/storage/' . $p; }
        public function exists(string $p): bool { return is_file($this->path($p)); }
        public function get(string $p): string { return file_get_contents($this->path($p)); }
        public function put(string $p, string $b): bool { @mkdir(dirname($this->path($p)), 0755, true); return file_put_contents($this->path($p), $b) !== false; }
        public function url(string $p): string { return '/storage/' . $p; }
      };
    }
  }
}
namespace App\\Http\\Controllers { abstract class Controller {} }
namespace {
  function config(string $key) { return getenv('CRM_WEBHOOK_SECRET') ?: $GLOBALS['secret']; }
  function e(string $v): string { return htmlspecialchars($v, ENT_QUOTES, 'UTF-8'); }
  function response() { return new class { public function json(array $d, int $s = 200) { return new Illuminate\\Http\\JsonResponse($d, $s); } }; }
}
`

test.skipIf(!php)('bản Laravel kiểm chữ ký, lưu ảnh vào Storage, chống gửi trùng', async () => {
  const files = webhookReceiverLaravel({ secret, crmUrl: crm })
  expect(files.map(file => file.name)).toEqual(['.env', 'config/services.php', 'routes/web.php', 'app/Http/Controllers/CrmWebhookController.php'])
  const env = files[0]!.code.split('=')[1]!
  const controller = files[3]!.code.replace(/private function saveArticle\(array \$article\): int\|string\n    \{[\s\S]*?\n    \}/,
    `private function saveArticle(array $article): int|string\n    {\n        file_put_contents(__DIR__ . '/laravel-saved.json', json_encode($article));\n        return 'bai-7';\n    }`)
  const laravel = join(dir, 'laravel')
  mkdirSync(laravel)
  writeFileSync(join(laravel, 'shim.php'), laravelShim)
  writeFileSync(join(laravel, 'CrmWebhookController.php'), controller)
  writeFileSync(join(laravel, 'index.php'), `<?php
require __DIR__ . '/shim.php';
require __DIR__ . '/CrmWebhookController.php';
$GLOBALS['secret'] = ${JSON.stringify(env)};
$response = (new App\\Http\\Controllers\\CrmWebhookController)(new Illuminate\\Http\\Request);
http_response_code($response->status);
header('Content-Type: application/json');
echo json_encode($response->data);
`)
  expect(spawnSync('php', ['-l', join(laravel, 'CrmWebhookController.php')]).status).toBe(0)
  const target = url.replace('crm-webhook.php', 'laravel/index.php')
  const message = { url: target, secret: env, event: 'article.ready' as const, jobId: 'j', clientRequestId: 'r', body: await article() }
  const first = await sendWebhook({ ...message, eventId: 'l1' }, { policy: { allowPrivate: true } })
  expect(first.acknowledgement).toEqual({ success: true, id_post: 'bai-7' })
  expect(readdirSync(join(laravel, 'storage/crm')).sort()).toEqual(['chon-dan-4cbd02c7eac1.webp', 'thu-dan-4cbd02c7eac1.webp'])
  const stored = JSON.parse(readFileSync(join(laravel, 'laravel-saved.json'), 'utf8'))
  expect(stored.Image.Url).toBe('/storage/crm/chon-dan-4cbd02c7eac1.webp')
  expect(stored.Content).toContain('<img src="/storage/crm/thu-dan-4cbd02c7eac1.webp" alt="Thử">')
  rmSync(join(laravel, 'laravel-saved.json'))
  expect((await sendWebhook({ ...message, eventId: 'l1' }, { policy: { allowPrivate: true } })).acknowledgement).toEqual({ success: true, id_post: 'bai-7' })
  expect(existsSync(join(laravel, 'laravel-saved.json'))).toBe(false)
  expect((await sendWebhook({ ...message, eventId: 'l2', secret: 'sai' }, { policy: { allowPrivate: true } })).status).toBe(401)
  expect(webhookReceiverLaravel({ secret: null, crmUrl: crm })[0]!.code).toBe(`CRM_WEBHOOK_SECRET=${webhookSecretPlaceholder}`)

  // Bản cập nhật: mặc định từ chối, viết hàm updateArticle thì ghi đè đúng bài.
  const [item] = JSON.parse(message.body) as [Record<string, unknown>]
  const update = { ...message, event: 'article.updated' as const, body: JSON.stringify([{ ...item, IdPost: 'bai-7' }]) }
  expect((await sendWebhook({ ...update, eventId: 'l3' }, { policy: { allowPrivate: true } })).status).toBe(400)
  const updating = controller.replace(/private function updateArticle\(int\|string \$idPost, array \$article\): int\|string\|null\n    \{[\s\S]*?\n    \}/,
    `private function updateArticle(int|string $idPost, array $article): int|string|null\n    {\n        file_put_contents(__DIR__ . '/laravel-updated.json', json_encode(['id' => $idPost, 'title' => $article['Title']]));\n        return $idPost;\n    }`)
  expect(updating).not.toBe(controller)
  writeFileSync(join(laravel, 'CrmWebhookController.php'), updating)
  expect(spawnSync('php', ['-l', join(laravel, 'CrmWebhookController.php')]).status).toBe(0)
  expect((await sendWebhook({ ...update, eventId: 'l4' }, { policy: { allowPrivate: true } })).acknowledgement).toEqual({ success: true, id_post: 'bai-7' })
  expect(JSON.parse(readFileSync(join(laravel, 'laravel-updated.json'), 'utf8'))).toEqual({ id: 'bai-7', title: 'Chọn đàn' })
  expect(existsSync(join(laravel, 'laravel-saved.json'))).toBe(false)
})
