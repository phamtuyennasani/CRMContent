/** Giá trị giữ chỗ khi hiện code mẫu chưa có khóa. */
export const webhookSecretPlaceholder = 'DAN_KHOA_WEBHOOK_VAO_DAY'

/**
 * Code PHP nhận bài dựng sẵn: tự kiểm chữ ký, chống gửi trùng, lưu ảnh và trả lời CRM.
 * Website chỉ sửa cấu hình thư mục ảnh và viết hàm crm_save_article để lưu bài vào cơ sở dữ liệu của mình.
 * secret null: code mẫu trong hướng dẫn, website tự dán khóa. Khớp với deliveries/webhook.ts và deliveries/deliveries.ts.
 */
export function webhookReceiverPhp(input: { secret: string | null, siteName?: string, crmUrl: string }): string {
  const quote = (value: string) => `'${value.replace(/[\\']/g, match => '\\' + match)}'`
  const comment = (value: string) => value.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ')
  const site = input.siteName ? ` cho website "${comment(input.siteName)}"` : ''
  const key = input.secret === null
    ? ' * 3. Dán khóa webhook (cấp ở bước 3 của tab Kết nối trong CRM) vào CRM_WEBHOOK_SECRET.\n'
    : ' * Code đã gắn khóa webhook của website. Cấp lại khóa trong CRM thì phải lấy lại code này.\n'
  return `<?php
declare(strict_types=1);

/**
 * Nhận bài từ CRM (${comment(input.crmUrl)})${site}. Cần PHP 8.1 trở lên.
 *
 * Cách dùng:
 * 1. Lưu code thành file, ví dụ crm-webhook.php, đặt lên máy chủ website.
 * 2. Sửa phần "Cấu hình của website" và viết hàm crm_save_article bên dưới.
${key} * ${input.secret === null ? 4 : 3}. Khai báo URL của file ở bước 3 (Nhận bài qua webhook) của tab Kết nối trong CRM.
 *
 * Code tự kiểm chữ ký, từ chối yêu cầu cũ, bỏ qua lần gửi trùng, lưu ảnh và trả lời CRM.
 * Không đưa file có khóa lên kho mã công khai.
 */

// ===== Cấu hình của website =====

/** Thư mục lưu ảnh trên máy chủ (cần quyền ghi). */
const CRM_IMAGE_DIR = __DIR__ . '/uploads/crm';
/** Đường dẫn công khai của thư mục ảnh, dùng trong nội dung bài. */
const CRM_IMAGE_URL = '/uploads/crm';
/** Nơi ghi các bài đã nhận để bỏ qua lần gửi trùng. Nên đặt ngoài thư mục web. */
const CRM_DATA_DIR = __DIR__ . '/crm-data';

/**
 * Lưu bài vào website, trả về mã bài (id_post). Ném lỗi khi chưa lưu được: CRM sẽ gửi lại sau.
 *
 * $article gồm: Title, SeoTitle, Content (HTML, ảnh đã trỏ về website), Slug, Desc, Description,
 * Keywords (mảng), FocusKeyword, Image ['Url', 'Alt'] (ảnh đại diện, có thể không có),
 * PublishAt (giờ hẹn đăng dạng ISO 8601, có thể không có).
 */
function crm_save_article(array $article): int|string
{
    // Ví dụ với PDO:
    // $pdo = new PDO('mysql:host=localhost;dbname=ten_db;charset=utf8mb4', 'user', 'mat_khau');
    // $stmt = $pdo->prepare('INSERT INTO posts (title, slug, summary, content, image) VALUES (?, ?, ?, ?, ?)');
    // $stmt->execute([$article['Title'], $article['Slug'], $article['Desc'], $article['Content'], $article['Image']['Url'] ?? null]);
    // return (int) $pdo->lastInsertId();
    throw new RuntimeException('Chưa viết hàm crm_save_article trong file nhận bài.');
}

/**
 * Ghi đè bài đã có trên website bằng bản vừa sửa hoặc làm mới trong CRM, trả về mã bài đó.
 * $idPost là mã bài crm_save_article đã trả về trước đây. $article có cùng các trường như trên.
 * Trả về null khi website chưa cập nhật được bài: CRM dừng gửi và báo lại ở trang bài viết.
 */
function crm_update_article(int|string $idPost, array $article): int|string|null
{
    // Ví dụ với PDO:
    // $stmt = $pdo->prepare('UPDATE posts SET title = ?, summary = ?, content = ?, image = COALESCE(?, image) WHERE id = ?');
    // $stmt->execute([$article['Title'], $article['Desc'], $article['Content'], $article['Image']['Url'] ?? null, $idPost]);
    // return $idPost;
    return null;
}

/** Khóa webhook của website. */
const CRM_WEBHOOK_SECRET = ${quote(input.secret ?? webhookSecretPlaceholder)};

// ===== Không cần sửa phần dưới =====
/** Chênh lệch tối đa giữa X-Timestamp và giờ máy chủ, tính bằng giây. */
const CRM_MAX_SKEW = 300;

function crm_respond(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function crm_header(string $name): string
{
    $value = $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', $name))] ?? '';
    return is_string($value) ? $value : '';
}

/** Lưu ảnh WebP từ Base64 theo FileName, thay địa chỉ ảnh trong Content và Image.Url bằng địa chỉ trên website. */
function crm_store_images(array $article): array
{
    if (!isset($article['Images'])) {
        return $article;
    }
    if (!is_array($article['Images']) || count($article['Images']) > 10 || !is_string($article['Content'] ?? null)) {
        throw new InvalidArgumentException('Dữ liệu ảnh của bài viết không hợp lệ.');
    }
    if (!is_dir(CRM_IMAGE_DIR) && !mkdir(CRM_IMAGE_DIR, 0755, true) && !is_dir(CRM_IMAGE_DIR)) {
        throw new RuntimeException('Không tạo được thư mục ảnh ' . CRM_IMAGE_DIR . '.');
    }
    $sources = [];
    foreach ($article['Images'] as $index => $image) {
        $url = $image['Url'] ?? null;
        $base64 = $image['Base64'] ?? null;
        if (!is_string($url) || $url === '' || !is_string($base64) || ($image['MimeType'] ?? '') !== 'image/webp') {
            throw new InvalidArgumentException('Thiếu dữ liệu ảnh WebP.');
        }
        $bytes = base64_decode($base64, true);
        if ($bytes === false || substr($bytes, 0, 4) !== 'RIFF' || substr($bytes, 8, 4) !== 'WEBP') {
            throw new InvalidArgumentException('Dữ liệu ảnh không phải WebP.');
        }
        // Chỉ nhận tên tệp do CRM đặt. Tên lạ thì dùng mã băm của ảnh.
        $digest = hash('sha256', $bytes);
        $name = $image['FileName'] ?? null;
        if (!is_string($name) || strlen($name) > 120 || !preg_match('/\\A[a-z0-9]+(?:-[a-z0-9]+)*\\.webp\\z/', $name)) {
            $name = $digest . '.webp';
        }
        $path = CRM_IMAGE_DIR . DIRECTORY_SEPARATOR . $name;
        // Lần gửi lại dùng cùng tệp. Nếu website đã có ảnh khác trùng tên thì giữ cả hai.
        if (is_file($path) && hash_file('sha256', $path) !== $digest) {
            $name = substr($name, 0, -5) . '-' . substr($digest, 0, 12) . '.webp';
            $path = CRM_IMAGE_DIR . DIRECTORY_SEPARATOR . $name;
        }
        if (!is_file($path)) {
            $tmp = $path . '.' . bin2hex(random_bytes(8)) . '.tmp';
            try {
                if (file_put_contents($tmp, $bytes) !== strlen($bytes) || (!rename($tmp, $path) && !is_file($path))) {
                    throw new RuntimeException('Không lưu được ảnh vào ' . CRM_IMAGE_DIR . '.');
                }
            } finally {
                if (is_file($tmp)) {
                    unlink($tmp);
                }
            }
        }
        $local = rtrim(CRM_IMAGE_URL, '/') . '/' . $name;
        $article['Images'][$index]['FileName'] = $name;
        $article['Images'][$index]['Url'] = $local;
        unset($article['Images'][$index]['Base64']);
        if (($image['Role'] ?? '') === 'cover') {
            $article['Image']['Url'] = $local;
        } else {
            // Chỉ thay đúng thuộc tính src của ảnh, giữ alt, chú thích và vị trí trong bài.
            $sources['src="' . htmlspecialchars($url, ENT_COMPAT, 'UTF-8') . '"'] = 'src="' . htmlspecialchars($local, ENT_COMPAT, 'UTF-8') . '"';
            $sources['src="' . $url . '"'] = 'src="' . htmlspecialchars($local, ENT_COMPAT, 'UTF-8') . '"';
        }
    }
    if ($sources) {
        $article['Content'] = strtr($article['Content'], $sources);
    }
    return $article;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    crm_respond(405, ['success' => false, 'error' => 'File này chỉ nhận yêu cầu POST từ CRM.']);
}
if (CRM_WEBHOOK_SECRET === '${webhookSecretPlaceholder}') {
    crm_respond(500, ['success' => false, 'error' => 'Chưa dán khóa webhook vào CRM_WEBHOOK_SECRET.']);
}
$raw = (string) file_get_contents('php://input');
$event = crm_header('X-Article-Event');
$eventId = crm_header('X-Event-Id');
$timestamp = crm_header('X-Timestamp');
$signed = implode("\\n", [$timestamp, $event, $eventId, crm_header('X-Job-Id'), crm_header('X-Client-Request-Id'), $raw]);
if (!hash_equals('sha256=' . hash_hmac('sha256', $signed, CRM_WEBHOOK_SECRET), crm_header('X-Signature'))) {
    crm_respond(401, ['success' => false, 'error' => 'Sai chữ ký. Tải lại file nhận bài nếu vừa cấp lại khóa webhook.']);
}
if (!ctype_digit($timestamp) || abs(time() - (int) $timestamp) > CRM_MAX_SKEW) {
    crm_respond(401, ['success' => false, 'error' => 'Yêu cầu quá cũ hoặc giờ máy chủ website bị lệch.']);
}
if (($event !== 'article.ready' && $event !== 'article.updated') || $eventId === '') {
    crm_respond(400, ['success' => false, 'error' => 'Sự kiện không hỗ trợ.']);
}

if (!is_dir(CRM_DATA_DIR) && !mkdir(CRM_DATA_DIR, 0750, true) && !is_dir(CRM_DATA_DIR)) {
    crm_respond(500, ['success' => false, 'error' => 'Không tạo được thư mục ' . CRM_DATA_DIR . '.']);
}
$record = CRM_DATA_DIR . DIRECTORY_SEPARATOR . 'event-' . hash('sha256', $eventId) . '.json';
$lock = fopen($record . '.lock', 'c');
if ($lock === false || !flock($lock, LOCK_EX)) {
    crm_respond(503, ['success' => false, 'error' => 'Đang xử lý lần gửi khác của bài này.']);
}
// Lần gửi lại của bài đã lưu: trả đúng mã bài cũ, không tạo bài mới.
if (is_file($record)) {
    $saved = json_decode((string) file_get_contents($record), true);
    if (is_array($saved) && isset($saved['id_post'])) {
        crm_respond(200, ['success' => true, 'id_post' => $saved['id_post']]);
    }
}
try {
    $payload = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    $article = is_array($payload) && array_is_list($payload) ? ($payload[0] ?? null) : null;
    if (!is_array($article)) {
        throw new InvalidArgumentException('Nội dung không có bài viết.');
    }
    if ($event === 'article.updated') {
        // CRM gửi lại bài đã có trên website: ghi đè bài có mã IdPost, không tạo bài mới.
        $idPost = $article['IdPost'] ?? null;
        if (!(is_int($idPost) && $idPost > 0) && !(is_string($idPost) && $idPost !== '' && strlen($idPost) <= 160)) {
            crm_respond(400, ['success' => false, 'error' => 'Thiếu mã bài cần cập nhật.']);
        }
        $id = crm_update_article($idPost, crm_store_images($article));
        if ($id === null) {
            crm_respond(400, ['success' => false, 'error' => 'Website chưa cập nhật được bài: chưa viết hàm crm_update_article.']);
        }
    } else {
        $id = crm_save_article(crm_store_images($article));
    }
    if (is_string($id)) {
        $id = trim($id);
    }
    if (!(is_int($id) && $id > 0) && !(is_string($id) && $id !== '' && strlen($id) <= 160)) {
        throw new UnexpectedValueException('Hàm lưu bài phải trả về mã bài.');
    }
    file_put_contents($record, json_encode(['id_post' => $id, 'job_id' => crm_header('X-Job-Id'), 'saved_at' => date(DATE_ATOM)]));
    crm_respond(200, ['success' => true, 'id_post' => $id]);
} catch (Throwable $error) {
    error_log('[CRM webhook] ' . $error->getMessage());
    crm_respond(500, ['success' => false, 'error' => $error->getMessage()]);
}
`
}

