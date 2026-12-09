/*!
 * app.js - Giao diện "Công cụ tạo dữ liệu bản đồ"
 *   Tab 1: Bản đồ có sẵn (quét thư mục dự án qua /api/maps)
 *   Tab 2: Tạo bản đồ mới (chọn tỉnh -> xã/phường -> lấy ranh giới Vietbando -> sinh 3 file -> ghi vào dự án)
 */
// ======================================================================
// HƯỚNG DẪN ĐỌC FILE NÀY (dành cho người mới)
// ----------------------------------------------------------------------
// app.js chạy TRONG TRÌNH DUYỆT (không phải Node). Nó điều khiển trang index.html:
// bắt thao tác của người dùng (click, gõ chữ...), gọi server.js qua HTTP (fetch), rồi vẽ kết quả lên trang.
//
// SO SÁNH VỚI server.js:
//   server.js : Node, có fs/http, không có document. Ghi file, gọi Vietbando.
//   app.js    : trình duyệt, có document/window/DOM, KHÔNG ghi được file, KHÔNG gọi được Vietbando (CORS).
//               -> mọi việc cần ghi file / gọi Vietbando đều nhờ server.js qua các API /api/...
//
// CẤU TRÚC FILE (đọc từ trên xuống):
//   1. Tiện ích      : $, esc, fmt, toast, copyText, api (gọi server)
//   2. Trạng thái S  : MỘT object duy nhất giữ mọi dữ liệu đang dùng của trang
//   3. Tab           : chuyển giữa 'Bản đồ có sẵn' và 'Tạo bản đồ mới'
//   4. Combobox      : ô chọn có gõ để lọc (tỉnh, xã/phường)
//   5. Chọn đơn vị   : thêm/bỏ xã/phường, đặt tên, kiểm tra tên
//   6. Lấy ranh giới : gọi /api/boundary, dựng 3 file bằng map-builder.js, xem trước
//   7. Lưu           : gọi /api/save
//   8. Danh sách bản đồ + chi tiết (vẽ Leaflet / Mapael, sinh mã nhúng)
//   9. Khởi động     : gọi /api/health, tải danh sách bản đồ và danh sách tỉnh/xã
//
// THỨ TỰ CHẠY KHI TRANG MỞ:
//   a. Trình duyệt tải index.html, rồi nạp các <script> theo thứ tự (jQuery, Bootstrap, Leaflet, map-builder.js, app.js...)
//   b. app.js chạy từ trên xuống: tạo hàm, gắn bộ lắng nghe sự kiện (addEventListener), dựng 2 combobox
//   c. Ba dòng cuối file: showTab(...) -> renderFilePlan(...) -> init() (init gọi server, là bất đồng bộ)
//   d. Từ đó trang 'ngồi chờ' người dùng thao tác; mỗi thao tác kích hoạt đúng hàm đã đăng ký ở bước b
//   (Mô hình hướng sự kiện, giống Node nhưng sự kiện đến từ giao diện thay vì từ mạng.)
//
// PHONG CÁCH CODE: ES5 (var, function, .then) thay vì let/const/async-await/mũi tên,
// vì file này giữ đồng bộ với phong cách các file JS cũ trong dự án. Ý nghĩa tương đương:
//   p.then(a).catch(b).then(c)  ≈  try { await p; a() } catch { b() } finally { c() }
// ======================================================================
//
// IIFE: cả file bọc trong (function () { ... })(); để các biến var bên trong KHÔNG rò ra biến toàn cục window
// (tránh đụng tên với jQuery, Leaflet...).
(function () {
    // Chế độ nghiêm ngặt: bắt các lỗi âm thầm như dùng biến chưa khai báo.
    'use strict';

    // MapBuilder do map-builder.js tạo ra (file đó phải được nạp TRƯỚC app.js trong index.html).
    var MB = window.MapBuilder;
    // Bảng màu xoay vòng để tô các xã/phường: đơn vị thứ i dùng PALETTE[i % số_màu].
    var PALETTE = ['#14b8a6', '#6366f1', '#f59e0b', '#ec4899', '#22c55e', '#0ea5e9', '#f97316', '#a855f7', '#84cc16', '#ef4444'];

    // ================================================================= Tiện ích
    // $: viết tắt document.querySelector (tìm 1 phần tử theo CSS selector, vd $('#btnSave')). r = phần tử gốc để tìm trong đó. (Đây là hàm tự viết, KHÔNG phải jQuery.)
    function $(s, r) { return (r || document).querySelector(s); }
    // $$: tìm TẤT CẢ phần tử khớp, trả về mảng thật (querySelectorAll trả NodeList nên đổi sang mảng để dùng forEach/map).
    function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
    // esc: mã hoá ký tự HTML đặc biệt (& < > " ') thành &amp; &lt; ... BẮT BUỘC dùng khi chèn text vào chuỗi HTML
    // (innerHTML) để chống XSS - nếu không, tên đơn vị chứa <script> sẽ bị trình duyệt chạy như code.
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    // fmt: định dạng số theo kiểu Việt Nam, vd 3321 -> '3.321' (dấu chấm ngăn cách hàng nghìn).
    function fmt(n) { return Number(n || 0).toLocaleString('vi-VN'); }
    // fmtSize: số byte -> chuỗi dễ đọc (B / KB / MB). 1048576 = 1024*1024.
    function fmtSize(b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(2) + ' MB'; }
    // fmtDate: mili-giây -> 'dd/mm/yyyy hh:mm'. Nhớ getMonth() tính từ 0 nên +1; padStart đệm số 0.
    function fmtDate(ms) {
        if (!ms) return '-';
        var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); };
        return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    // norm: chuẩn hoá để tìm kiếm không phân biệt dấu/hoa thường (dùng lại MB.boDau): 'Nghệ An' -> 'nghe an'.
    function norm(s) { return MB.boDau(s); }
    // debounce: gom nhiều lần gọi liên tiếp thành 1 lần sau khi ngừng ms mili-giây.
    // Dùng cho ô tìm kiếm: gõ nhanh 5 chữ chỉ vẽ lại danh sách 1 lần thay vì 5 lần.
    // Cách hoạt động: mỗi lần gọi xoá bộ đếm cũ (clearTimeout) và đặt bộ đếm mới (setTimeout). t được giữ lại nhờ closure.
    function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }

    // toast: thông báo nhỏ nổi ở góc màn hình, tự biến mất (lỗi hiển thị lâu hơn: 6,5 giây so với 3,2 giây).
    function toast(msg, type) {
        // Tạo thẻ <div>, gán class, đổ HTML (icon + nội dung đã esc), gắn vào hộp #toasts.
        var box = $('#toasts'), n = document.createElement('div');
        n.className = 'toast-x ' + (type || 'ok');
        n.innerHTML = '<i class="fa-solid ' + (type === 'err' ? 'fa-circle-exclamation' : 'fa-circle-check') + '"></i><div>' + esc(msg) + '</div>';
        box.appendChild(n);
        // Sau một lúc: mờ dần (opacity 0 trong .25s) rồi xoá khỏi trang (n.remove()).
        setTimeout(function () { n.style.transition = 'opacity .25s'; n.style.opacity = '0'; setTimeout(function () { n.remove(); }, 260); }, type === 'err' ? 6500 : 3200);
    }
    // copyText: sao chép chữ vào clipboard. Có 2 cách: API hiện đại (cần HTTPS hoặc localhost) và cách dự phòng cũ.
    function copyText(text, okMsg) {
        // Hàm báo thành công, dùng chung cho cả hai cách.
        function done() { toast(okMsg || 'Đã sao chép.'); }
        // Cách hiện đại: promise .then(thành_công, thất_bại). Thất bại -> chạy fallback.
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(done, fallback);
        } else fallback();
        // Cách cũ: tạo ô textarea ẩn, chọn chữ trong đó rồi gọi lệnh copy, cuối cùng xoá ô đó.
        function fallback() {
            var ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); done(); } catch (e) { toast('Không sao chép được.', 'err'); }
            ta.remove();
        }
    }
    // download: tải một đoạn chữ về máy dưới dạng file. Cách làm: tạo Blob (khối dữ liệu trong bộ nhớ) -> URL tạm ->
    // thẻ <a download> ẩn -> giả lập click -> thu hồi URL (revokeObjectURL) để giải phóng bộ nhớ.
    function download(name, text) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/javascript;charset=utf-8' }));
        a.download = name; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    // api: lớp bọc nhỏ để gọi server.js. get() cho dữ liệu, post() cho thao tác thay đổi.
    // QUAN TRỌNG: post luôn gắn header 'X-Tool: 1' - server.js từ chối POST thiếu header này (chống trang web lạ gọi lén).
    var api = {
        get: function (url) { return request(url, { cache: 'no-store' }); },
        post: function (url, body) {
            return request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tool': '1' }, body: JSON.stringify(body || {}) });
        }
    };
    // request: gọi fetch rồi chuẩn hoá kết quả. fetch trả về Promise (lời hứa sẽ có kết quả); .then(...) chạy khi có kết quả.
    //   - r.text() cũng là Promise (đọc nội dung phản hồi) nên có .then lồng bên trong.
    //   - Cố gắng JSON.parse; không phải JSON thì data = null (nhánh catch rỗng chủ ý).
    //   - fetch KHÔNG tự báo lỗi khi server trả 400/404/500 -> phải tự kiểm tra r.ok và throw Error.
    //     Thông báo lấy từ trường 'error' mà server.js trả về (xem HttpError / sendJson bên server.js).
    //   - Kết quả là Promise: nơi gọi dùng .then(dữ_liệu) và .catch(lỗi).
    function request(url, opt) {
        return fetch(url, opt).then(function (r) {
            return r.text().then(function (t) {
                var data = null; try { data = t ? JSON.parse(t) : null; } catch (e) { /* không phải JSON */ }
                if (!r.ok) {
                    var err = new Error((data && data.error) || ('Lỗi HTTP ' + r.status));
                    err.status = r.status; err.data = data; throw err;
                }
                return data;
            });
        });
    }

    // ================================================================= Trạng thái
    // S = "state" (trạng thái) của cả trang, tập trung ở MỘT chỗ. Mọi hàm đọc/ghi S thay vì rải biến khắp nơi.
    // Khi muốn biết 'dữ liệu X đang nằm đâu?', hãy tìm trong S. Giá trị ban đầu là rỗng/null.
    var S = {
        layout: null,           // đường dẫn file theo máy chủ
        units: null,            // snapshot tỉnh/xã
        maps: [],               // danh sách bản đồ có sẵn
        selected: [],           // đơn vị đã chọn [{id, adminId, name, provinceId, provinceName}]
        province: null,
        nameTouched: false,
        fetched: null,          // { units:[{name, polygons}], result, texts, level, mapName }
        activeFile: 'geojson',
        templates: null
    };

    // ================================================================= Tab
    // Ánh xạ tên tab -> selector của vùng nội dung tương ứng trong index.html.
    var TABS = { list: '#tab-list', create: '#tab-create' };
    // showTab: hiện 1 tab, ẩn tab còn lại (thuộc tính hidden), đánh dấu nút tab đang chọn (class 'active', aria-selected cho trình đọc màn hình).
    // Ghi tên tab vào #hash của URL (history.replaceState) để tải lại trang vẫn ở đúng tab, không tạo thêm mục lịch sử.
    function showTab(name) {
        if (!TABS[name]) name = 'list';
        Object.keys(TABS).forEach(function (k) { $(TABS[k]).hidden = k !== name; });
        $$('.app-tab').forEach(function (b) {
            var on = b.dataset.tab === name; b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
        });
        if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
        // Sang tab tạo mới: chờ 30ms cho trang vẽ xong rồi đưa con trỏ vào ô chọn tỉnh.
        if (name === 'create') setTimeout(function () { if (!S.province) cbProvince.focus(); }, 30);
    }
    // Gắn sự kiện click cho từng nút tab.
    $$('.app-tab').forEach(function (b) { b.addEventListener('click', function () { showTab(b.dataset.tab); }); });
    // "Ủy quyền sự kiện" (event delegation): thay vì gắn click cho từng nút, gắn 1 bộ lắng nghe ở document rồi dùng
    // e.target.closest(selector) để tìm xem phần tử được bấm (hoặc cha của nó) có thuộc tính data-goto không.
    // Cách này hoạt động cả với nút được tạo động sau này (vd nút 'Tạo bản đồ mới' trong màn hình rỗng).
    document.addEventListener('click', function (e) {
        var g = e.target.closest('[data-goto]'); if (g) showTab(g.dataset.goto);
    });

    // ================================================================= Combobox
    // ---- Combobox: ô chọn có tìm kiếm tự viết (không dùng thư viện) ----
    // Hàm khởi tạo kiểu cũ (dùng với 'new Combobox(...)'): root = phần tử chứa, opt = tuỳ chọn:
    //   placeholder, onSelect(item), onClear(), clearOnSelect (chọn xong xoá ô để chọn tiếp - dùng cho ô xã/phường).
    // Mỗi item có dạng { label, sub, disabled, data }. Các hàm công khai: setItems, setValue, setDisabled, focus, refresh.
    // Biến nội bộ: items = toàn bộ lựa chọn; shown = lựa chọn đang hiển thị sau khi lọc; active = vị trí đang tô sáng.
    // Bàn phím: mũi tên lên/xuống để di chuyển, Enter để chọn, Esc để đóng.
    function Combobox(root, opt) {
        // self = this để các hàm lồng bên trong vẫn truy cập được đối tượng Combobox (this trong callback bị đổi nghĩa).
        var self = this, items = [], shown = [], active = -1, id = 'cb' + Math.random().toString(36).slice(2, 7);
        // Dựng HTML bên trong: ô nhập, mũi tên, danh sách ul. Các thuộc tính role/aria-* giúp trình đọc màn hình hiểu đây là combobox.
        root.innerHTML = '<input class="cb-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false">' +
            '<i class="fa-solid fa-chevron-down cb-caret"></i><ul class="cb-list" role="listbox" hidden></ul>';
        // Lấy phần tử vừa tạo; đặt id cho danh sách và liên kết với ô nhập (aria-controls).
        var input = $('input', root), list = $('ul', root);
        list.id = id; input.setAttribute('aria-controls', id);
        input.placeholder = opt.placeholder || '';

        // open/close: hiện/ẩn danh sách (thuộc tính hidden) và cập nhật aria-expanded.
        function open() { list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
        function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; }
        // highlight: bôi vàng đoạn khớp với từ khoá bằng thẻ <mark>. Tìm vị trí trên chuỗi đã bỏ dấu (norm), cắt trên chuỗi gốc theo cùng vị trí (hai chuỗi cùng độ dài).
        function highlight(label, q) {
            if (!q) return esc(label);
            var i = norm(label).indexOf(q); if (i < 0) return esc(label);
            return esc(label.slice(0, i)) + '<mark>' + esc(label.slice(i, i + q.length)) + '</mark>' + esc(label.slice(i + q.length));
        }
        // render: lọc items theo từ khoá (không dấu, không phân biệt hoa thường), lấy tối đa 300 mục rồi dựng <li> cho từng mục.
        function render() {
            var q = norm(input.value.trim());
            // Ô đang hiện đúng mục đã chọn thì không lọc (để mở ra thấy đủ danh sách).
            if (self.current && input.value === self.current.label) q = '';
            shown = items.filter(function (it) { return !q || norm(it.label).indexOf(q) >= 0; }).slice(0, 300);
            if (!shown.length) { list.innerHTML = '<li class="cb-empty">Không tìm thấy kết quả</li>'; return; }
            list.innerHTML = shown.map(function (it, i) {
                return '<li role="option" id="' + id + '_' + i + '" class="cb-item' + (it.disabled ? ' disabled' : '') + '" data-i="' + i + '"><span>' +
                    highlight(it.label, q) + '</span>' + (it.sub ? '<span class="sub">' + esc(it.sub) + '</span>' : '') + '</li>';
            }).join('');
            // Tô sáng mục đầu tiên chưa bị vô hiệu hoá (findIndex trả -1 nếu không có).
            setActive(shown.findIndex(function (it) { return !it.disabled; }));
        }
        // setActive: tô sáng mục thứ i, cuộn danh sách để mục đó hiện ra (scrollIntoView), báo cho trình đọc màn hình.
        function setActive(i) {
            active = i;
            $$('.cb-item', list).forEach(function (n, k) { n.classList.toggle('active', k === i); });
            if (i >= 0) {
                var n = $('#' + id + '_' + i); if (n) { n.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', n.id); }
            }
        }
        // choose: xử lý khi chọn 1 mục. clearOnSelect: xoá ô nhập; ngược lại hiện nhãn mục vừa chọn. Sau đó đóng danh sách và gọi onSelect của nơi dùng.
        function choose(it) {
            if (!it || it.disabled) return;
            if (opt.clearOnSelect) { input.value = ''; self.current = null; } else { self.current = it; input.value = it.label; }
            close(); opt.onSelect && opt.onSelect(it);
            if (opt.clearOnSelect) { render(); }
        }
        // Các hàm công khai: gán self.<tên> = function để bên ngoài gọi được (cbProvince.setItems(...)).
        self.setItems = function (arr) { items = arr || []; if (!list.hidden) render(); };
        self.setValue = function (it) { self.current = it || null; input.value = it ? it.label : ''; };
        self.setDisabled = function (d, ph) { input.disabled = !!d; if (ph != null) input.placeholder = ph; if (d) close(); };
        self.focus = function () { input.focus(); };
        self.refresh = function () { if (!list.hidden) render(); };

        // Các sự kiện của ô nhập: focus (chọn toàn bộ chữ, mở danh sách), click, input (gõ -> bỏ lựa chọn cũ, lọc lại).
        input.addEventListener('focus', function () { input.select(); render(); open(); });
        input.addEventListener('click', function () { if (list.hidden) { render(); open(); } });
        input.addEventListener('input', function () { self.current = null; opt.onClear && opt.onClear(); render(); open(); });
        // keydown: xử lý bàn phím.
        input.addEventListener('keydown', function (e) {
            // Mũi tên: nhảy qua các mục bị vô hiệu hoá (vòng do...while). e.preventDefault() chặn hành vi mặc định (đưa con trỏ chữ về đầu/cuối).
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault(); if (list.hidden) { render(); open(); }
                var dir = e.key === 'ArrowDown' ? 1 : -1, i = active;
                do { i += dir; } while (i >= 0 && i < shown.length && shown[i].disabled);
                if (i >= 0 && i < shown.length) setActive(i);
            } else if (e.key === 'Enter') {
                e.preventDefault(); if (!list.hidden && active >= 0) choose(shown[active]);
            } else if (e.key === 'Escape') { close(); }
        });
        // Chặn mousedown làm ô nhập mất focus (nếu mất focus thì sự kiện blur đóng danh sách trước khi kịp nhận click).
        list.addEventListener('mousedown', function (e) { e.preventDefault(); });
        // Click vào mục: li.dataset.i đọc thuộc tính data-i; dấu + ép sang số.
        list.addEventListener('click', function (e) { var li = e.target.closest('.cb-item'); if (li) choose(shown[+li.dataset.i]); });
        list.addEventListener('mousemove', function (e) { var li = e.target.closest('.cb-item'); if (li && !li.classList.contains('disabled')) setActive(+li.dataset.i); });
        // blur (rời khỏi ô): đóng danh sách. Nếu gõ dở mà chỉ có đúng 1 mục khớp (kể cả bỏ tiền tố 'tỉnh '/'thành phố ') thì tự chọn.
        input.addEventListener('blur', function () {
            close();
            if (!opt.clearOnSelect && self.current) input.value = self.current.label;
            else if (!opt.clearOnSelect && input.value && !self.current) { // gõ dở: nếu khớp duy nhất thì chọn
                var q = norm(input.value.trim()), m = items.filter(function (it) { return norm(it.label) === q || norm(it.label).replace(/^(tinh|thanh pho) /, '') === q; });
                if (m.length === 1) choose(m[0]);
            }
        });
    }

    // Hai combobox của trang: chọn tỉnh, rồi chọn (nhiều) xã/phường thuộc tỉnh đó.
    var cbProvince = new Combobox($('#cbProvince'), {
        placeholder: 'Gõ để tìm tỉnh/thành, VD: nghe an…',
        onSelect: function (it) { setProvince(it.data); },
        onClear: function () { if (S.province) { S.province = null; syncCommuneBox(); } }
    });
    // clearOnSelect: chọn xong ô tự xoá để chọn tiếp xã khác; xã được thêm vào danh sách 'chip' phía dưới.
    var cbCommune = new Combobox($('#cbCommune'), {
        placeholder: 'Chọn tỉnh trước',
        clearOnSelect: true,
        onSelect: function (it) { addUnit(it.data); setTimeout(function () { cbCommune.focus(); }, 0); }
    });
    // Ban đầu khoá ô xã/phường cho tới khi chọn tỉnh.
    cbCommune.setDisabled(true);

    // Đổi danh sách tỉnh (S.units.provinces) thành các item {label, sub, data} cho combobox.
    function provinceItems() {
        return (S.units ? S.units.provinces : []).map(function (p) { return { label: p.name, sub: fmt(p.communes.length) + ' đơn vị', data: p }; });
    }
    // Chọn tỉnh: lưu vào S.province, hiện tên trong ô, nạp lại danh sách xã và chuyển con trỏ sang ô xã.
    function setProvince(p) {
        S.province = p; cbProvince.setValue({ label: p.name, data: p });
        syncCommuneBox(); cbCommune.focus();
    }
    // syncCommuneBox: nạp danh sách xã/phường của tỉnh đang chọn; xã đã chọn thì ghi 'đã chọn' và vô hiệu hoá.
    function syncCommuneBox() {
        syncBulkBar();
        if (!S.province) { cbCommune.setItems([]); cbCommune.setDisabled(true, 'Chọn tỉnh trước'); return; }
        // chosen: tập tra nhanh các id đã chọn dạng { id: 1 } (tra object nhanh hơn duyệt mảng nhiều lần).
        var chosen = {}; S.selected.forEach(function (u) { chosen[u.id] = 1; });
        cbCommune.setItems(S.province.communes.map(function (c) {
            return { label: c.name, sub: chosen[c.id] ? 'đã chọn' : '', disabled: !!chosen[c.id], data: { id: c.id, adminId: c.adminId, name: c.name, provinceId: S.province.id, provinceName: S.province.name } };
        }));
        cbCommune.setDisabled(false, 'Gõ để tìm xã/phường (' + fmt(S.province.communes.length) + ' đơn vị)…');
    }

    // ================================================================= Chọn / bỏ tất cả xã phường của tỉnh
    // MANY_UNITS: vượt ngưỡng này thì coi là 'nhiều' (cảnh báo file lớn). MAX_CHIPS: số chip tối đa hiện ra trước khi gộp '+N đơn vị khác'.
    var MANY_UNITS = 30, MAX_CHIPS = 24;
    // Bỏ tiền tố 'Tỉnh '/'Thành phố ' cho gọn.
    function shortProvince(name) { return String(name || '').replace(/^(Tỉnh|Thành Phố|Thành phố) /, ''); }
    // syncBulkBar: cập nhật thanh 'Chọn tất cả / Bỏ chọn tất cả' (ẩn/hiện, vô hiệu hoá, nội dung nút) theo trạng thái chọn hiện tại.
    function syncBulkBar() {
        var p = S.province, chosen = {}, left = 0;
        S.selected.forEach(function (u) { chosen[u.id] = 1; });
        if (p) left = p.communes.filter(function (c) { return !chosen[c.id]; }).length;
        $('#bulkBar').hidden = !p && S.selected.length < 2;
        var all = $('#btnSelectAll');
        all.hidden = !p;
        all.disabled = !left;
        if (p) all.innerHTML = left
            ? '<i class="fa-solid fa-check-double"></i> Chọn tất cả ' + (left < p.communes.length ? fmt(left) + ' xã/phường còn lại' : fmt(p.communes.length) + ' xã/phường') + ' của ' + esc(shortProvince(p.name))
            : '<i class="fa-solid fa-check-double"></i> Đã chọn tất cả xã/phường của ' + esc(shortProvince(p.name));
        $('#btnClearAll').hidden = S.selected.length < 2;
    }
    /** Đơn vị đã chọn đúng bằng toàn bộ xã/phường của một tỉnh thì trả về tỉnh đó (dùng đặt tên mặc định). */
    function wholeProvince() {
        if (!S.selected.length || !S.units) return null;
        var pid = S.selected[0].provinceId;
        if (S.selected.some(function (u) { return u.provinceId !== pid; })) return null;
        var p = S.units.provinces.find(function (x) { return x.id === pid; });
        return p && p.communes.length === S.selected.length ? p : null;
    }
    // Nút 'Chọn tất cả xã/phường của tỉnh': thêm các xã chưa chọn vào S.selected.
    $('#btnSelectAll').addEventListener('click', function () {
        var p = S.province; if (!p) return;
        // Lại tạo tập id đã chọn để không thêm trùng.
        var chosen = {}; S.selected.forEach(function (u) { chosen[u.id] = 1; });
        p.communes.forEach(function (c) {
            if (!chosen[c.id]) S.selected.push({ id: c.id, adminId: c.adminId, name: c.name, provinceId: p.id, provinceName: p.name });
        });
        // Nhiều đơn vị ở mức chi tiết cao làm file rất lớn: tự hạ về level 12 (vẫn đổi lại được)
        // Chọn nhiều đơn vị ở mức chi tiết cao -> file cực lớn -> tự hạ về level 12 và báo cho người dùng.
        if (S.selected.length > MANY_UNITS && +$('#levelSel').value > 12) {
            $('#levelSel').value = '12';
            toast('Đã chọn ' + fmt(S.selected.length) + ' đơn vị - độ chi tiết tự hạ về level 12 để file nhẹ hơn.');
        }
        // Mọi thay đổi danh sách chọn đều đi qua onSelectionChange để giao diện luôn đồng bộ.
        onSelectionChange();
    });
    // Nút 'Bỏ chọn tất cả'.
    $('#btnClearAll').addEventListener('click', function () {
        S.selected = []; S.chipsExpanded = false; onSelectionChange();
        if (S.province) cbCommune.focus();
    });
    // Cảnh báo dưới ô chọn level khi chọn nhiều đơn vị mà level cao (+ ép số: dấu + trước biểu thức).
    function syncLevelMsg() {
        var n = S.selected.length, level = +$('#levelSel').value, msg = $('#levelMsg');
        msg.className = 'field-msg';
        msg.textContent = '';
        if (n > MANY_UNITS && level > 12) {
            msg.textContent = fmt(n) + ' đơn vị ở level ' + level + ' sẽ cho file rất lớn và lấy lâu; nên dùng level 12 hoặc 9.';
            msg.classList.add('warn');
        }
    }

    // ================================================================= Bản đồ cả nước Việt Nam
    // Bấm nút: chọn toàn bộ tỉnh/thành (kind 'P' -> server lấy ranh giới cấp tỉnh), đặt tên VietNam và hạ level về 7 vì dữ liệu rất lớn.
    // provinceId = 0 để chip không lặp tên tỉnh; wholeProvince() sẽ trả null nên không tự đặt tên theo tỉnh.
    var COUNTRY_NAME = 'VietNam', COUNTRY_LEVEL = '7';
    function syncCountryBtn() { $('#btnCountry').disabled = !(S.units && S.units.provinces && S.units.provinces.length); }
    $('#btnCountry').addEventListener('click', function () {
        if (!S.units || !S.units.provinces.length) return;
        S.province = null; cbProvince.setValue(null);
        S.selected = S.units.provinces.map(function (p) {
            return { id: p.id, adminId: p.adminId, name: p.name, provinceId: 0, provinceName: 'Việt Nam', kind: 'P' };
        });
        S.chipsExpanded = false; S.nameTouched = true;
        $('#levelSel').value = COUNTRY_LEVEL;
        onSelectionChange();
        $('#mapName').value = COUNTRY_NAME; validateName();
        toast('Đã chọn ' + fmt(S.selected.length) + ' tỉnh/thành để ghép bản đồ cả nước (level 7). Bấm "Lấy ranh giới" - khoảng vài chục giây.');
    });

    // ================================================================= Đơn vị đã chọn
    // addUnit: thêm đơn vị nếu chưa có (some() trả true nếu có phần tử thoả điều kiện).
    function addUnit(u) {
        if (S.selected.some(function (x) { return x.id === u.id; })) return;
        S.selected.push(u); onSelectionChange();
    }
    // removeUnit: bỏ đơn vị bằng filter() - tạo mảng mới không chứa id cần bỏ.
    function removeUnit(id) { S.selected = S.selected.filter(function (x) { return x.id !== id; }); onSelectionChange(); }

    // onSelectionChange: "hàm đồng bộ giao diện" sau mỗi lần thêm/bỏ đơn vị. Các việc, theo thứ tự:
    //   1. Vẽ lại các chip đơn vị đã chọn (tối đa MAX_CHIPS chip, còn lại gộp thành nút '+N đơn vị khác')
    //   2. Nạp lại ô xã/phường  3. Đặt tên bản đồ mặc định nếu người dùng chưa tự gõ (S.nameTouched)
    //   4. Cập nhật cảnh báo level  5. Đánh dấu bước 2 hoàn thành  6. Kiểm tra tên và HUỶ bản xem trước cũ (vì dữ liệu đã đổi)
    function onSelectionChange() {
        var box = $('#selectedChips'), n = S.selected.length;
        // mixed: true nếu các đơn vị thuộc nhiều tỉnh khác nhau -> khi đó chip hiện thêm tên tỉnh.
        var mixed = S.selected.some(function (x) { return x.provinceId !== S.selected[0].provinceId; });
        // Nhiều đơn vị (chọn cả tỉnh) thì chỉ hiện một phần, bấm để xem hết
        if (n <= MAX_CHIPS) S.chipsExpanded = false;
        var shown = S.chipsExpanded ? S.selected : S.selected.slice(0, MAX_CHIPS);
        // Dựng HTML cho từng chip (esc mọi dữ liệu chèn vào). Nút xoá mang thuộc tính data-rm = id để xử lý bằng event delegation.
        box.innerHTML = shown.map(function (u) {
            return '<span class="chip" title="' + esc(u.provinceName) + '">' + esc(u.name) + (mixed ? ' <small>' + esc(shortProvince(u.provinceName)) + '</small>' : '') +
                '<button type="button" data-rm="' + u.id + '" aria-label="Bỏ ' + esc(u.name) + '"><i class="fa-solid fa-xmark"></i></button></span>';
        }).join('') + (n > MAX_CHIPS
            ? '<button type="button" class="chips-more" data-more="1">' + (S.chipsExpanded ? 'Thu gọn' : '+' + fmt(n - MAX_CHIPS) + ' đơn vị khác') + '</button>'
            : '');
        syncCommuneBox();
        // Tên mặc định: 1 đơn vị -> tên đơn vị dạng Pascal (vd XaNghiaHung); chọn trọn cả tỉnh -> tên tỉnh; ngược lại để trống cho người dùng đặt.
        if (!S.nameTouched) {
            var whole = wholeProvince();
            $('#mapName').value = n === 1 ? MB.pascal(S.selected[0].name) : whole ? MB.pascal(whole.name) : '';
            $('#mapName').placeholder = n > 1 ? 'Đặt tên cho nhóm, VD: TpVinh' : 'VD: XaNghiaHung';
        }
        syncLevelMsg();
        $$('.step')[1].classList.toggle('done', S.selected.length > 0);
        // Kiểm tra lại tên + bỏ bản xem trước cũ.
        validateName(); invalidatePreview();
    }
    // Event delegation cho chip: bấm '+N đơn vị khác' (data-more) hoặc nút xoá (data-rm).
    $('#selectedChips').addEventListener('click', function (e) {
        if (e.target.closest('[data-more]')) { S.chipsExpanded = !S.chipsExpanded; onSelectionChange(); return; }
        var b = e.target.closest('[data-rm]'); if (b) removeUnit(+b.dataset.rm);
    });

    // ================================================================= Tên bản đồ & kế hoạch file
    // Tìm bản đồ đã tồn tại cùng tên (không phân biệt hoa thường) trong S.maps.
    function existingMap(name) { return S.maps.find(function (m) { return m.name.toLowerCase() === (name || '').toLowerCase(); }); }
    // validateName: kiểm tra tên bản đồ và cập nhật thông báo màu (err đỏ / warn vàng / ok xanh):
    //   chưa chọn đơn vị -> im lặng; trống; sai quy tắc (MB.isValidMapName); trùng tên (cảnh báo ghi đè, vẫn hợp lệ); hợp lệ.
    // Cuối hàm: vẽ danh sách file sẽ tạo, bật/tắt nút 'Lấy ranh giới' và trả true/false.
    function validateName() {
        var v = $('#mapName').value.trim(), msg = $('#mapNameMsg'), ok = false;
        msg.className = 'field-msg';
        if (!S.selected.length) { msg.textContent = ''; }
        else if (!v) { msg.textContent = 'Nhập tên bản đồ.'; msg.classList.add('err'); }
        else if (!MB.isValidMapName(v)) { msg.textContent = 'Chỉ dùng chữ cái không dấu, số, gạch dưới; bắt đầu bằng chữ cái.'; msg.classList.add('err'); }
        else if (existingMap(v)) { msg.textContent = 'Bản đồ này đã có. Tạo mới sẽ ghi đè (bản cũ được sao lưu vào data/backup).'; msg.classList.add('warn'); ok = true; }
        else { msg.textContent = 'Tên hợp lệ.'; msg.classList.add('ok'); ok = true; }
        renderFilePlan(ok ? v : (v || '{TenBanDo}'));
        $('#btnFetch').disabled = !(ok && S.selected.length && S.layout);
        return ok;
    }
    // renderFilePlan: liệt kê 3 đường dẫn file sẽ được ghi (lấy mẫu đường dẫn từ server: S.layout), đánh dấu 'sẽ ghi đè' nếu file đã có.
    function renderFilePlan(n) {
        var L = S.layout || { geojson: 'js/data-map/{n}.js', convert: 'js/data-map/ConvertToaDo_{n}.js', mapael: 'lib/jQuery-Mapael-2.2.0/js/maps/{n}.js' };
        var ex = existingMap(n);
        $('#filePlan').innerHTML = ['geojson', 'convert', 'mapael'].map(function (k) {
            var path = L[k].replace('{n}', n);
            var e = ex && ex.files[k] && ex.files[k].exists;
            return '<div class="row-f"><i class="fa-regular fa-file-code"></i><span>' + esc(path) + '</span>' + (e ? '<em>sẽ ghi đè</em>' : '') + '</div>';
        }).join('');
    }
    // Người dùng tự gõ tên -> từ nay không tự đặt tên mặc định nữa (nameTouched).
    $('#mapName').addEventListener('input', function () { S.nameTouched = true; validateName(); invalidatePreview(); });
    $('#levelSel').addEventListener('change', function () { syncLevelMsg(); invalidatePreview(); });

    // ================================================================= Lấy ranh giới
    // Lựa chọn/tên/level đổi thì bản xem trước cũ không còn đúng -> xoá.
    function invalidatePreview() {
        if (S.fetched) { S.fetched = null; showPreview('empty'); }
    }
    // Vùng xem trước có 4 trạng thái; chỉ hiện đúng 1 vùng: empty (chưa có), loading, content (đã có), done (đã lưu).
    function showPreview(which) {
        $('#previewEmpty').hidden = which !== 'empty';
        $('#previewLoading').hidden = which !== 'loading';
        $('#previewContent').hidden = which !== 'content';
        $('#previewDone').hidden = which !== 'done';
    }

    // loadTemplates: tải 3 file mẫu (js/tool/templates/*.tpl.js) từ server, chỉ tải 1 lần rồi nhớ trong S.templates.
    //   Promise.all([...]) chờ NHIỀU promise chạy song song, xong hết mới đi tiếp, trả mảng kết quả theo đúng thứ tự.
    //   Chuẩn hoá nội dung mẫu: CRLF -> LF, bỏ BOM đầu file (để các hàm render* thay chỗ giữ chỗ chính xác).
    function loadTemplates() {
        if (S.templates) return Promise.resolve(S.templates);
        // Tên 3 loại mẫu.
        var names = ['geojson', 'convert', 'mapael'];
        return Promise.all(names.map(function (n) {
            return fetch('/js/tool/templates/' + n + '.tpl.js', { cache: 'no-store' }).then(function (r) {
                if (!r.ok) throw new Error('Không đọc được mẫu ' + n + '.tpl.js'); return r.text();
            });
        })).then(function (arr) {
            S.templates = {}; names.forEach(function (n, i) { S.templates[n] = arr[i].replace(/\r\n/g, '\n').replace(/^﻿/, ''); });
            // mẫu geojson có thể bị thêm xuống dòng cuối
            // Cắt bớt các dòng trống thừa ở cuối mẫu geojson.
            S.templates.geojson = S.templates.geojson.replace(/\n+$/, '');
            return S.templates;
        });
    }

    // Nút 'Lấy ranh giới & xem trước'.
    $('#btnFetch').addEventListener('click', fetchBoundaries);
    // fetchBoundaries: LUỒNG CHÍNH của tính năng tạo bản đồ. Thứ tự:
    //   1. Kiểm tra tên; sao chép danh sách chọn (slice) để thay đổi giữa chừng không ảnh hưởng
    //   2. Hiện màn hình tải + thanh tiến độ; khoá nút
    //   3. Tải 3 mẫu (loadTemplates)
    //   4. Gọi POST /api/boundary cho TỪNG đơn vị, chạy tối đa 4 yêu cầu song song (kiểu 'hồ công nhân' - worker pool)
    //   5. Có đủ polygon -> MB.build() tính toạ độ -> dựng nội dung 3 file (S.fetched) -> vẽ xem trước
    //   6. Lỗi ở bất kỳ bước nào -> về màn hình rỗng + toast lỗi
    //   7. Dù thành công hay lỗi đều chạy lại validateName() để bật lại nút
    function fetchBoundaries() {
        // Dừng nếu tên sai hoặc chưa chọn đơn vị.
        if (!validateName() || !S.selected.length) return;
        // slice() không tham số = sao chép mảng. level, mapName lấy từ ô nhập (dấu + ép sang số).
        var sel = S.selected.slice(), level = +$('#levelSel').value, mapName = $('#mapName').value.trim();
        showPreview('loading'); setProgress(0, 'Chuẩn bị…');
        $('#btnFetch').disabled = true;
        // units: mảng kết quả, ĐÚNG THỨ TỰ đã chọn (ghi theo chỉ số i dù đơn vị nào xong trước).
        // next: chỉ số đơn vị kế tiếp cần lấy; done: số đã xong; failed: lỗi đầu tiên gặp phải (dừng các worker còn lại).
        var units = new Array(sel.length), next = 0, done = 0, failed = null;
        // Lấy song song vài đơn vị một lúc (chọn cả tỉnh có thể >100 đơn vị), giữ đúng thứ tự đã chọn; lỗi mạng/máy chủ thì thử lại 1 lần
        // getOne: gọi API cho 1 đơn vị. Lỗi 4xx (lỗi do dữ liệu gửi) thì không thử lại; lỗi mạng / 5xx thì thử lại đúng 1 lần (đệ quy với retry=false).
        function getOne(u, retry) {
            return api.post('/api/boundary', { id: u.id, level: level, type: u.kind === 'P' ? 'P' : 'W' }).catch(function (e) {
                if (retry && !(e.status >= 400 && e.status < 500)) return getOne(u, false);
                throw e;
            });
        }
        // worker: một 'công nhân': lấy đơn vị kế tiếp, xử lý xong thì TỰ GỌI LẠI chính nó để lấy tiếp, cho đến khi hết việc hoặc có lỗi.
        // Bắt đầu 4 worker song song (xem pool bên dưới) -> tối đa 4 yêu cầu cùng lúc, không dồn dập server/Vietbando.
        function worker() {
            // Hết việc hoặc đã có lỗi -> kết thúc worker này (Promise.resolve() = lời hứa đã hoàn thành).
            if (failed || next >= sel.length) return Promise.resolve();
            // Lấy việc: i = chỉ số hiện tại rồi next tăng lên 1. Vì JS chạy 1 luồng nên không bị 2 worker lấy trùng.
            var i = next++, u = sel[i];
            // .then(thành_công, thất_bại): hai hàm cho hai trường hợp.
            return getOne(u, true).then(function (r) {
                // Lưu kết quả đúng vị trí i; ref giữ đối tượng đơn vị gốc (để ghi meta khi lưu).
                units[i] = { name: u.name, polygons: r.polygons, ref: u };
                done++;
                // Cập nhật thanh tiến độ rồi nhận việc tiếp theo (return worker() nối chuỗi các lời hứa).
                setProgress(done / sel.length, 'Đã lấy ' + done + '/' + sel.length + ': ' + u.name);
                return worker();
            }, function (e) {
                // Lỗi đầu tiên: ghi nhớ kèm tên đơn vị để báo, rồi ném tiếp để Promise.all dừng lại.
                if (!failed) { e.message = u.name + ': ' + e.message; failed = e; }
                throw failed;
            });
        }
        // Chuỗi .then: mẫu tải xong -> chạy các worker -> dựng nội dung file. Một .catch cuối cùng bắt lỗi của tất cả bước trước.
        loadTemplates().then(function () {
            setProgress(0, 'Đang lấy ranh giới ' + sel.length + ' đơn vị…');
            // Khởi động tối đa 4 worker; Promise.all chờ cả 4 xong.
            var pool = [];
            for (var k = 0; k < Math.min(4, sel.length); k++) pool.push(worker());
            return Promise.all(pool);
        }).then(function () {
            // Đã có đủ polygon. Từ đây là phép tính cục bộ trong trình duyệt (không còn gọi mạng).
            setProgress(1, 'Đang tạo nội dung file…');
            // Tính toàn bộ toạ độ (xem map-builder.js, hàm build).
            var result = MB.build(units);
            var T = S.templates;
            // Lưu kết quả vào trạng thái: dữ liệu gốc, kết quả tính, và nội dung văn bản 3 file sẵn sàng để ghi.
            // Định dạng cuối: geojson & convert theo kiểu Visual Studio (CRLF + BOM), mapael dùng LF.
            S.fetched = {
                units: units, result: result, level: level, mapName: mapName,
                texts: {
                    geojson: MB.toCrlfBom(MB.renderGeoJsonJs(T.geojson, mapName, result) + '\n'),
                    convert: MB.toCrlfBom(MB.renderConvertJs(T.convert, units)),
                    mapael: MB.toLf(MB.renderMapaelJs(T.mapael, mapName, result))
                }
            };
            // Vẽ màn hình xem trước rồi chuyển sang trạng thái 'content'.
            renderPreview();
            showPreview('content');
        }).catch(function (e) {
            // .catch: có lỗi -> quay về trạng thái rỗng và báo lỗi.
            showPreview('empty'); toast(e.message, 'err');
        // .then đặt SAU .catch luôn chạy (giống finally): bật lại nút Lấy ranh giới tuỳ theo tên hợp lệ.
        }).then(function () { validateName(); });
    }
    // Đặt độ rộng thanh tiến độ theo phần trăm và dòng chữ mô tả.
    function setProgress(frac, text) {
        $('#loadingBar').style.width = Math.round(frac * 100) + '%'; $('#loadingText').textContent = text;
    }

    // ================================================================= Xem trước
    // Nhãn hiển thị cho từng loại file.
    var FILE_LABELS = { geojson: 'GeoJSON', convert: 'ConvertToaDo', mapael: 'Mapael' };
    // renderPreview: vẽ màn hình xem trước gồm: hình SVG, bảng thống kê, bảng đơn vị, tab nội dung 3 file, thanh lưu.
    function renderPreview() {
        // f = dữ liệu vừa lấy; r = kết quả MB.build; names = các khoá vùng.
        var f = S.fetched, r = f.result, names = Object.keys(r.elems);
        // SVG
        // Vẽ hình bằng SVG: viewBox = '0 0 chiều_rộng chiều_cao' khớp đúng hệ toạ độ đã tính ở map-builder.js,
        // nên chuỗi path d dán thẳng vào là hiện đúng hình. preserveAspectRatio 'meet' = co vừa khung, giữ tỉ lệ.
        var svg = '<svg viewBox="0 0 ' + r.width + ' ' + r.height + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Ranh giới ' + esc(f.mapName) + '">';
        // Mỗi đơn vị là một <path> tô một màu trong PALETTE; <title> là chú thích khi rê chuột.
        names.forEach(function (k, i) {
            svg += '<path data-i="' + i + '" fill="' + PALETTE[i % PALETTE.length] + '" fill-opacity=".85" d="' + r.elems[k] + '"><title>' + esc(r.stats.units[i].name) + '</title></path>';
        });
        $('#previewSvgWrap').innerHTML = svg + '</svg>';

        $('#pvTitle').textContent = f.mapName;
        // Ước lượng tổng dung lượng 3 file bằng tổng độ dài chuỗi.
        var jsonSize = f.texts.geojson.length + f.texts.mapael.length + f.texts.convert.length;
        // Các ô thống kê (dt = nhãn, dd = giá trị).
        $('#pvStats').innerHTML =
            '<div><dt>Đơn vị</dt><dd>' + fmt(names.length) + '</dd></div>' +
            '<div><dt>Số điểm</dt><dd>' + fmt(r.stats.points) + '</dd></div>' +
            '<div><dt>Tổng dung lượng</dt><dd>' + fmtSize(jsonSize) + '</dd></div>' +
            '<div><dt>Kích thước (px)</dt><dd class="sm">' + r.width + ' × ' + r.height + '</dd></div>' +
            '<div><dt>Level</dt><dd>' + f.level + '</dd></div>' +
            '<div><dt>Khoá Mapael</dt><dd class="sm" style="white-space:normal;word-break:break-all;font-size:13px">' + esc(names.length === 1 ? names[0] : names.length + ' khoá') + '</dd></div>';

        // Bảng chi tiết từng đơn vị: tên + màu, số vòng, số điểm.
        $('#pvUnits').innerHTML = '<thead><tr><th>Đơn vị</th><th></th><th>Vòng</th><th>Điểm</th></tr></thead><tbody>' +
            r.stats.units.map(function (u, i) {
                return '<tr data-i="' + i + '"><td><span class="swatch" style="background:' + PALETTE[i % PALETTE.length] + '"></span>' + esc(u.name) + '</td><td></td><td>' + u.rings + '</td><td>' + fmt(u.points) + '</td></tr>';
            }).join('') + '</tbody>';

        // tab file
        // Các tab xem nội dung từng file; tên file lấy phần cuối của đường dẫn (split('/').pop()).
        $('#fileTabBar').innerHTML = ['geojson', 'convert', 'mapael'].map(function (k) {
            var path = (S.layout[k] || '').replace('{n}', f.mapName).split('/').pop();
            return '<button type="button" role="tab" class="file-tab" data-k="' + k + '">' + FILE_LABELS[k] + '<small>' + esc(path) + '</small></button>';
        }).join('');
        // Hiện nội dung tab đang chọn (mặc định geojson).
        setActiveFile(S.activeFile || 'geojson');

        // thanh lưu
        // Thanh lưu: bản đồ đã tồn tại -> bắt buộc tick 'Ghi đè' mới bật nút Lưu; chưa có -> bật luôn.
        var ex = existingMap(f.mapName), msg = $('#saveMsg');
        if (ex) {
            msg.className = 'save-msg warn';
            msg.innerHTML = '<label><input type="checkbox" id="chkOverwrite"> Ghi đè bản đồ "' + esc(f.mapName) + '" đã có</label><div style="font-weight:400;font-size:12px;margin-top:2px">Bản cũ được sao lưu vào data/backup/.</div>';
            $('#btnSave').disabled = true;
            // Nút Lưu chỉ bật khi ô tick được chọn (this = ô checkbox vì dùng function thường).
            $('#chkOverwrite').addEventListener('change', function () { $('#btnSave').disabled = !this.checked; });
        } else {
            msg.className = 'save-msg';
            msg.textContent = 'Sẽ ghi 3 file vào dự án và thêm "' + f.mapName + '" vào danh sách bản đồ.';
            $('#btnSave').disabled = false;
        }
    }
    // rê chuột bảng <-> bản đồ
    (function () {
        // IIFE nhỏ: rê chuột lên hình thì sáng dòng tương ứng trong bảng và ngược lại (class 'hl' = highlight).
        var wrap = $('#previewSvgWrap'), table = $('#pvUnits');
        // hl(i): tô sáng phần tử thứ i trong cả hình và bảng; hl(null) = bỏ tô. So sánh qua chuỗi vì dataset luôn là chuỗi.
        function hl(i) {
            $$('path', wrap).forEach(function (p) { p.classList.toggle('hl', p.dataset.i === String(i)); });
            $$('tr[data-i]', table).forEach(function (t) { t.classList.toggle('hl', t.dataset.i === String(i)); });
            wrap.classList.toggle('dim', i != null);
        }
        wrap.addEventListener('mouseover', function (e) { var p = e.target.closest('path'); if (p) hl(p.dataset.i); });
        wrap.addEventListener('mouseleave', function () { hl(null); });
        table.addEventListener('mouseover', function (e) { var t = e.target.closest('tr[data-i]'); if (t) hl(t.dataset.i); });
        table.addEventListener('mouseleave', function () { hl(null); });
    })();

    // setActiveFile: hiện nội dung 1 file trong khung code. Chỉ hiện 80 dòng đầu, mỗi dòng cắt 220 ký tự
    // (file có thể hàng chục MB, vẽ hết sẽ treo trình duyệt). Dùng 'Sao chép' / 'Tải về' để lấy đủ nội dung.
    function setActiveFile(k) {
        S.activeFile = k;
        $$('.file-tab').forEach(function (b) { b.classList.toggle('active', b.dataset.k === k); b.setAttribute('aria-selected', b.dataset.k === k); });
        // Bỏ BOM + đổi CRLF->LF để hiển thị; esc() trước khi gắn vào HTML.
        var text = S.fetched.texts[k].replace(/^﻿/, '').replace(/\r\n/g, '\n'), lines = text.split('\n'), MAX = 80;
        var head = lines.slice(0, MAX).map(function (l) { return l.length > 220 ? l.slice(0, 220) + ' …' : l; }).join('\n');
        $('#codeView').innerHTML = esc(head) + (lines.length > MAX ? '\n<span class="more">… còn ' + fmt(lines.length - MAX) + ' dòng (' + fmtSize(text.length) + ' tổng). Dùng "Sao chép" hoặc "Tải về" để lấy đủ nội dung.</span>' : '');
        $('#codeView').scrollTop = 0;
    }
    // Bấm tab file / Sao chép / Tải về / Đặt lại xem trước.
    $('#fileTabBar').addEventListener('click', function (e) { var b = e.target.closest('.file-tab'); if (b) setActiveFile(b.dataset.k); });
    $('#btnCopyFile').addEventListener('click', function () { copyText(S.fetched.texts[S.activeFile].replace(/^﻿/, ''), 'Đã sao chép nội dung file ' + FILE_LABELS[S.activeFile] + '.'); });
    $('#btnDownloadFile').addEventListener('click', function () {
        var n = (S.layout[S.activeFile] || '').replace('{n}', S.fetched.mapName).split('/').pop(); download(n, S.fetched.texts[S.activeFile]);
    });
    $('#btnResetPreview').addEventListener('click', function () { S.fetched = null; showPreview('empty'); validateName(); });

    // ================================================================= Lưu
    // Nút 'Tạo file & thêm vào danh sách'.
    $('#btnSave').addEventListener('click', saveFiles);
    // saveFiles: gửi nội dung 3 file lên server để GHI VÀO Ổ ĐĨA (trình duyệt tự không ghi được).
    // Thứ tự: kiểm tra dung lượng -> khoá nút -> gom meta (dùng cho 'Tạo lại từ Vietbando') -> POST /api/save
    //   -> thành công: hiện màn hình hoàn tất + tải lại danh sách bản đồ; lỗi: toast; cuối cùng luôn bật lại nút.
    function saveFiles() {
        var f = S.fetched; if (!f) return;
        // Máy chủ chỉ nhận tối đa 64 MB mỗi lần ghi
        // Server giới hạn body 64 MB (readBody trong server.js) -> kiểm tra trước ở phía trình duyệt cho nhanh và báo lỗi dễ hiểu.
        var total = f.texts.geojson.length + f.texts.convert.length + f.texts.mapael.length;
        if (total > 60 * 1024 * 1024) {
            toast('Ba file tổng cộng ' + fmtSize(total) + ', vượt giới hạn ghi 64 MB. Hạ độ chi tiết (level 12 hoặc 9) rồi lấy lại ranh giới.', 'err');
            return;
        }
        // ow: ô tick ghi đè (có thể không tồn tại nếu bản đồ chưa có).
        var ow = $('#chkOverwrite'), btn = $('#btnSave');
        btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Đang ghi file…';
        // meta: thông tin nguồn (id đơn vị, level, số điểm...) lưu vào data/maps-index.json để sau này tạo lại.
        var meta = {
            source: 'vietbando', level: f.level, points: f.result.stats.points, width: f.result.width, height: f.result.height,
            units: f.units.map(function (u) { return { name: u.name, id: u.ref.id, adminId: u.ref.adminId, provinceId: u.ref.provinceId, provinceName: u.ref.provinceName, kind: u.ref.kind === 'P' ? 'P' : 'W' }; })
        };
        // Gửi: tên, nội dung 3 file, meta, cờ ghi đè. Trường 'files' khớp đúng những gì saveMap() ở server.js đọc.
        api.post('/api/save', { mapName: f.mapName, files: f.texts, meta: meta, overwrite: !!(ow && ow.checked) }).then(function (r) {
            // r = phản hồi của server (danh sách file đã ghi, nơi sao lưu).
            showDone(r, f);
            // return một promise -> .then/.catch phía sau chờ nó xong (tải lại danh sách để thẻ bản đồ mới xuất hiện).
            return loadMaps();
        }).catch(function (e) {
            // Lỗi 409 (đã tồn tại) kèm danh sách file trùng trong e.data.exists.
            toast(e.message + (e.data && e.data.exists ? '\n' + e.data.exists.join('\n') : ''), 'err');
        }).then(function () {
            // Khôi phục nút (đặt SAU .catch nên luôn chạy).
            btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Tạo file &amp; thêm vào danh sách'; btn.disabled = false;
        });
    }
    // showDone: màn hình báo thành công liệt kê file đã ghi và 3 nút hành động (xem / về danh sách / tạo tiếp). Dùng .onclick = hàm cho nút vừa tạo động.
    function showDone(r, f) {
        var rows = r.written.map(function (w) {
            return '<div><i class="fa-solid fa-circle-check"></i><code>' + esc(w.path) + '</code><small>' + fmtSize(w.size) + '</small></div>';
        }).join('');
        $('#previewDone').innerHTML =
            '<div class="ok-badge"><i class="fa-solid fa-check"></i></div><h3>Đã tạo bản đồ "' + esc(f.mapName) + '"</h3>' +
            '<p class="text-secondary mb-0">Đã ghi vào dự án và thêm vào danh sách bản đồ có sẵn.' + (r.backedUp ? '<br>Bản cũ được sao lưu ở <code style="background:#eef1f4;color:inherit">' + esc(r.backedUp) + '</code>.' : '') + '</p>' +
            '<div class="written">' + rows + '</div>' +
            '<div class="done-actions"><button type="button" class="btn btn-primary" id="doneView"><i class="fa-solid fa-eye"></i> Xem bản đồ</button>' +
            '<button type="button" class="btn btn-outline-primary" id="doneList"><i class="fa-regular fa-rectangle-list"></i> Về danh sách</button>' +
            '<button type="button" class="btn btn-light" id="doneNew"><i class="fa-solid fa-plus"></i> Tạo bản đồ khác</button></div>';
        showPreview('done');
        $('#doneView').onclick = function () { openDetail(f.mapName); };
        $('#doneList').onclick = function () { showTab('list'); };
        $('#doneNew').onclick = resetCreate;
        toast('Đã tạo bản đồ ' + f.mapName + '.');
    }
    // resetCreate: xoá sạch lựa chọn để bắt đầu tạo bản đồ khác.
    function resetCreate() {
        S.selected = []; S.fetched = null; S.nameTouched = false; $('#mapName').value = '';
        onSelectionChange(); showPreview('empty'); if (S.province) cbCommune.focus(); else cbProvince.focus();
    }

    // ================================================================= Danh sách bản đồ
    // IntersectionObserver: báo khi một phần tử đi vào vùng nhìn thấy. Dùng để "tải lười" (lazy load):
    // chỉ gọi API xem trước hình thu nhỏ cho những thẻ bản đồ sắp hiện ra màn hình (rootMargin 200px = tải trước 200px).
    // Trình duyệt quá cũ không có IntersectionObserver -> null và tải hết ngay (xem renderList).
    var thumbObserver = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
            if (!en.isIntersecting) return;
            thumbObserver.unobserve(en.target); loadThumb(en.target);
        });
    }, { rootMargin: '200px' }) : null;

    // loadThumb: gọi GET /api/maps/<tên>/preview lấy các path rồi vẽ SVG thu nhỏ vào thẻ. encodeURIComponent mã hoá tên cho an toàn khi đặt vào URL.
    function loadThumb(host) {
        api.get('/api/maps/' + encodeURIComponent(host.dataset.map) + '/preview').then(function (p) {
            if (!p.elems.length || !p.width) { host.innerHTML = '<i class="fa-regular fa-circle-question text-muted"></i>'; return; }
            host.innerHTML = '<svg viewBox="0 0 ' + p.width + ' ' + p.height + '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
                p.elems.map(function (e) { return '<path d="' + e.d + '"/>'; }).join('') + '</svg>';
        }).catch(function () { host.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-warning" title="Không đọc được file Mapael"></i>'; });
    }

    // filteredMaps: lọc theo từ khoá (tên bản đồ, tên đơn vị, tên tỉnh; không dấu) rồi sắp xếp theo lựa chọn (tên / số đơn vị / mới cập nhật).
    function filteredMaps() {
        var q = norm($('#mapSearch').value.trim()), sort = $('#mapSort').value;
        var arr = S.maps.filter(function (m) {
            return !q || norm(m.name).indexOf(q) >= 0 || m.units.some(function (u) { return norm(u).indexOf(q) >= 0; }) ||
                (m.meta && m.meta.units && m.meta.units.some(function (u) { return norm(u.provinceName).indexOf(q) >= 0; }));
        });
        arr.sort(sort === 'name' ? function (a, b) { return a.name.localeCompare(b.name); } :
            sort === 'units' ? function (a, b) { return b.unitCount - a.unitCount || a.name.localeCompare(b.name); } :
                function (a, b) { return b.updatedAt - a.updatedAt; });
        return arr;
    }
    // badge: nhãn nhỏ báo file có/thiếu (xanh ✓, đỏ ✗; 'optional' thì thiếu chỉ hiện dấu gạch nhạt).
    function badge(ok, label, optional) {
        return '<span class="badge-file' + (ok ? '' : (optional ? ' opt' : ' miss')) + '"><i class="fa-solid ' + (ok ? 'fa-check' : (optional ? 'fa-minus' : 'fa-xmark')) + '"></i> ' + label + '</span>';
    }
    // renderList: vẽ lưới thẻ bản đồ từ S.maps (sau khi lọc). Rỗng thì hiện màn hình trống tương ứng.
    function renderList() {
        var grid = $('#mapGrid'), empty = $('#mapEmpty'), arr = filteredMaps();
        $('#mapCount').textContent = S.maps.length;
        // Vẽ lại danh sách thì phải bỏ theo dõi các thẻ cũ.
        if (thumbObserver) thumbObserver.disconnect();
        if (!arr.length) {
            grid.innerHTML = ''; empty.hidden = false;
            empty.innerHTML = S.maps.length
                ? '<div class="illus"><i class="fa-solid fa-magnifying-glass"></i></div><h3>Không có bản đồ khớp</h3><p>Thử từ khoá khác.</p>'
                : '<div class="illus"><i class="fa-solid fa-draw-polygon"></i></div><h3>Chưa có bản đồ nào</h3><p>Tạo bản đồ đầu tiên từ ranh giới xã/phường trên Vietbando.</p><button type="button" class="btn btn-primary" data-goto="create"><i class="fa-solid fa-plus"></i> Tạo bản đồ mới</button>';
            return;
        }
        empty.hidden = true;
        grid.innerHTML = arr.map(function (m) {
            // prov: tên các tỉnh của bản đồ (new Set loại trùng); unitsTxt: dòng mô tả đơn vị.
            var prov = m.meta && m.meta.units ? Array.from(new Set(m.meta.units.map(function (u) { return u.provinceName; }))).join(', ') : '';
            var unitsTxt = m.unitCount === 1 ? m.units[0] : (m.unitCount + ' đơn vị: ' + m.units.slice(0, 4).join(', ') + (m.unitCount > 4 ? '…' : ''));
            return '<article class="map-card" data-name="' + esc(m.name) + '">' +
                '<button type="button" class="map-thumb" data-open="' + esc(m.name) + '" data-map="' + esc(m.name) + '" aria-label="Xem bản đồ ' + esc(m.name) + '"><div class="thumb-skel"></div><span class="thumb-open"><i class="fa-solid fa-eye"></i> Xem</span></button>' +
                '<div class="map-body"><h3 class="map-name">' + esc(m.name) + '</h3>' +
                '<p class="map-units" title="' + esc(m.units.join(', ')) + '">' + esc(unitsTxt) + (prov ? ' <span class="text-muted">· ' + esc(prov) + '</span>' : '') + '</p>' +
                '<div class="map-meta"><span><i class="fa-solid fa-location-dot"></i>' + fmt(m.points) + ' điểm</span>' +
                '<span><i class="fa-solid fa-vector-square"></i>' + (+m.width).toFixed(2) + ' × ' + (+m.height).toFixed(2) + '</span>' +
                '<span><i class="fa-regular fa-clock"></i>' + fmtDate(m.updatedAt) + '</span></div></div>' +
                '<div class="badges">' + badge(m.files.geojson.exists, 'GeoJSON') + badge(m.files.mapael.exists, 'Mapael') + badge(m.files.convert.exists, 'ConvertToaDo', true) + '</div>' +
                '<div class="map-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-open="' + esc(m.name) + '"><i class="fa-solid fa-eye"></i> Xem</button>' +
                '<button type="button" class="btn btn-sm btn-light" data-snippet="' + esc(m.name) + '"><i class="fa-regular fa-copy"></i> Mã nhúng</button>' +
                // Nút mở trang demo chế độ 3D (demo-3d.html) cho bản đồ này - chỉ hiện khi có file GeoJSON.
                (m.files.geojson.exists ? '<a class="btn btn-sm btn-light" href="/demo-3d.html?map=' + encodeURIComponent(m.name) + '" target="_blank" rel="noopener" title="Mở chế độ 3D"><i class="fa-solid fa-cube"></i> 3D</a>' : '') +
                // Nút tải các file của bản đồ (một file .zip giữ nguyên cấu trúc thư mục dự án) - dùng API v1 của tool.
                (m.files.geojson.exists || m.files.mapael.exists ? '<a class="btn btn-sm btn-light" href="' + zipUrl(m.name) + '" download title="Tải các file bản đồ (.zip, giữ cấu trúc thư mục dự án)"><i class="fa-solid fa-download"></i> Tải</a>' : '') +
                '</div></article>';
        }).join('');
        // Đăng ký từng thẻ vào IntersectionObserver (hoặc tải ngay nếu không hỗ trợ).
        $$('.map-thumb', grid).forEach(function (h) { thumbObserver ? thumbObserver.observe(h) : loadThumb(h); });
    }
    // Đường dẫn tải: cả bản đồ (.zip) / từng file. Do server.js (API v1) phục vụ, cùng nguồn với trang nên tải thẳng được.
    function zipUrl(name) { return 'download/' + encodeURIComponent(name) + '.zip'; }
    function fileUrl(name, kind) { return S.layout[kind].replace('{n}', encodeURIComponent(name)); }
    // Event delegation: bấm 'Xem' (data-open) hoặc 'Mã nhúng' (data-snippet) trên bất kỳ thẻ nào.
    $('#mapGrid').addEventListener('click', function (e) {
        var o = e.target.closest('[data-open]'); if (o) return openDetail(o.dataset.open);
        var s = e.target.closest('[data-snippet]'); if (s) copyText(snippetFor(s.dataset.snippet), 'Đã sao chép mã nhúng.');
    });
    // Gõ tìm kiếm (debounce 120ms), đổi cách sắp xếp, quét lại thư mục.
    $('#mapSearch').addEventListener('input', debounce(renderList, 120));
    $('#mapSort').addEventListener('change', renderList);
    $('#btnReloadMaps').addEventListener('click', function () { loadMaps().then(function () { toast('Đã quét lại: ' + S.maps.length + ' bản đồ.'); }); });

    // loadMaps: GET /api/maps -> lưu vào S.maps -> vẽ lại danh sách. Trả về promise để nơi khác chờ được.
    function loadMaps() {
        return api.get('/api/maps').then(function (d) { S.maps = d.maps; renderList(); validateName(); }).catch(function (e) { toast(e.message, 'err'); });
    }

    // ================================================================= Chi tiết bản đồ
    // Trạng thái màn hình chi tiết (modal Bootstrap): detailModal = đối tượng modal, detailName = bản đồ đang xem, snippetKind = loại mã nhúng.
    var detailModal = null, detailName = null, snippetKind = 'mapael';
    // Mô tả hiển thị cho từng loại mã nhúng.
    var SNIPPET_DESC = {
        mapael: 'Dán nguyên khối vào trang (cùng thư viện và đường dẫn như dự án này): mỗi xã/phường có màu, màu khi rê chuột và chú thích riêng.',
        leaflet: 'Dán nguyên khối vào trang (cùng thư viện và đường dẫn như dự án này): nền bản đồ chỉ trong ranh giới, viền vàng phát sáng.'
    };
    // Chọn hàm sinh mã theo loại.
    function snippetFor(name, kind) {
        return kind === 'leaflet' ? leafletSnippet(name) : mapaelSnippet(name);
    }
    /** Làm tối màu hex (màu khi rê chuột). */
    function shade(hex, k) {
        // Tách màu #RRGGBB thành 3 kênh bằng dịch bit (>> 16, >> 8), nhân (1 - k) để làm tối, ghép lại. (1 << 24) giữ đủ 6 chữ số hex rồi slice(1) bỏ chữ số thừa.
        var n = parseInt(hex.slice(1), 16), f = function (v) { return Math.round(v * (1 - k)); };
        return '#' + ((1 << 24) + (f(n >> 16 & 255) << 16) + (f(n >> 8 & 255) << 8) + f(n & 255)).toString(16).slice(1);
    }
    /**
     * Cấu hình Mapael dùng chung cho chế độ xem Mapael và mã sao chép: viền theo kích thước bản đồ,
     * mỗi xã/phường (khoá trong file Mapael) có màu, màu khi rê chuột và chú thích riêng.
     * Bản đồ nhiều đơn vị bật zoom (nút +/−, kéo để di chuyển, con lăn chuột).
     */
    function mapaelConfig(m) {
        // Độ dày viền tỉ lệ với kích thước bản đồ (bản đồ càng lớn viền càng dày), tối thiểu 0.05.
        var stroke = Math.max(0.05, +((m.width || 400) / 800).toFixed(2));
        return {
            stroke: stroke,
            strokeHover: +(stroke * 1.5).toFixed(2),
            // Chỉ bật zoom khi bản đồ có nhiều đơn vị.
            zoom: m.unitCount > 1,
            // Mỗi vùng: màu theo PALETTE, màu khi rê chuột tối hơn 18%, chú thích là tên đơn vị (đã esc).
            areas: (m.areas || []).map(function (a, i) {
                var c = PALETTE[i % PALETTE.length];
                return { key: a.key, name: a.name, fill: c, fillHover: shade(c, 0.18), tooltip: '<strong>' + esc(a.name) + '</strong>' };
            })
        };
    }
    /**
     * Zoom của Mapael (tối đa x6). Con lăn của Mapael cần plugin jquery.mousewheel (dự án không có)
     * nên tắt đi và dùng sự kiện wheel gốc - xem bindMapaelWheel.
     */
    // Cấu hình zoom của thư viện Mapael: 3 nút (+, −, về toàn cảnh), tối đa 20 mức. mousewheel:false vì dự án không có plugin con lăn.
    var MAPAEL_ZOOM = { enabled: true, maxLevel: 20, mousewheel: false, buttons: { 'in': { cssClass: 'zoomButton zoomIn', content: '+', title: 'Phóng to' }, out: { cssClass: 'zoomButton zoomOut', content: '&#8722;', title: 'Thu nhỏ' }, reset: { cssClass: 'zoomButton zoomReset', content: '&#8226;', title: 'Về toàn cảnh' } } };
    // mapaelOptions: đổi cấu hình thành object đúng định dạng của $.fn.mapael (map / areas) để vẽ trực tiếp trong trang.
    function mapaelOptions(m) {
        var c = mapaelConfig(m), areas = {};
        c.areas.forEach(function (a) {
            areas[a.key] = { attrs: { fill: a.fill }, attrsHover: { fill: a.fillHover }, tooltip: { content: a.tooltip } };
        });
        var map = { name: m.name, defaultArea: { attrs: { stroke: '#fff', 'stroke-width': c.stroke, fill: PALETTE[0] }, attrsHover: { 'stroke-width': c.strokeHover } } };
        if (c.zoom) map.zoom = MAPAEL_ZOOM;
        return { map: map, areas: areas };
    }
    /** Zoom bằng con lăn quanh vị trí con trỏ (giãn nhịp để touchpad không nhảy quá nhanh). */
    // bindMapaelWheel: tự xử lý con lăn chuột để zoom quanh con trỏ. passive:false cho phép preventDefault (chặn cuộn trang khi lăn trên bản đồ).
    function bindMapaelWheel(container) {
        var $c = jQuery(container), last = 0;
        $c.find('.map')[0].addEventListener('wheel', function (e) {
            var mp = $c.data('mapael');
            if (!mp) return;
            e.preventDefault();
            // Giãn nhịp 120ms để touchpad (bắn sự kiện liên tục) không zoom quá nhanh.
            var now = Date.now();
            if (now - last < 120) return;
            last = now;
            // Đổi toạ độ chuột trên trang sang toạ độ trên bản đồ, rồi phát lệnh zoom lên/xuống 1 mức (deltaY < 0 = lăn lên = phóng to).
            var p = mp.mapPagePositionToXY(e.pageX, e.pageY);
            $c.trigger('zoom', { fixedCenter: true, level: mp.zoomData.zoomLevel + (e.deltaY < 0 ? 1 : -1), x: p.x, y: p.y });
        }, { passive: false });
    }
    /** Mã Mapael chạy được ngay: thư viện, file bản đồ, CSS chú thích, khung và lệnh vẽ có cấu hình riêng từng xã/phường. */
    // mapaelSnippet: SINH RA đoạn mã HTML/JS hoàn chỉnh để người dùng dán vào trang của họ.
    // Đây là chuỗi ký tự: ghép từ nhiều dòng bằng mảng [...].join('\n'). Chú ý: '<\/script>' phải viết '<\/' để không đóng thẻ
    // script đang chạy sớm (trình duyệt gặp '</script>' trong chuỗi sẽ coi là hết thẻ).
    // Các phần: danh sách thư viện -> CSS -> khung HTML -> lệnh .mapael({...}) có cấu hình riêng từng vùng -> (nếu có) mã zoom con lăn.
    function mapaelSnippet(name) {
        // Lấy thông tin bản đồ từ S.maps; chưa có thì tạo object tối thiểu.
        var m = S.maps.find(function (x) { return x.name === name; }) || { name: name };
        var c = mapaelConfig(m), id = 'banDo' + name;
        // Đường dẫn file Mapael: lấy mẫu từ server (S.layout) rồi thay {n} bằng tên.
        var file = (S.layout && S.layout.mapael ? S.layout.mapael : 'lib/jQuery-Mapael-2.2.0/js/maps/{n}.js').replace('{n}', name);
        // q(v): JSON.stringify gọn - biến giá trị thành chuỗi JS có dấu nháy và escape đúng.
        var q = function (v) { return JSON.stringify(v); };
        // Sinh khối cấu hình cho từng xã/phường (một mảng dòng chữ, nối bằng xuống dòng).
        var areas = c.areas.map(function (a) {
            // Mỗi vùng: các dòng text của khối attrs/attrsHover/tooltip.
            return [
                '            // ' + a.name.replace(/[\r\n]/g, ' '),
                '            ' + q(a.key) + ': {',
                '                attrs: { fill: ' + q(a.fill) + ' },',
                '                attrsHover: { fill: ' + q(a.fillHover) + ' },',
                '                tooltip: { content: ' + q(a.tooltip) + ' }',
                '                // , href: "/duong-dan-trang-xa", value: 0',
                '            }'
            ].join('\n');
        }).join(',\n');
        // Nếu bản đồ có zoom thì thêm CSS cho các nút và con trỏ kéo; không thì mảng rỗng [] (concat ghép các mảng lại).
        var zoomCss = c.zoom ? [
            '    #' + id + ' .map svg { cursor: grab; }',
            '    #' + id + ' .zoomButton { position: absolute; left: 10px; z-index: 1; width: 30px; height: 30px; line-height: 28px; text-align: center; font-size: 18px; color: #1c2733; background: #fff; border: 1px solid #cfd8dc; border-radius: 6px; cursor: pointer; user-select: none; box-shadow: 0 1px 3px rgba(0,0,0,.12); }',
            '    #' + id + ' .zoomButton:hover { background: #eef3f5; }',
            '    #' + id + ' .zoomIn { top: 10px; }',
            '    #' + id + ' .zoomOut { top: 44px; }',
            '    #' + id + ' .zoomReset { top: 78px; }'
        ] : [];
        // Mã JS xử lý con lăn (giống bindMapaelWheel nhưng ở dạng chuỗi để dán ra ngoài).
        var zoomJs = c.zoom ? [
            '',
            '    // Zoom bằng con lăn quanh vị trí con trỏ (Mapael cần plugin jquery.mousewheel nên tự xử lý)',
            '    (function () {',
            "        var $c = $('#" + id + "'), last = 0;",
            "        $c.find('.map')[0].addEventListener('wheel', function (e) {",
            "            var mp = $c.data('mapael');",
            '            if (!mp) return;',
            '            e.preventDefault();',
            '            var now = Date.now();',
            '            if (now - last < 120) return;',
            '            last = now;',
            '            var p = mp.mapPagePositionToXY(e.pageX, e.pageY);',
            "            $c.trigger('zoom', { fixedCenter: true, level: mp.zoomData.zoomLevel + (e.deltaY < 0 ? 1 : -1), x: p.x, y: p.y });",
            '        }, { passive: false });',
            '    })();'
        ] : [];
        // Cấu hình zoom dạng chuỗi (dùng lại tiêu đề nút từ MAPAEL_ZOOM).
        var z = MAPAEL_ZOOM.buttons;
        // Khối tuỳ chọn zoom đưa vào lệnh mapael({...}).
        var zoomOpt = c.zoom ? [
            '            // Zoom: nút +/−, kéo để di chuyển, chụm 2 ngón (con lăn xử lý riêng bên dưới)',
            '            zoom: {',
            '                enabled: true, maxLevel: ' + MAPAEL_ZOOM.maxLevel + ', mousewheel: false,',
            '                buttons: {',
            '                    "in": { cssClass: "zoomButton zoomIn", content: "+", title: ' + q(z['in'].title) + ' },',
            '                    out: { cssClass: "zoomButton zoomOut", content: "&#8722;", title: ' + q(z.out.title) + ' },',
            '                    reset: { cssClass: "zoomButton zoomReset", content: "&#8226;", title: ' + q(z.reset.title) + ' }',
            '                }',
            '            },'
        ] : [];
        // Ghép toàn bộ đoạn mã cuối cùng theo thứ tự: thư viện, <style> (+ CSS zoom), khung HTML, <script> .mapael(...) (+ zoom, + mã con lăn).
        return [
            '<!-- Thư viện (bỏ qua dòng nào trang đã nạp) -->',
            '<script src="/lib/jquery/dist/jquery.min.js"><\/script>',
            '<script src="/lib/jQuery-Mapael-2.2.0/raphael.min.js"><\/script>',
            '<script src="/lib/jQuery-Mapael-2.2.0/js/jquery.mapael.js"><\/script>',
            '<!-- Bản đồ ' + name + ' -->',
            '<script src="/' + file + '"><\/script>',
            '',
            '<style>',
            '    #' + id + ' .map { position: relative; }',
            '    #' + id + ' .mapTooltip { position: absolute; display: none; z-index: 1000; max-width: 240px; padding: 6px 10px; border-radius: 8px; background: #1c2733; opacity: .92; color: #fff; font-size: 13px; pointer-events: none; }'
        ].concat(zoomCss, [
            '</style>',
            '',
            '<div class="mapcontainer" id="' + id + '"><div class="map"></div></div>',
            '',
            '<script>',
            "    $('#" + id + "').mapael({",
            '        map: {',
            '            name: ' + q(name) + ','
        ], zoomOpt, [
            '            defaultArea: {',
            '                attrs: { stroke: "#fff", "stroke-width": ' + c.stroke + ', fill: ' + q(PALETTE[0]) + ' },',
            '                attrsHover: { "stroke-width": ' + c.strokeHover + ' }',
            '            }',
            '        },',
            '        // Riêng từng xã/phường (khoá = tên vùng trong file Mapael)',
            '        areas: {',
            areas,
            '        }',
            '    });'
        ], zoomJs, [
            '<\/script>'
        ]).join('\n');
    }
    /** Mã Leaflet chạy được ngay: thư viện, file GeoJSON, CSS, khung và lệnh vẽ (cùng cách vẽ với bản đồ trong modal). */
    // leafletSnippet: tương tự mapaelSnippet nhưng cho bản vẽ Leaflet (nền OSM/vệ tinh chỉ hiện trong ranh giới, viền vàng phát sáng).
    function leafletSnippet(name) {
        // Thông tin bản đồ; bien = tên biến toàn cục khai báo trong file GeoJSON (có thể khác tên file, vd TpVinh).
        var m = S.maps.find(function (x) { return x.name === name; }) || {};
        var geo = (S.layout && S.layout.geojson ? S.layout.geojson : 'js/data-map/{n}.js').replace('{n}', name);
        var bien = m.geoVar || name, id = 'banDo' + name;
        // Mảng các dòng mã sẽ ghép lại (join) thành đoạn mã dán được: thư viện Leaflet, file GeoJSON, CSS, khung và lệnh vẽ.
        return [
            '<!-- Thư viện (bỏ qua dòng nào trang đã nạp) -->',
            '<link href="/lib/leaflet/leaflet.css" rel="stylesheet" />',
            '<script src="/lib/leaflet/leaflet.js"><\/script>',
            '<script src="/js/BoundaryCanvas.js"><\/script>',
            '<!-- Ranh giới ' + name + ' (khai báo biến ' + bien + ') -->',
            '<script src="/' + geo + '"><\/script>',
            '',
            '<style>',
            '    #' + id + ' { height: 520px; border-radius: 10px; background: #1d3326; }',
            '    #' + id + ' .ranh-gioi-sang { filter: blur(3px); }',
            '    #' + id + ' .ranh-gioi-vien { filter: drop-shadow(0 0 4px rgba(247,201,90,.85)) drop-shadow(0 2px 6px rgba(0,0,0,.35)); }',
            '    #' + id + ' .leaflet-tile-pane { filter: drop-shadow(0 6px 14px rgba(0,0,0,.35)); }',
            '</style>',
            '',
            '<div id="' + id + '"></div>',
            '',
            '<script>',
            '    (function () {',
            '        var ranhGioi = ' + bien + ';',
            "        var map = L.map('" + id + "', { attributionControl: false, zoomSnap: 0.25, zoomDelta: 0.5, maxBoundsViscosity: 1 });",
            '',
            '        // Nền bản đồ / vệ tinh chỉ vẽ bên trong ranh giới',
            '        var nen = {',
            "            'Bản đồ': L.TileLayer.boundaryCanvas('" + URL_DUONG + "', { boundary: ranhGioi, maxZoom: 19 }),",
            "            'Vệ tinh': L.TileLayer.boundaryCanvas('" + URL_VE_TINH + "', { boundary: ranhGioi, maxZoom: 20, subdomains: '0123' })",
            '        };',
            "        nen['Bản đồ'].addTo(map);",
            "        L.control.layers(nen, null, { position: 'topright' }).addTo(map);",
            '',
            '        // Viền phát sáng + viền vàng lúa quanh địa bàn',
            "        L.geoJSON(ranhGioi, { interactive: false, style: { color: '#f7c95a', weight: 14, opacity: .25, fill: false, className: 'ranh-gioi-sang' } }).addTo(map);",
            "        var vien = L.geoJSON(ranhGioi, { interactive: false, style: { color: '#f2b632', weight: 3.5, opacity: 1, fill: false, lineJoin: 'round', className: 'ranh-gioi-vien' } }).addTo(map);",
            '',
            '        // Rê chuột: tô nhẹ đơn vị và hiện tên',
            "        var nhieu = ranhGioi.type === 'FeatureCollection' && ranhGioi.features.length > 1;",
            '        L.geoJSON(ranhGioi, {',
            "            style: { color: '#f2b632', weight: nhieu ? 1.5 : 0, opacity: .9, dashArray: '5 4', fillColor: '#f2b632', fillOpacity: 0 },",
            '            onEachFeature: function (f, layer) {',
            "                var ten = document.createElement('strong');",
            "                ten.textContent = (f.properties && f.properties.Name) || '';",
            "                if (ten.textContent) layer.bindTooltip(ten, { sticky: true, direction: 'top' });",
            "                layer.on('mouseover', function () { layer.setStyle({ fillOpacity: .22 }); });",
            "                layer.on('mouseout', function () { layer.setStyle({ fillOpacity: 0 }); });",
            '            }',
            '        }).addTo(map);',
            '        vien.bringToFront();',
            '',
            '        // Nhìn trọn địa bàn, không kéo ra quá xa',
            '        var gioiHan = vien.getBounds(), le = L.point(24, 24);',
            '        map.fitBounds(gioiHan, { padding: le });',
            '        map.setMinZoom(Math.floor(map.getBoundsZoom(gioiHan, false, le.multiplyBy(2)) * 4) / 4 - 0.5);',
            '        map.setMaxBounds(gioiHan.pad(0.3));',
            '    })();',
            '<\/script>'
        ].join('\n');
    }
    // renderSnippet: hiện mã nhúng của loại đang chọn (Mapael / Leaflet) trong khung có cuộn.
    function renderSnippet() {
        $$('.snippet-tab').forEach(function (b) {
            var on = b.dataset.kind === snippetKind;
            b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
        });
        $('#snippetDesc').textContent = SNIPPET_DESC[snippetKind];
        $('#detailSnippet').textContent = snippetFor(detailName, snippetKind);
        $('#detailSnippet').scrollTop = 0;
    }
    // Địa chỉ ô nền bản đồ ({s} {x} {y} {z} được Leaflet thay: máy chủ phụ, cột, hàng, mức zoom). Bản đồ đường: OpenStreetMap.
    var URL_DUONG = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    // Ô nền vệ tinh (Google).
    var URL_VE_TINH = 'https://mt{s}.google.com/vt/lyrs=y&hl=vi&x={x}&y={y}&z={z}';
    // detailMap: đối tượng bản đồ Leaflet đang mở. detailSeq: số thứ tự 'phiên vẽ' - xem destroyDetailMap. detailView: chế độ xem đang chọn.
    var detailMap = null, detailSeq = 0, detailView = 'leaflet';
    /** Đọc file GeoJSON của bản đồ (dạng "var Ten = {...}", tên biến có thể khác tên file như TpVinh). */
    // loadGeoJson: file GeoJSON của dự án là file JS dạng 'var Ten = {...};' (không phải JSON thuần) nên:
    // tải về dạng chữ -> cắt bỏ BOM và phần 'var Ten =' ở đầu, dấu ';' ở cuối -> JSON.parse.
    // ?v=<mtime> thêm vào URL để trình duyệt không dùng bản cũ trong cache sau khi file thay đổi.
    function loadGeoJson(name, mtime) {
        return fetch(S.layout.geojson.replace('{n}', name) + '?v=' + (mtime || Date.now()), { cache: 'no-store' }).then(function (r) {
            if (!r.ok) throw new Error('Không nạp được file GeoJSON của ' + name);
            return r.text();
        }).then(function (t) {
            t = t.replace(/^﻿/, '').replace(/^\s*var\s+[A-Za-z_$][\w$]*\s*=\s*/, '').replace(/;?\s*$/, '');
            try { return JSON.parse(t); } catch (e) { throw new Error('File GeoJSON của ' + name + ' sai định dạng: ' + e.message); }
        });
    }
    // destroyDetailMap: dọn bản đồ cũ trước khi vẽ cái mới (gỡ Leaflet, huỷ Mapael, xoá HTML).
    // detailSeq++ làm mọi phiên vẽ đang chờ tải dở trở nên 'lỗi thời': khi chúng xong sẽ so seq và tự bỏ (tránh vẽ đè lên bản đồ mới).
    function destroyDetailMap() {
        detailSeq++;
        if (detailMap) { detailMap.remove(); detailMap = null; }
        var mp = jQuery('#detailMapContainer').data('mapael');
        if (mp) mp.destroy();
        $('#detailMapContainer').innerHTML = '';
    }
    /** Bản đồ ghép nhiều đơn vị có 2 chế độ xem: Leaflet và Mapael (cần đủ file). */
    // Chỉ bản đồ ghép nhiều đơn vị và có đủ 2 file mới cho chọn qua lại giữa Leaflet và Mapael.
    function canChooseView(m) { return m.unitCount > 1 && m.files.geojson.exists && m.files.mapael.exists; }
    // renderDetailView: chọn chế độ xem hợp lệ (nếu chỉ có 1 loại file thì dùng loại đó) rồi gọi hàm vẽ tương ứng.
    function renderDetailView(m) {
        var view = canChooseView(m) ? detailView : (m.files.geojson.exists ? 'leaflet' : 'mapael');
        $('#detailViewBar').hidden = !canChooseView(m);
        $$('.view-tab').forEach(function (b) {
            var on = b.dataset.view === view;
            b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
        });
        if (view === 'mapael') renderMapaelMap(m); else renderDetailMap(m);
    }
    // loadMapScript: nạp file Mapael bằng cách tạo thẻ <script> động (file đó đăng ký bản đồ vào jQuery.mapael.maps khi chạy).
    // Xoá bản cũ trong jQuery.mapael.maps trước để không dùng nhầm dữ liệu cũ. Trả Promise: onload -> resolve, onerror -> reject.
    function loadMapScript(name, mtime) {
        return new Promise(function (resolve, reject) {
            if (jQuery.mapael && jQuery.mapael.maps) delete jQuery.mapael.maps[name];
            var s = document.createElement('script');
            s.src = S.layout.mapael.replace('{n}', name) + '?v=' + (mtime || Date.now());
            s.onload = function () { s.remove(); resolve(); };
            s.onerror = function () { s.remove(); reject(new Error('Không nạp được file Mapael của ' + name)); };
            document.head.appendChild(s);
        });
    }
    /** Vẽ bằng đúng file Mapael trong dự án với cấu hình giống mã sao chép (màu, chú thích từng xã/phường). */
    // renderMapaelMap: vẽ bằng thư viện Mapael từ file Mapael trong dự án (cùng cấu hình với mã nhúng).
    function renderMapaelMap(m) {
        destroyDetailMap();
        // Ghi nhớ số phiên: nếu trong lúc chờ tải mà người dùng đóng/đổi bản đồ thì seq !== detailSeq và ta thôi.
        var seq = detailSeq, box = $('#detailMapContainer');
        box.className = 'detail-mapael mapcontainer';
        if (!m.files.mapael.exists) { $('#detailMapNote').textContent = 'Thiếu file Mapael nên chưa vẽ được bản đồ.'; return; }
        $('#detailMapNote').textContent = 'Đang nạp file Mapael…';
        loadMapScript(m.name, m.files.mapael.mtime).then(function () {
            // Phiên vẽ này đã lỗi thời -> bỏ.
            if (seq !== detailSeq) return;
            // Mapael co theo chiều rộng: bản đồ dáng cao thì thu hẹp để cao không quá ~520px
            // Giới hạn chiều rộng để bản đồ dáng cao không vượt quá ~520px chiều cao.
            var maxW = m.width && m.height ? Math.round(520 * m.width / m.height) : 0;
            box.innerHTML = '<div class="map"' + (maxW ? ' style="max-width:' + maxW + 'px"' : '') + '></div>';
            var opts = mapaelOptions(m);
            // Gọi plugin Mapael (jQuery) để vẽ.
            jQuery(box).mapael(opts);
            if (opts.map.zoom) bindMapaelWheel(box);
            $('#detailMapNote').textContent = 'Vẽ bằng đúng file Mapael trong dự án, cùng cấu hình với mã sao chép - rê chuột để xem tên đơn vị' +
                (opts.map.zoom ? ', lăn chuột hoặc bấm +/− để zoom, kéo để di chuyển.' : '.');
        }).catch(function (e) { if (seq === detailSeq) $('#detailMapNote').textContent = 'Lỗi khi vẽ bằng Mapael: ' + e.message; });
    }
    // Chuyển chế độ xem Leaflet <-> Mapael.
    $('#detailViewTabs').addEventListener('click', function (e) {
        var b = e.target.closest('.view-tab'), m = S.maps.find(function (x) { return x.name === detailName; });
        if (!b || !m || b.dataset.view === detailView) return;
        detailView = b.dataset.view; renderDetailView(m);
    });
    // openDetail: mở cửa sổ chi tiết bản đồ (modal Bootstrap): đổ thông tin, danh sách đơn vị, trạng thái file, mã nhúng, rồi vẽ bản đồ.
    // Chỉ vẽ sau sự kiện 'shown.bs.modal' (modal đã hiện xong) vì Leaflet cần biết kích thước thật của khung chứa.
    function openDetail(name) {
        // Tìm bản đồ theo tên; không thấy thì thoát.
        var m = S.maps.find(function (x) { return x.name === name; }); if (!m) return;
        detailName = name;
        $('#detailTitle').textContent = m.name;
        $('#detailSub').textContent = m.unitCount + ' đơn vị · ' + fmt(m.points) + ' điểm · cập nhật ' + fmtDate(m.updatedAt) + (m.meta && m.meta.version ? ' · phiên bản ' + m.meta.version : '');
        $('#detailUnits').innerHTML = m.units.map(function (u, i) { return '<li><span class="swatch" style="background:' + PALETTE[i % PALETTE.length] + '"></span>' + esc(u) + '</li>'; }).join('');
        // Danh sách 3 file: biểu tượng có/thiếu, đường dẫn, dung lượng, nút sao chép đường dẫn (thuộc tính data-copy).
        $('#detailFiles').innerHTML = [['geojson', 'GeoJSON'], ['mapael', 'Mapael'], ['convert', 'ConvertToaDo']].map(function (a) {
            var f = m.files[a[0]];
            return '<li><i class="fa-solid ' + (f.exists ? 'fa-circle-check ok' : 'fa-circle-xmark bad') + '"></i><code>' + esc(f.path) + '</code>' +
                (f.exists ? '<small class="text-muted">' + fmtSize(f.size) + '</small><button type="button" data-copy="' + esc(f.path) + '" title="Sao chép đường dẫn"><i class="fa-regular fa-copy"></i></button>' +
                    '<a class="dl" href="' + fileUrl(m.name, a[0]) + '" download title="Tải file này"><i class="fa-solid fa-download"></i></a>' : '<small class="text-danger">thiếu</small>') + '</li>';
        }).join('');
        renderSnippet();
        $('#btnRegen').hidden = !(m.meta && m.meta.units && m.meta.units.length);
        // Nút 'Tải tất cả file (.zip)' ở chân cửa sổ chi tiết.
        $('#btnDownloadZip').href = zipUrl(m.name);
        $('#btnDownloadZip').hidden = !(m.files.geojson.exists || m.files.mapael.exists);
        $('#detailMapNote').textContent = '';
        destroyDetailMap();
        // Lần đầu mới tạo đối tượng modal; khi đóng (hidden.bs.modal) thì dọn bản đồ.
        if (!detailModal) {
            var el = $('#detailModal'); detailModal = new bootstrap.Modal(el);
            el.addEventListener('hidden.bs.modal', destroyDetailMap);
        }
        detailModal.show();
        // Hàm 'once' tự gỡ bộ lắng nghe sau lần chạy đầu (kỹ thuật chạy 1 lần).
        $('#detailModal').addEventListener('shown.bs.modal', function once() {
            $('#detailModal').removeEventListener('shown.bs.modal', once); renderDetailView(m);
        });
        // Nếu modal đã đang hiện sẵn thì vẽ ngay, không chờ sự kiện.
        if ($('#detailModal').classList.contains('show')) renderDetailView(m);
    }
    /**
     * Vẽ bản đồ bằng Leaflet giống bản đồ trang công khai (CMS.BanDoXa): nền bản đồ chỉ vẽ trong ranh giới (BoundaryCanvas),
     * viền phát sáng + viền vàng lúa quanh địa bàn; nhiều đơn vị thì có thêm ranh giới từng đơn vị, rê chuột để xem tên.
     */
    // renderDetailMap: vẽ bằng Leaflet. Các lớp từ dưới lên trên:
    //   1. Nền (OSM/vệ tinh) chỉ vẽ trong ranh giới - nhờ plugin BoundaryCanvas (file js/BoundaryCanvas.js)
    //   2. Viền phát sáng mờ (nét rất dày, mờ)   3. Viền vàng đậm   4. Lớp ranh giới từng đơn vị + chú thích khi rê chuột
    //   Cuối cùng: thu phóng vừa khít khu vực và giới hạn không kéo bản đồ đi quá xa.
    function renderDetailMap(m) {
        if (!m.files.geojson.exists) { $('#detailMapNote').textContent = 'Thiếu file GeoJSON nên chưa vẽ được bản đồ.'; return; }
        destroyDetailMap();
        $('#detailMapContainer').className = 'detail-leaflet';
        // Số phiên (xem destroyDetailMap) để bỏ qua kết quả nếu đã có phiên mới.
        var seq = detailSeq;
        $('#detailMapNote').textContent = 'Đang nạp ranh giới…';
        loadGeoJson(m.name, m.files.geojson.mtime).then(function (geo) {
            if (seq !== detailSeq) return;
            // L = đối tượng toàn cục của thư viện Leaflet. Tạo bản đồ trong khung #detailMapContainer.
            var map = detailMap = L.map($('#detailMapContainer'), { attributionControl: false, zoomSnap: 0.25, zoomDelta: 0.5, maxBoundsViscosity: 1 });
            // Hai lớp nền để người dùng đổi qua control.layers: bản đồ thường và vệ tinh.
            var nen = {
                'Bản đồ': L.TileLayer.boundaryCanvas(URL_DUONG, { boundary: geo, maxZoom: 19 }),
                'Vệ tinh': L.TileLayer.boundaryCanvas(URL_VE_TINH, { boundary: geo, maxZoom: 20, subdomains: '0123' })
            };
            nen['Bản đồ'].addTo(map);
            L.control.layers(nen, null, { position: 'topright' }).addTo(map);

            // Viền phát sáng + viền vàng lúa quanh địa bàn
            // Viền phát sáng: nét dày 14, độ mờ 25%, CSS blur.
            L.geoJSON(geo, { interactive: false, style: { color: '#f7c95a', weight: 14, opacity: .25, fill: false, className: 'ranh-gioi-sang' } }).addTo(map);
            // Viền vàng nét 3.5; giữ lại biến vien để lấy khung bao (getBounds) và đưa lên trên cùng.
            var vien = L.geoJSON(geo, { interactive: false, style: { color: '#f2b632', weight: 3.5, opacity: 1, fill: false, lineJoin: 'round', className: 'ranh-gioi-vien' } }).addTo(map);

            // Từng đơn vị: tô nhẹ khi rê chuột, chú thích tên (nhiều đơn vị thì có ranh giới nét đứt giữa các đơn vị)
            // nhieu: true nếu là FeatureCollection nhiều đơn vị (khi đó hiện đường nét đứt phân chia giữa các đơn vị).
            var nhieu = geo.type === 'FeatureCollection' && geo.features.length > 1, i = 0;
            // Lớp tương tác: tô nhẹ khi rê chuột (mouseover/mouseout đổi fillOpacity) và bindTooltip hiện tên đơn vị.
            L.geoJSON(geo, {
                style: function () {
                    return { color: '#f2b632', weight: nhieu ? 1.5 : 0, opacity: .9, dashArray: '5 4', fillColor: PALETTE[i++ % PALETTE.length], fillOpacity: 0 };
                },
                onEachFeature: function (f, layer) {
                    var ten = (f.properties && f.properties.Name) || '';
                    if (ten) layer.bindTooltip('<strong>' + esc(ten) + '</strong>', { sticky: true, direction: 'top', className: 'detail-tooltip' });
                    layer.on('mouseover', function () { layer.setStyle({ fillOpacity: .22 }); });
                    layer.on('mouseout', function () { layer.setStyle({ fillOpacity: 0 }); });
                }
            }).addTo(map);
            // Đưa viền vàng lên trên các lớp khác.
            vien.bringToFront();

            // gioiHan = khung bao của ranh giới; fitBounds = phóng vừa khít; setMinZoom/setMaxBounds = giới hạn thu nhỏ & kéo.
            var gioiHan = vien.getBounds(), le = L.point(24, 24);
            map.fitBounds(gioiHan, { padding: le });
            map.setMinZoom(Math.floor(map.getBoundsZoom(gioiHan, false, le.multiplyBy(2)) * 4) / 4 - 0.5);
            map.setMaxBounds(gioiHan.pad(0.3));
            $('#detailMapNote').textContent = 'Vẽ từ file GeoJSON trong dự án - rê chuột để xem tên đơn vị, đổi lớp nền ở góc phải.';
        }).catch(function (e) { if (seq === detailSeq) $('#detailMapNote').textContent = 'Lỗi khi vẽ bản đồ: ' + e.message; });
    }
    // Bấm nút sao chép đường dẫn (event delegation).
    $('#detailFiles').addEventListener('click', function (e) { var b = e.target.closest('[data-copy]'); if (b) copyText(b.dataset.copy, 'Đã sao chép đường dẫn.'); });
    // Chọn loại mã nhúng / sao chép mã nhúng.
    $('#snippetTabs').addEventListener('click', function (e) { var b = e.target.closest('.snippet-tab'); if (b) { snippetKind = b.dataset.kind; renderSnippet(); } });
    $('#btnCopySnippet').addEventListener('click', function () { copyText(snippetFor(detailName, snippetKind), 'Đã sao chép mã nhúng ' + (snippetKind === 'leaflet' ? 'Leaflet' : 'Mapael') + '.'); });
    // 'Tạo lại từ Vietbando': nạp lại đúng lựa chọn đã lưu trong meta của bản đồ vào form tạo mới
    // (chuyển tab, chọn lại tỉnh/đơn vị/level/tên) để người dùng bấm 'Lấy ranh giới' cập nhật dữ liệu.
    $('#btnRegen').addEventListener('click', function () {
        var m = S.maps.find(function (x) { return x.name === detailName; }); if (!m || !m.meta) return;
        detailModal.hide(); showTab('create'); showPreview('empty');
        // kind 'P' = đơn vị cấp tỉnh (bản đồ cả nước; bản cũ chưa lưu kind thì nhận ra qua provinceId = 0).
        S.selected = m.meta.units.map(function (u) { return { id: u.id, adminId: u.adminId, name: u.name, provinceId: u.provinceId, provinceName: u.provinceName, kind: u.kind || (u.provinceId === 0 ? 'P' : 'W') }; });
        S.nameTouched = true; $('#mapName').value = m.name;
        var p = S.units && S.units.provinces.find(function (x) { return x.id === S.selected[0].provinceId; });
        if (p) setProvince(p);
        if (m.meta.level) $('#levelSel').value = String(m.meta.level);
        onSelectionChange(); toast('Đã nạp lại lựa chọn của "' + m.name + '". Bấm "Lấy ranh giới" để cập nhật.');
    });

    // ================================================================= Danh sách đơn vị hành chính
    // loadUnits: tải data/vietbando-admin-units.json (file tĩnh do server.js phục vụ) -> điền combobox tỉnh.
    // Nếu đang chọn tỉnh thì cập nhật lại đối tượng tỉnh (dữ liệu có thể vừa được làm mới).
    function loadUnits() {
        return fetch('/data/vietbando-admin-units.json', { cache: 'no-store' }).then(function (r) {
            if (!r.ok) throw new Error('Thiếu data/vietbando-admin-units.json - bấm "Cập nhật danh sách đơn vị".'); return r.json();
        }).then(function (d) {
            S.units = d; cbProvince.setItems(provinceItems());
            $('#unitsMeta').textContent = d.provinceCount + ' tỉnh/thành · ' + fmt(d.communeCount) + ' xã/phường · dữ liệu ngày ' + d.capturedAt;
            if (S.province) { var p = d.provinces.find(function (x) { return x.id === S.province.id; }); if (p) S.province = p; }
            syncCommuneBox(); syncCountryBtn();
        }).catch(function (e) { $('#unitsMeta').textContent = e.message; });
    }
    // Nút 'Cập nhật danh sách đơn vị từ Vietbando': POST /api/units/refresh (server gọi Vietbando ~35 lần nên khá lâu) rồi tải lại danh sách. this = nút bị bấm.
    $('#btnRefreshUnits').addEventListener('click', function () {
        var b = this; b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Đang tải từ Vietbando (35 yêu cầu)…';
        api.post('/api/units/refresh').then(function (r) {
            toast('Đã cập nhật: ' + r.provinceCount + ' tỉnh, ' + fmt(r.communeCount) + ' đơn vị' + (r.previousCommuneCount != null ? ' (trước: ' + fmt(r.previousCommuneCount) + ')' : '') + '.');
            return loadUnits();
        }).catch(function (e) { toast(e.message, 'err'); }).then(function () {
            b.disabled = false; b.innerHTML = '<i class="fa-solid fa-rotate"></i> Cập nhật danh sách đơn vị từ Vietbando';
        });
    });

    // ================================================================= Khởi động
    // setServer: hiện chấm trạng thái xanh/đỏ và biểu ngữ 'mất kết nối' tuỳ server.js có đang chạy không.
    function setServer(ok, text) {
        var s = $('#serverStatus'); s.className = 'server-status ' + (ok ? 'ok' : 'bad'); $('.txt', s).textContent = text;
        $('#offlineBanner').hidden = ok;
    }
    // init: KHỞI ĐỘNG. Gọi GET /api/health:
    //   thành công -> nhận S.layout (mẫu đường dẫn file) -> tải song song danh sách bản đồ và danh sách tỉnh/xã (Promise.all)
    //   thất bại (server.js chưa chạy) -> hiện trạng thái 'Chưa kết nối máy chủ'; nút 'Thử lại' gọi lại init.
    function init() {
        return api.get('/api/health').then(function (h) {
            S.layout = h.layout; setServer(true, 'Máy chủ sẵn sàng');
            $('#serverStatus').title = 'Thư mục dự án: ' + h.root + '\nNguồn: ' + h.vietbando + '\nNode ' + h.node;
            return Promise.all([loadMaps(), loadUnits()]);
        }).then(function () { validateName(); }).catch(function () {
            setServer(false, 'Chưa kết nối máy chủ'); renderList();
        });
    }
    $('#btnRetryServer').addEventListener('click', init);
    // Người dùng đổi #hash trên thanh địa chỉ (hoặc bấm Back) thì chuyển tab theo.
    window.addEventListener('hashchange', function () { showTab(location.hash.slice(1)); });
    // ---- BA DÒNG KHỞI ĐỘNG cuối cùng (chạy ngay khi file được nạp) ----
    // Mở đúng tab theo #hash của URL (mặc định 'list')
    showTab(location.hash.slice(1) || 'list');
    // Hiện sẵn danh sách 3 file với tên giữ chỗ
    renderFilePlan('{TenBanDo}');
    // Gọi server để lấy dữ liệu (bất đồng bộ - trang vẫn dùng được trong lúc chờ)
    init();
})();
