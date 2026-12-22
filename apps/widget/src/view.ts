import { icons } from './icons.ts'
import { writingVisual } from './writing-visual.ts'

// Chỉ chứa nội dung cố định của widget. Dữ liệu của website và CRM được điền qua DOM.
export const view = `
<div class="ai-writer-root" lang="vi" dir="ltr">
  <button type="button" class="primary launch">${icons.launch}Viết bài AI</button>
  <dialog aria-labelledby="ai-title" aria-describedby="ai-subtitle">
    <header class="modal-header">
      <div class="heading-group">
        <div class="byline">
          <span class="tile">${icons.page}</span>
          <span>Bàn biên tập</span>
          <span class="eyebrow"></span>
        </div>
        <h2 id="ai-title"></h2>
        <p id="ai-subtitle"></p>
      </div>
      <button type="button" class="icon-button minimize" aria-label="Thu nhỏ" hidden>${icons.minimize}</button>
      <button type="button" class="icon-button close" aria-label="Đóng">${icons.close}</button>
    </header>
    <p class="status alert" role="alert" hidden></p>
    <form class="requirements">
      <div class="scroll">
        <div class="skeleton" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span><span></span><span></span>
        </div>
        <div class="request-fields">
          <div class="quota">
            <div class="balance">
              <div><small class="plan-name" hidden></small><strong></strong><span></span></div>
              <div class="meter" hidden>
                <small>Tỷ lệ giữ dự kiến <b></b></small>
                <div><i></i></div>
              </div>
            </div>
            <div class="key-panel" hidden>
              <strong>Nguồn viết</strong>
              <div class="private-source" role="group" aria-label="Nguồn viết">
                <button type="button" value="service">Key trong CRM</button>
                <button type="button" value="web">Key trên website</button>
                <button type="button" value="connection">Key đã lưu trong CRM</button>
              </div>
              <small></small>
            </div>
            <label class="own-key-option" hidden>Dùng key riêng<input class="own-key-toggle switch" role="switch" type="checkbox"></label>
          </div>
          <div class="quota-alert alert" role="alert" hidden>${icons.alert}<div><strong></strong> <span></span></div></div>
          <label class="source-confirm" hidden><input type="checkbox"><span></span></label>
          <div class="language-field" role="group" aria-label="Ngôn ngữ bài viết" hidden>
            Bản gốc <span class="source-language"></span>
            <span class="language-targets" hidden>${icons.arrow} Tự dịch sang</span>
          </div>
          <div class="model-label field">Model AI<input name="model" aria-label="Model AI" placeholder="gpt-4.1" maxlength="160" required></div>
          <div class="fixed-model field" hidden>Model AI<div><span></span><small class="hold">Key riêng</small></div></div>
          <label class="field keyword-field">
            <span class="field-label">Từ khóa chính <span class="counter"></span></span>
            <input name="keyword" maxlength="500" placeholder="Cách chọn bàn ăn cho căn hộ nhỏ" required aria-describedby="keyword-hint">
            <span class="hint" id="keyword-hint">Dùng cụm từ người đọc sẽ tìm kiếm</span>
          </label>
          <div class="grid">
            <div class="field">Giọng văn<select name="tone" required></select></div>
            <div class="field">Phong cách<select name="style" required></select></div>
            <div class="field length-field">
              <label for="ai-length">Độ dài <span class="optional">(từ)</span></label>
              <div class="stepper">
                <button type="button" aria-label="Giảm độ dài">−</button>
                <div><input name="length" id="ai-length" type="number" min="600" max="2500" step="1" required><span aria-hidden="true"></span></div>
                <button type="button" aria-label="Tăng độ dài">+</button>
              </div>
            </div>
          </div>
          <label class="field"><span class="field-label">Hướng dẫn thêm <span class="optional">Tùy chọn</span></span>
            <textarea name="instructions" maxlength="4000" rows="2" placeholder="Nêu đối tượng đọc, nội dung cần nhấn mạnh hoặc ví dụ muốn đưa vào bài"></textarea>
          </label>
          <div class="options">
            <label class="research-option">
              ${icons.globe}
              <span>Tra cứu trên web<small>Tham khảo kết quả tìm kiếm</small></span>
              <input name="use_research" type="checkbox" class="switch" role="switch" checked>
            </label>
            <label class="image-option" hidden>
              ${icons.image}
              <span>Tạo ảnh cho bài viết<small class="image-note">1 ảnh đại diện và 2 ảnh trong bài</small></span>
              <input class="image-toggle switch" type="checkbox" role="switch" checked>
            </label>
            <label class="extra-option" hidden>
              ${icons.coin}
              <span>Dùng Credit mua thêm<small></small></span>
              <input class="extra-toggle switch" type="checkbox" role="switch" checked>
            </label>
          </div>
          <div class="image-source" hidden>
            <strong>Nguồn ảnh</strong>
            <div class="image-sources" role="group" aria-label="Nguồn ảnh">
              <button type="button" value="service">Ảnh của CRM</button>
              <button type="button" value="connection">Key đã lưu trong CRM</button>
              <button type="button" value="web">Key trên website</button>
            </div>
          </div>
        </div>
      </div>
      <footer><small class="quote" role="status" aria-atomic="true"></small><button type="submit" class="primary submit">Viết ngay${icons.next}</button></footer>
    </form>
    <section class="activity" aria-label="Tiến trình viết bài" tabindex="-1" hidden>
      <div class="scroll">
        <div class="offline alert" role="status" hidden>${icons.spinner}<div><strong>Mất kết nối với CRM, đang thử kết nối lại.</strong> Bài vẫn được viết và lưu trong CRM, không cần gửi lại.</div></div>
        <div class="progress">
          <div class="writing-visual">${writingVisual}</div>
          <div>
            <span class="writing-keyword"></span>
            <h3 class="writing-title" role="status"></h3>
            <p class="writing-elapsed"></p>
          </div>
        </div>
        <ol class="steps"></ol>
        <p class="writing-hint">Bạn có thể thu nhỏ cửa sổ và mở lại để xem tiến độ</p>
      </div>
      <footer>
        <small>Dừng chờ thì bài vẫn được viết và lưu trong CRM.</small>
        <button type="button" class="secondary stop">Dừng chờ</button>
        <button type="button" class="secondary minimize">${icons.shrink}Thu nhỏ</button>
      </footer>
    </section>
    <section class="access" hidden>
      <div class="scroll">
        <div class="alert" role="alert">${icons.error}<div><strong></strong><p></p></div></div>
      </div>
      <footer><button type="button" class="primary access-action">${icons.refresh}<span></span></button></footer>
    </section>
    <section class="failure" hidden>
      <div class="scroll">
        <div class="alert" role="alert"><strong></strong><p></p></div>
        <div class="request-summary"><strong></strong> <span></span></div>
      </div>
      <footer>
        <small></small>
        <button type="button" class="secondary edit"></button>
        <button type="button" class="primary retry">${icons.refresh}<span></span></button>
      </footer>
    </section>
    <section class="preview" aria-label="Xem trước bài viết" hidden>
      <div class="scroll">
        <div class="preview-versions">
          <div class="versions-header">Ngôn ngữ<span class="translation-summary" role="status"></span></div>
          <div class="preview-language" role="tablist" aria-label="Ngôn ngữ xem trước"></div>
        </div>
        <div class="preview-content" id="ai-preview-content" role="tabpanel" tabindex="0">
          <h3 class="title"></h3>
          <div class="stats">
            <strong class="seo-score">
              <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke-width="3.33" aria-hidden="true">
                <circle cx="15" cy="15" r="11.667" stroke="var(--soft)"/>
                <circle cx="15" cy="15" r="11.667" pathLength="100" stroke="var(--accent)" stroke-linecap="round" transform="rotate(-90 15 15)"/>
              </svg><span></span>
            </strong>
            <span class="words"></span><span class="image-count"></span><span class="criteria"></span>
          </div>
          <details class="metadata-details">
            <summary>Thông tin SEO <span>Tiêu đề, mô tả, slug</span>${icons.chevron}</summary>
            <dl class="metadata"></dl>
            <section class="seo-review" aria-label="Kết quả kiểm tra SEO từ CRM" hidden>
              <p class="seo-summary"></p>
              <p class="seo-repair"></p>
              <p>Điểm chỉ tính các tiêu chí áp dụng cho bài này và không bảo đảm thứ hạng tìm kiếm.</p>
              <p class="seo-details-label"></p><ul class="seo-findings"></ul>
            </section>
          </details>
          <section class="image-files" aria-label="Ảnh của bài" hidden>
            <header>
              <div><strong>Ảnh của bài</strong><small>Tải ảnh lên website rồi thay các ghi chú [Chèn ảnh …] trong bài.</small></div>
              <button type="button" class="secondary download-all">${icons.download}Tải tất cả</button>
            </header>
            <ul class="image-list"></ul>
          </section>
          <article class="body" aria-label="Nội dung bài viết"></article>
        </div>
      </div>
      <div class="translation-actions">
        <p id="translation-hint" class="translation-error" role="alert" hidden></p>
        <button type="button" class="secondary translate" hidden>Dịch sang các ngôn ngữ khác</button>
      </div>
      <footer>
        <small>Kiểm tra dữ kiện trong bản nháp AI trước khi đăng</small>
        <button type="button" class="secondary rewrite">${icons.refresh}Viết lại</button>
        <button type="button" class="primary accept" aria-describedby="translation-hint">${icons.check}Điền bản nháp</button>
      </footer>
    </section>
    <dialog class="confirm" aria-labelledby="confirm-title" aria-describedby="confirm-hint">
      <span class="tile">${icons.warning}</span>
      <h3 id="confirm-title">Bài viết đã có nội dung</h3>
      <p id="confirm-hint"></p>
      <div>
        <button type="button" class="secondary keep" autofocus>Giữ nội dung cũ</button>
        <button type="button" class="primary overwrite">${icons.launch}Ghi đè</button>
      </div>
    </dialog>
  </dialog>
  <div class="pill" hidden><strong></strong><span></span><button type="button" class="primary reopen">Mở${icons.next}</button></div>
  <div class="toast" hidden>
    <span class="tile">${icons.success}</span>
    <div role="status"><strong>Đã điền bản nháp vào bài viết</strong><p></p>
      <button type="button" class="secondary download-images" hidden>${icons.download}Tải ảnh của bài</button></div>
    <button type="button" class="icon-button dismiss" aria-label="Đóng thông báo">${icons.close}</button>
  </div>
</div>`