export interface ReceiverFile {
  /** Tệp trong dự án Laravel, ví dụ routes/web.php. */
  name: string
  /** Thêm vào tệp có sẵn hay tạo tệp mới. */
  action: 'add' | 'create'
  code: string
}

/** Bản Laravel của code nhận bài: khóa trong .env, route bỏ CSRF và controller làm cùng việc như bản PHP thuần. */
export function webhookReceiverLaravel(input: { secret: string | null, crmUrl: string }): ReceiverFile[] {
  const comment = (value: string) => value.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ')
  const secret = (input.secret ?? webhookSecretPlaceholder).replace(/[^\w.-]/g, '')
  return [
    { name: '.env', action: 'add', code: `CRM_WEBHOOK_SECRET=${secret}` },
    { name: 'config/services.php', action: 'add', code: `'crm' => [
    'webhook_secret' => env('CRM_WEBHOOK_SECRET'),
],` },
    { name: 'routes/web.php', action: 'add', code: `use App\\Http\\Controllers\\CrmWebhookController;

// URL khai báo trong CRM: https://ten-mien/crm/webhook
Route::post('/crm/webhook', CrmWebhookController::class)->withoutMiddleware([
    \\Illuminate\\Foundation\\Http\\Middleware\\VerifyCsrfToken::class,
    \\Illuminate\\Foundation\\Http\\Middleware\\ValidateCsrfToken::class,
]);` },
    { name: 'app/Http/Controllers/CrmWebhookController.php', action: 'create', code: `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Contracts\\Cache\\LockTimeoutException;
use Illuminate\\Http\\JsonResponse;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Cache;
use Illuminate\\Support\\Facades\\Log;
use Illuminate\\Support\\Facades\\Storage;
use Throwable;

/**
 * Nhận bài từ CRM (${comment(input.crmUrl)}). Cần Laravel 9 trở lên.
 * Tự kiểm chữ ký, từ chối yêu cầu cũ, bỏ qua lần gửi trùng, lưu ảnh và trả lời CRM.
 * Chỉ cần viết hàm saveArticle bên dưới.
 */
class CrmWebhookController extends Controller
{
    /** Ổ đĩa lưu ảnh. Ổ public cần chạy php artisan storage:link một lần. */
    private const IMAGE_DISK = 'public';
    /** Thư mục ảnh trong ổ đĩa. */
    private const IMAGE_DIR = 'crm';

    /**
     * Lưu bài vào website, trả về mã bài (id_post). Ném lỗi khi chưa lưu được: CRM sẽ gửi lại sau.
     *
     * $article gồm: Title, SeoTitle, Content (HTML, ảnh đã trỏ về website), Slug, Desc, Description,
     * Keywords (mảng), FocusKeyword, Image ['Url', 'Alt'] (ảnh đại diện, có thể không có),
     * PublishAt (giờ hẹn đăng dạng ISO 8601, có thể không có).
     */
    private function saveArticle(array $article): int|string
    {
        // Ví dụ với model Post:
        // $post = \\App\\Models\\Post::create([
        //     'title' => $article['Title'],
        //     'slug' => $article['Slug'],
        //     'summary' => $article['Desc'],
        //     'content' => $article['Content'],
        //     'image' => $article['Image']['Url'] ?? null,
        //     'published_at' => isset($article['PublishAt']) ? \\Illuminate\\Support\\Carbon::parse($article['PublishAt']) : now(),
        // ]);
        // return $post->id;
        throw new \\RuntimeException('Chưa viết hàm saveArticle trong CrmWebhookController.');
    }

    /**
     * Ghi đè bài đã có trên website bằng bản vừa sửa hoặc làm mới trong CRM, trả về mã bài đó.
     * $idPost là mã bài saveArticle đã trả về trước đây. $article có cùng các trường như trên.
     * Trả về null khi website chưa cập nhật được bài: CRM dừng gửi và báo lại ở trang bài viết.
     */
    private function updateArticle(int|string $idPost, array $article): int|string|null
    {
        // Ví dụ với model Post:
        // $post = \\App\\Models\\Post::findOrFail($idPost);
        // $post->update([
        //     'title' => $article['Title'],
        //     'summary' => $article['Desc'],
        //     'content' => $article['Content'],
        //     'image' => $article['Image']['Url'] ?? $post->image,
        // ]);
        // return $post->id;
        return null;
    }

    // ===== Không cần sửa phần dưới =====

    public function __invoke(Request $request): JsonResponse
    {
        $secret = (string) config('services.crm.webhook_secret');
        if ($secret === '' || $secret === '${webhookSecretPlaceholder}') {
            return $this->fail(500, 'Chưa khai báo CRM_WEBHOOK_SECRET trong .env.');
        }
        $raw = $request->getContent();
        $event = (string) $request->header('X-Article-Event');
        $eventId = (string) $request->header('X-Event-Id');
        $timestamp = (string) $request->header('X-Timestamp');
        $signed = implode("\\n", [
            $timestamp, $event, $eventId,
            (string) $request->header('X-Job-Id'), (string) $request->header('X-Client-Request-Id'), $raw,
        ]);
        if (!hash_equals('sha256=' . hash_hmac('sha256', $signed, $secret), (string) $request->header('X-Signature'))) {
            return $this->fail(401, 'Sai chữ ký. Kiểm tra CRM_WEBHOOK_SECRET sau khi cấp lại khóa webhook.');
        }
        if (!ctype_digit($timestamp) || abs(time() - (int) $timestamp) > 300) {
            return $this->fail(401, 'Yêu cầu quá cũ hoặc giờ máy chủ website bị lệch.');
        }
        if (($event !== 'article.ready' && $event !== 'article.updated') || $eventId === '') {
            return $this->fail(400, 'Sự kiện không hỗ trợ.');
        }

        $key = 'crm-webhook:' . hash('sha256', $eventId);
        try {
            return Cache::lock($key . ':lock', 120)->block(10, function () use ($key, $raw, $request, $event) {
                // Lần gửi lại của bài đã lưu: trả đúng mã bài cũ, không tạo bài mới.
                if (Cache::has($key)) {
                    return response()->json(['success' => true, 'id_post' => Cache::get($key)]);
                }
                $payload = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
                $article = is_array($payload) && array_is_list($payload) ? ($payload[0] ?? null) : null;
                if (!is_array($article)) {
                    throw new \\InvalidArgumentException('Nội dung không có bài viết.');
                }
                if ($event === 'article.updated') {
                    // CRM gửi lại bài đã có trên website: ghi đè bài có mã IdPost, không tạo bài mới.
                    $idPost = $article['IdPost'] ?? null;
                    if (!(is_int($idPost) && $idPost > 0) && !(is_string($idPost) && $idPost !== '' && strlen($idPost) <= 160)) {
                        return $this->fail(400, 'Thiếu mã bài cần cập nhật.');
                    }
                    $id = $this->updateArticle($idPost, $this->storeImages($article));
                    if ($id === null) {
                        return $this->fail(400, 'Website chưa cập nhật được bài: chưa viết hàm updateArticle.');
                    }
                } else {
                    $id = $this->saveArticle($this->storeImages($article));
                }
                if (is_string($id)) {
                    $id = trim($id);
                }
                if (!(is_int($id) && $id > 0) && !(is_string($id) && $id !== '' && strlen($id) <= 160)) {
                    throw new \\UnexpectedValueException('Hàm lưu bài phải trả về mã bài.');
                }
                Cache::forever($key, $id);
                Log::info('[CRM webhook] Đã lưu bài', ['id_post' => $id, 'job_id' => $request->header('X-Job-Id')]);
                return response()->json(['success' => true, 'id_post' => $id]);
            });
        } catch (LockTimeoutException) {
            return $this->fail(503, 'Đang xử lý lần gửi khác của bài này.');
        } catch (Throwable $error) {
            Log::error('[CRM webhook] ' . $error->getMessage());
            return $this->fail(500, $error->getMessage());
        }
    }

    /** Lưu ảnh WebP từ Base64 theo FileName, thay địa chỉ ảnh trong Content và Image.Url bằng địa chỉ trên website. */
    private function storeImages(array $article): array
    {
        if (!isset($article['Images'])) {
            return $article;
        }
        if (!is_array($article['Images']) || count($article['Images']) > 10 || !is_string($article['Content'] ?? null)) {
            throw new \\InvalidArgumentException('Dữ liệu ảnh của bài viết không hợp lệ.');
        }
        $disk = Storage::disk(self::IMAGE_DISK);
        $sources = [];
        foreach ($article['Images'] as $index => $image) {
            $url = $image['Url'] ?? null;
            $bytes = is_string($image['Base64'] ?? null) ? base64_decode($image['Base64'], true) : false;
            if (!is_string($url) || $url === '' || $bytes === false || substr($bytes, 0, 4) !== 'RIFF' || substr($bytes, 8, 4) !== 'WEBP') {
                throw new \\InvalidArgumentException('Thiếu dữ liệu ảnh WebP.');
            }
            // Chỉ nhận tên tệp do CRM đặt. Tên lạ thì dùng mã băm của ảnh.
            $digest = hash('sha256', $bytes);
            $name = $image['FileName'] ?? null;
            if (!is_string($name) || strlen($name) > 120 || !preg_match('/\\A[a-z0-9]+(?:-[a-z0-9]+)*\\.webp\\z/', $name)) {
                $name = $digest . '.webp';
            }
            $path = self::IMAGE_DIR . '/' . $name;
            // Lần gửi lại dùng cùng tệp. Nếu đã có ảnh khác trùng tên thì giữ cả hai.
            if ($disk->exists($path) && hash('sha256', $disk->get($path)) !== $digest) {
                $name = substr($name, 0, -5) . '-' . substr($digest, 0, 12) . '.webp';
                $path = self::IMAGE_DIR . '/' . $name;
            }
            if (!$disk->exists($path) && !$disk->put($path, $bytes)) {
                throw new \\RuntimeException('Không lưu được ảnh ' . $path . '.');
            }
            $local = $disk->url($path);
            $article['Images'][$index]['FileName'] = $name;
            $article['Images'][$index]['Url'] = $local;
            unset($article['Images'][$index]['Base64']);
            if (($image['Role'] ?? '') === 'cover') {
                $article['Image']['Url'] = $local;
            } else {
                // Chỉ thay đúng thuộc tính src của ảnh, giữ alt, chú thích và vị trí trong bài.
                $sources['src="' . htmlspecialchars($url, ENT_COMPAT, 'UTF-8') . '"'] = 'src="' . e($local) . '"';
                $sources['src="' . $url . '"'] = 'src="' . e($local) . '"';
            }
        }
        if ($sources) {
            $article['Content'] = strtr($article['Content'], $sources);
        }
        return $article;
    }

    private function fail(int $status, string $message): JsonResponse
    {
        return response()->json(['success' => false, 'error' => $message], $status);
    }
}
` },
  ]
}
