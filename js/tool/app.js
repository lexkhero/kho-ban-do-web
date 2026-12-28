/*!
 * app.js - Điều khiển giao diện "Kho bản đồ"
 *   Bản đồ có sẵn : quét thư mục dự án qua /api/maps, bấm tỉnh trên bản đồ hoặc chọn trong danh sách để xem
 *   Tạo bản đồ mới: chọn tỉnh -> xã/phường -> lấy ranh giới Vietbando -> sinh 3 file -> ghi vào dự án
 */
// ======================================================================
// HƯỚNG DẪN ĐỌC FILE NÀY
// ----------------------------------------------------------------------
// app.js chạy TRONG TRÌNH DUYỆT. Nó điều khiển trang index.html: bắt thao tác của người dùng, gọi server.js qua HTTP
// rồi hiện kết quả. Mọi việc ghi file / gọi Vietbando đều nhờ server.js (trình duyệt không làm được).
//
// CÁC FILE CÙNG LÀM GIAO DIỆN (thư mục js/tool):
//   stage.js        : sân khấu bản đồ (vẽ, bay, phóng to, chọn trên bản đồ). app.js chỉ ra lệnh, không tự vẽ.
//   geo-view.js     : đọc "bản hiển thị" nhẹ của bản đồ
//   geo-topology.js : tính bản hiển thị nhẹ (máy chủ và build-worker.js dùng chung)
//   build-worker.js : dựng nội dung 3 file trong luồng riêng để trang không bị khựng
//   embed-code.js   : sinh mã nhúng Mapael / Leaflet
//   map-builder.js  : đổi toạ độ ranh giới thành dữ liệu của 3 file
//
// CẤU TRÚC FILE:
//   1. Tiện ích         2. Trạng thái S        3. Kiểm form (báo lỗi tại từng ô)
//   4. Chuyển màn hình và địa chỉ (#list, #map/<Tên>, #map/<Tên>/<id xã>, #create)
//   5. Combobox         6. Chọn đơn vị         7. Tên bản đồ, độ chi tiết
//   8. Sân khấu bản đồ  9. Lấy ranh giới      10. Xem trước và ghi file
//  11. Danh sách       12. Chi tiết bản đồ    13. Danh sách đơn vị hành chính   14. Khởi động
//
// PHONG CÁCH CODE: ES5 (var, function, .then) cho đồng bộ với các file JS khác trong dự án.
// BẢN XEM TRÊN GITHUB PAGES dùng lại đúng file này: tools/build-pages.js đặt window.KHO_STATIC = true, khi đó chỉ xem và tải.
// ======================================================================
(function () {
    'use strict';

    var MB = window.MapBuilder;
    // STATIC: đang chạy trên GitHub Pages (không có máy chủ). ROOT: gốc đường dẫn file (Pages dùng đường dẫn tương đối).
    var STATIC = !!window.KHO_STATIC, ROOT = STATIC ? '' : '/';

    // ================================================================= 1. Tiện ích
    function $(s, r) { return (r || document).querySelector(s); }
    function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
    // esc: mã hoá ký tự HTML đặc biệt. BẮT BUỘC dùng khi chèn chữ vào chuỗi HTML để chống XSS.
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    function fmt(n) { return Number(n || 0).toLocaleString('vi-VN'); }
    function fmtSize(b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 0 }) + ' KB' : (b / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' MB'; }
    function fmtDate(ms, time) {
        if (!ms) return '-';
        var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); };
        return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + (time ? ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) : '');
    }
    // norm: chuẩn hoá để tìm không phân biệt dấu/hoa thường: 'Nghệ An' -> 'nghe an'.
    function norm(s) { return MB.boDau(s); }
    // clean: bỏ ký tự điều khiển và khoảng trắng thừa trong ô tìm kiếm.
    function clean(s) { return String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); }
    function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }
    function icon(n, cls) { return '<i class="' + (cls || 'fa-solid') + ' fa-' + n + '" aria-hidden="true"></i>'; }
    // mark: tô nền đoạn khớp với từ khoá (so trên chuỗi đã bỏ dấu, cắt trên chuỗi gốc theo cùng vị trí).
    function mark(text, q) {
        var i = q ? norm(text).indexOf(q) : -1; if (i < 0) return esc(text);
        return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
    }
    // PHONE: bố cục điện thoại (bản đồ ở trên, bảng trượt lên). Phải khớp với mục 12 trong css/tool.css.
    var PHONE = window.matchMedia('(max-width: 860px) and (max-aspect-ratio: 3/2)');

    // toast: thông báo ngắn ở cuối màn hình, tự biến mất (lỗi hiện lâu hơn).
    function toast(msg, type) {
        var n = document.createElement('div');
        n.className = 'toast-x ' + (type || 'ok');
        n.innerHTML = icon(type === 'err' ? 'circle-exclamation' : 'circle-check') + '<div>' + esc(msg) + '</div>';
        $('#toasts').appendChild(n);
        setTimeout(function () { n.classList.add('out'); setTimeout(function () { n.remove(); }, 240); }, type === 'err' ? 6500 : 3200);
    }
    // copyText: sao chép vào clipboard; trình duyệt chặn API mới thì dùng cách cũ (ô textarea ẩn).
    function copyText(text, okMsg) {
        function done() { toast(okMsg || 'Đã sao chép.'); }
        function fallback() {
            var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); done(); } catch (e) { toast('Trình duyệt không cho sao chép. Hãy bôi đen rồi bấm Ctrl + C.', 'err'); }
            ta.remove();
        }
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    }
    function download(name, text) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/javascript;charset=utf-8' }));
        a.download = name; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
    // api: gọi server.js. post luôn gắn header 'X-Tool: 1' (máy chủ từ chối nếu thiếu, chống trang web lạ gọi lén).
    var api = {
        get: function (url, signal) { return request(url, { cache: STATIC ? 'no-cache' : 'no-store', signal: signal }); },
        post: function (url, body, signal) { return request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tool': '1' }, body: JSON.stringify(body || {}), signal: signal }); }
    };
    function request(url, opt) {
        return fetch(url, opt).then(function (r) {
            return r.text().then(function (t) {
                var data = null; try { data = t ? JSON.parse(t) : null; } catch (e) { /* không phải JSON */ }
                if (!r.ok) { var err = new Error((data && data.error) || ('Máy chủ trả lỗi HTTP ' + r.status + '.')); err.status = r.status; err.data = data; throw err; }
                return data;
            });
        });
    }
    // loadScript: nạp thư viện khi thật sự cần (mỗi địa chỉ một lần).
    var scripts = {};
    function loadScript(src) {
        return scripts[src] = scripts[src] || new Promise(function (ok, no) {
            var s = document.createElement('script'); s.src = src; s.onload = function () { ok(); }; s.onerror = function () { delete scripts[src]; s.remove(); no(new Error('Không nạp được ' + src)); };
            document.head.appendChild(s);
        });
    }

    // ================================================================= 2. Trạng thái
    // S = trạng thái của cả trang, tập trung một chỗ. Muốn biết dữ liệu nào đang nằm đâu thì tìm ở đây.
    var S = {
        layout: null,           // mẫu đường dẫn 3 file, theo máy chủ
        units: null,            // danh sách tỉnh/xã của Vietbando
        maps: [],               // các bản đồ có sẵn
        scope: 'all',           // bộ lọc cấp hành chính của danh sách
        detail: null,           // bản đồ đang xem
        base: null,             // nền người dùng đã tự chọn (null = tự chọn theo bản đồ)
        selected: [],           // đơn vị đã chọn để tạo bản đồ [{id, adminId, name, provinceId, provinceName, kind}]
        province: null,
        nameTouched: false,
        pick: null,             // bản đồ tỉnh đang dùng để bấm chọn xã { pid, view, ids, layer }
        step: 'create',         // màn hình hiện tại của phần tạo mới: create | loading | preview | done
        fetched: null,          // kết quả lấy ranh giới { units, texts, stats, width, height, level, mapName, view }
        activeFile: 'geojson',
        templates: null
    };
    window.EmbedCode.use(S);

    // ================================================================= 3. Kiểm form: báo lỗi NGAY DƯỚI TỪNG Ô
    // Cùng cách làm với CMS.KiemForm: ô sai viền đỏ kèm lý do nằm sát ô đó, bấm gửi thì trỏ tới ô sai đầu tiên.
    //   Check.set('fName', 'err' | 'warn' | 'ok' | '', 'nội dung')   Check.clear('fName')
    var Check = {
        set: function (id, kind, text) {
            var f = $('#' + id), m = $('.field-msg', f), input = $('input, select', f);
            m.className = 'field-msg' + (kind ? ' ' + kind : ''); m.textContent = text || '';
            f.classList.toggle('bad', kind === 'err');
            if (input) { if (kind === 'err') input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
            return kind !== 'err';
        },
        clear: function (id) { this.set(id, '', ''); },
        // focus: đưa con trỏ tới ô sai đầu tiên và rung nhẹ để thấy ngay.
        focus: function (id) {
            var f = $('#' + id), input = $('input, select', f);
            f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
            // quiet: combobox nhận con trỏ nhưng chưa bung danh sách, để không che mất dòng báo lỗi ngay dưới ô.
            if (input) { input.dataset.quiet = '1'; input.focus({ preventScroll: true }); delete input.dataset.quiet; } f.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    };

    // ================================================================= 4. Chuyển màn hình và địa chỉ
    var ORDER = { list: 0, detail: 1, create: 1, loading: 2, preview: 3, done: 4 }, cur = null, scrolls = {};
    // showView: hiện một màn hình của bảng điều khiển, ẩn màn hình cũ. Đi tới thì trượt từ phải vào, quay lại thì trượt từ trái vào.
    function showView(name) {
        if (cur === name) return;
        var old = cur && $('#view-' + cur), now = $('#view-' + name), back = cur && ORDER[name] < ORDER[cur];
        if (old) { scrolls[cur] = PHONE.matches ? window.scrollY : old.scrollTop; old.hidden = true; }
        now.hidden = false; now.classList.remove('in-next', 'in-back');
        if (cur) { void now.offsetWidth; now.classList.add(back ? 'in-back' : 'in-next'); }
        cur = name; $('#app').dataset.view = name;
        pageTitle();
        // Danh sách mở lại đúng chỗ đang cuộn dở; màn hình khác bắt đầu từ đầu.
        var y = name === 'list' ? scrolls.list || 0 : 0;
        if (PHONE.matches) window.scrollTo(0, y); else now.scrollTop = y;
        var tab = name === 'list' || name === 'detail' ? 'list' : 'create';
        $$('#tabs .tab').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.tab === tab); });
        slideInk($('#tabs'));
    }
    function pageTitle() { document.title = (cur === 'detail' ? S.detail.info.title + ' - ' : cur === 'list' ? '' : 'Tạo bản đồ mới - ') + 'Kho bản đồ hành chính Việt Nam'; }
    // slideInk: vạch màu dưới tab trượt tới tab đang chọn.
    function slideInk(box) {
        var on = $('.tab[aria-selected="true"]', box), ink = $('.tabs-ink', box); if (!on || !on.offsetWidth) return;
        ink.style.setProperty('--x', on.offsetLeft + 'px'); ink.style.setProperty('--w', on.offsetWidth);
    }
    // Mũi tên trái/phải để chuyển tab bằng bàn phím.
    function arrowTabs(box) {
        box.addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            var t = $$('.tab', box).filter(function (b) { return b.offsetWidth; }), i = t.indexOf(document.activeElement); if (i < 0) return;
            e.preventDefault(); i = (i + (e.key === 'ArrowRight' ? 1 : t.length - 1)) % t.length; t[i].focus(); t[i].click();
        });
    }
    arrowTabs($('#tabs')); arrowTabs($('#detailTabs'));

    // Địa chỉ trang quyết định màn hình: gửi link #map/TinhNgheAn cho người khác là mở đúng bản đồ đó, nút Quay lại của trình duyệt cũng chạy đúng.
    function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
    function route() {
        if (!S.layout) return;
        var p = decodeURIComponent(location.hash.slice(1)).split('/');
        if (p[0] === 'map' && p[1]) return openMap(p[1], /^\d+$/.test(p[2] || '') ? +p[2] : null);
        if (p[0] === 'create' && !STATIC) return openCreate();
        openList();
    }
    window.addEventListener('hashchange', route);
    $('#tabs').addEventListener('click', function (e) { var b = e.target.closest('.tab'); if (b) go('#' + b.dataset.tab); });
    document.addEventListener('click', function (e) {
        var g = e.target.closest('[data-goto]'); if (g) go('#' + g.dataset.goto);
        if (e.target.closest('[data-back]')) go('#' + e.target.closest('[data-back]').dataset.back);
    });

    // Chế độ Ngày / Đêm. Màu mới loang ra từ nút bấm nếu trình duyệt hỗ trợ View Transitions.
    function paintTheme() {
        var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
        $('#themeText').textContent = dark ? 'Ngày' : 'Đêm'; $('#btnTheme i').className = 'fa-solid fa-' + (dark ? 'sun' : 'moon');
        $('#btnTheme').title = dark ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'; $('#btnTheme').setAttribute('aria-pressed', dark);
        $('meta[name="theme-color"]').content = dark ? '#0b2530' : '#ffffff';
    }
    $('#btnTheme').addEventListener('click', function () {
        var root = document.documentElement, next = root.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark', r = this.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        function apply() { root.setAttribute('data-bs-theme', next); paintTheme(); stage.theme(); stage.redraw(true); }
        try { localStorage.setItem('kbd.theme', next); } catch (e) { /* trình duyệt chặn lưu: vẫn đổi được, chỉ không nhớ */ }
        root.style.setProperty('--vt-x', x + 'px'); root.style.setProperty('--vt-y', y + 'px'); root.style.setProperty('--vt-r', Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 'px');
        if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply); else apply();
    });

    // ================================================================= 5. Combobox: ô chọn có tìm kiếm
    // new Combobox(khung, { placeholder, label, msgId, onSelect(item), onClear(), onStray(chữ), clearOnSelect })
    // Mỗi item: { label, sub, disabled, data }. Bàn phím: mũi tên để chọn, Enter để nhận, Esc để đóng.
    function Combobox(root, opt) {
        var self = this, items = [], shown = [], active = -1, id = root.id + 'List';
        root.innerHTML = '<input class="form-control" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '" aria-label="' + esc(opt.label) + '" aria-describedby="' + opt.msgId + '" maxlength="60" autocomplete="off" spellcheck="false">' +
            icon('chevron-down', 'cb-caret fa-solid') + '<ul class="cb-list" id="' + id + '" role="listbox" hidden></ul>';
        var input = $('input', root), list = $('ul', root);
        input.placeholder = opt.placeholder || '';
        function open() { list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
        function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; }
        function render() {
            var q = norm(clean(input.value));
            if (self.current && input.value === self.current.label) q = '';       // ô đang hiện mục đã chọn: mở ra thấy đủ danh sách
            shown = items.filter(function (it) { return !q || norm(it.label).indexOf(q) >= 0; }).slice(0, 300);
            if (!shown.length) { list.innerHTML = '<li class="cb-empty">Không có “' + esc(clean(input.value)) + '” trong danh sách.</li>'; return; }
            list.innerHTML = shown.map(function (it, i) {
                return '<li role="option" id="' + id + i + '" class="cb-item' + (it.disabled ? ' disabled' : '') + '" data-i="' + i + '" aria-disabled="' + !!it.disabled + '"><span>' + mark(it.label, q) + '</span>' + (it.sub ? '<span class="sub">' + esc(it.sub) + '</span>' : '') + '</li>';
            }).join('');
            setActive(shown.findIndex(function (it) { return !it.disabled; }));
        }
        function setActive(i) {
            var was = $('.cb-item.active', list); if (was) { was.classList.remove('active'); was.setAttribute('aria-selected', 'false'); }
            active = i; var n = i >= 0 && list.children[i];
            if (n) { n.classList.add('active'); n.setAttribute('aria-selected', 'true'); n.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', n.id); }
            if (opt.onActive) opt.onActive(n ? shown[i] : null);
        }
        function choose(it) {
            if (!it || it.disabled) return;
            if (opt.clearOnSelect) { input.value = ''; self.current = null; } else { self.current = it; input.value = it.label; }
            close(); if (opt.onSelect) opt.onSelect(it);
        }
        self.setItems = function (arr) { items = arr || []; if (!list.hidden) render(); };
        self.setValue = function (it) { self.current = it || null; input.value = it ? it.label : ''; };
        self.setDisabled = function (d, ph) { input.disabled = !!d; if (ph != null) input.placeholder = ph; if (d) close(); };
        self.focus = function () { input.focus({ preventScroll: true }); };
        input.addEventListener('focus', function () { input.select(); if (input.dataset.quiet) return; render(); open(); });
        input.addEventListener('click', function () { if (list.hidden) { render(); open(); } });
        input.addEventListener('input', function () { self.current = null; if (opt.onClear) opt.onClear(); render(); open(); });
        input.addEventListener('keydown', function (e) {
            if (e.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault(); if (list.hidden) { render(); open(); return; }
                var dir = e.key === 'ArrowDown' ? 1 : -1, i = active;
                do { i += dir; } while (i >= 0 && i < shown.length && shown[i].disabled);
                if (i >= 0 && i < shown.length) setActive(i);
            } else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && active >= 0) choose(shown[active]); }
            else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); close(); }
        });
        list.addEventListener('mousedown', function (e) { e.preventDefault(); });      // giữ con trỏ trong ô nhập khi bấm vào danh sách
        list.addEventListener('click', function (e) { var li = e.target.closest('.cb-item'); if (li) choose(shown[+li.dataset.i]); });
        list.addEventListener('mousemove', function (e) { var li = e.target.closest('.cb-item'); if (li && !li.classList.contains('disabled') && +li.dataset.i !== active) setActive(+li.dataset.i); });
        // Rời ô khi đang gõ dở: khớp đúng một mục (kể cả bỏ tiền tố Tỉnh, Thành phố, Xã, Phường) thì tự chọn, không khớp thì báo lỗi tại ô.
        input.addEventListener('blur', function () {
            close(); if (opt.onActive) opt.onActive(null);
            var text = clean(input.value); if (self.current) { input.value = self.current.label; return; } if (!text) { input.value = ''; return; }
            var q = norm(text), m = items.filter(function (it) { var n = norm(it.label); return !it.disabled && (n === q || n.replace(/^(tinh|thanh pho|xa|phuong|dac khu) /, '') === q); });
            if (m.length === 1) choose(m[0]); else if (opt.onStray) opt.onStray(text);
        });
    }
    var cbProvince = new Combobox($('#cbProvince'), {
        placeholder: 'Gõ để tìm, ví dụ: nghe an', label: 'Tỉnh, thành phố', msgId: 'msgProvince',
        onSelect: function (it) { setProvince(it.data); },
        onClear: function () { Check.clear('fProvince'); if (S.province) { S.province = null; syncCommuneBox(); syncPick(); } },
        onStray: function (t) { Check.set('fProvince', 'err', 'Không có tỉnh, thành phố “' + t + '”. Hãy chọn một mục trong gợi ý.'); }
    });
    var cbCommune = new Combobox($('#cbCommune'), {
        placeholder: 'Chọn tỉnh trước', label: 'Xã, phường', msgId: 'msgCommune', clearOnSelect: true,
        onSelect: function (it) { addUnit(it.data); setTimeout(function () { cbCommune.focus(); }, 0); },
        onClear: function () { Check.clear('fCommune'); },
        onStray: function (t) { Check.set('fCommune', 'err', 'Không có xã, phường “' + t + '” trong ' + (S.province ? shortProvince(S.province.name) : 'danh sách') + '.'); }
    });
    cbCommune.setDisabled(true);

    function provinceItems() { return (S.units ? S.units.provinces : []).map(function (p) { return { label: p.name, sub: fmt(p.communes.length) + ' đơn vị', data: p }; }); }
    function setProvince(p, quiet) {
        S.province = p; cbProvince.setValue({ label: p.name, data: p }); Check.clear('fProvince'); Check.clear('fCommune');
        syncCommuneBox(); syncPick(); if (!quiet && !PHONE.matches) cbCommune.focus();
    }
    function chosenIds() { var o = {}; S.selected.forEach(function (u) { o[u.id] = 1; }); return o; }
    function communeUnit(c, p) { return { id: c.id, adminId: c.adminId, name: c.name, provinceId: p.id, provinceName: p.name }; }
    // syncCommuneBox: nạp danh sách xã/phường của tỉnh đang chọn; xã đã chọn thì ghi 'đã chọn' và khoá lại.
    function syncCommuneBox() {
        syncBulkBar(); $$('.step')[0].classList.toggle('done', !!S.province || (S.selected[0] || {}).kind === 'P');
        if (!S.province) { cbCommune.setItems([]); cbCommune.setDisabled(true, 'Chọn tỉnh trước'); return; }
        var chosen = chosenIds();
        cbCommune.setItems(S.province.communes.map(function (c) { return { label: c.name, sub: chosen[c.id] ? 'đã chọn' : '', disabled: !!chosen[c.id], data: communeUnit(c, S.province) }; }));
        cbCommune.setDisabled(false, 'Tìm trong ' + fmt(S.province.communes.length) + ' xã, phường');
    }

    // ================================================================= 6. Chọn đơn vị
    // MANY_UNITS: nhiều hơn số này thì nhắc file sẽ lớn. MAX_CHIPS: số chip hiện ra trước khi gộp lại.
    var MANY_UNITS = 30, MAX_CHIPS = 24;
    function shortProvince(name) { return String(name || '').replace(/^(Tỉnh|Thành phố) /i, ''); }
    function syncBulkBar() {
        var p = S.province, chosen = chosenIds(), left = p ? p.communes.filter(function (c) { return !chosen[c.id]; }).length : 0, all = $('#btnSelectAll');
        $('#bulkBar').hidden = !p && S.selected.length < 2;
        all.hidden = !p; all.disabled = !left;
        if (p) all.innerHTML = icon('check-double') + (left ? ' Chọn ' + (left < p.communes.length ? fmt(left) + ' đơn vị còn lại' : 'cả ' + fmt(p.communes.length) + ' đơn vị') + ' của ' + esc(shortProvince(p.name)) : ' Đã chọn cả ' + esc(shortProvince(p.name)));
        $('#btnClearAll').hidden = S.selected.length < 2;
    }
    /** Đơn vị đã chọn đúng bằng toàn bộ xã/phường của một tỉnh thì trả về tỉnh đó (để đặt tên mặc định). */
    function wholeProvince() {
        if (!S.selected.length || !S.units) return null;
        var pid = S.selected[0].provinceId;
        if (S.selected.some(function (u) { return u.provinceId !== pid; })) return null;
        var p = S.units.provinces.find(function (x) { return x.id === pid; });
        return p && p.communes.length === S.selected.length ? p : null;
    }
    $('#btnSelectAll').addEventListener('click', function () {
        var p = S.province; if (!p) return;
        if (S.selected.length && S.selected[0].kind === 'P') S.selected = [];
        var chosen = chosenIds();
        p.communes.forEach(function (c) { if (!chosen[c.id]) S.selected.push(communeUnit(c, p)); });
        onSelectionChange();
    });
    $('#btnClearAll').addEventListener('click', function () { S.selected = []; S.chipsExpanded = false; onSelectionChange(); });

    // Bản đồ cả nước: chọn toàn bộ tỉnh/thành (kind 'P' -> máy chủ lấy ranh giới cấp tỉnh), level 7 vì dữ liệu rất lớn.
    var COUNTRY_NAME = 'VietNam', COUNTRY_LEVEL = '7';
    function syncCountryBtn() { $('#btnCountry').disabled = !(S.units && S.units.provinces && S.units.provinces.length); }
    $('#btnCountry').addEventListener('click', function () {
        if (!S.units || !S.units.provinces.length) return;
        S.province = null; cbProvince.setValue(null); Check.clear('fProvince');
        S.selected = S.units.provinces.map(function (p) { return { id: p.id, adminId: p.adminId, name: p.name, provinceId: 0, provinceName: 'Việt Nam', kind: 'P' }; });
        S.chipsExpanded = false; S.nameTouched = true; $('#levelSel').value = COUNTRY_LEVEL; $('#mapName').value = COUNTRY_NAME;
        onSelectionChange();
    });

    function addUnit(u) {
        if (S.selected.length && S.selected[0].kind === 'P') { S.selected = []; S.nameTouched = false; }    // đang chọn cả nước mà bấm xã: chuyển sang chọn xã
        if (S.selected.some(function (x) { return x.id === u.id; })) return;
        S.selected.push(u); S.lastAdded = u.id; onSelectionChange();
    }
    function removeUnit(id) { S.selected = S.selected.filter(function (x) { return x.id !== id; }); onSelectionChange(); }
    // onSelectionChange: đồng bộ giao diện sau mỗi lần thêm/bỏ đơn vị: chip, ô xã, tên mặc định, cảnh báo, bản đồ bấm chọn.
    function onSelectionChange() {
        var n = S.selected.length, first = S.selected[0] || {}, mixed = S.selected.some(function (x) { return x.provinceId !== first.provinceId; });
        if (n <= MAX_CHIPS) S.chipsExpanded = false;
        $('#selectedChips').innerHTML = (S.chipsExpanded ? S.selected : S.selected.slice(0, MAX_CHIPS)).map(function (u) {
            return '<span class="chip' + (u.id === S.lastAdded ? ' new' : '') + '">' + esc(u.name) + (mixed ? ' <small>' + esc(shortProvince(u.provinceName)) + '</small>' : '') + '<button type="button" data-rm="' + u.id + '" aria-label="Bỏ ' + esc(u.name) + '">' + icon('xmark') + '</button></span>';
        }).join('') + (n > MAX_CHIPS ? '<button type="button" class="chips-more" data-more="1">' + (S.chipsExpanded ? 'Thu gọn' : 'Xem thêm ' + fmt(n - MAX_CHIPS) + ' đơn vị') + '</button>' : '');
        S.lastAdded = null; syncCommuneBox();
        // Tên mặc định: 1 đơn vị -> tên đơn vị; chọn trọn tỉnh -> tên tỉnh; nhóm xã -> để trống cho người dùng đặt.
        if (!S.nameTouched) {
            var whole = wholeProvince();
            $('#mapName').value = n === 1 ? MB.pascal(first.name) : whole ? MB.pascal(whole.name) : '';
            $('#mapName').placeholder = n > 1 ? 'Đặt tên cho nhóm, ví dụ: TpVinh' : 'Ví dụ: XaNghiaHung';
        }
        $$('.step')[1].classList.toggle('done', n > 0);
        if (n) Check.clear('fCommune');
        syncLevelMsg(); validateName(); S.fetched = null; syncPick();
    }
    $('#selectedChips').addEventListener('click', function (e) {
        if (e.target.closest('[data-more]')) { S.chipsExpanded = !S.chipsExpanded; onSelectionChange(); return; }
        var b = e.target.closest('[data-rm]'); if (b) removeUnit(+b.dataset.rm);
    });

    // ================================================================= 7. Tên bản đồ, độ chi tiết, danh sách file sẽ ghi
    function findMap(name) { return S.maps.find(function (m) { return m.name.toLowerCase() === (name || '').toLowerCase(); }); }
    // validateName: kiểm tên bản đồ. strict = true khi bấm nút (ô trống cũng là lỗi); lúc đang nhập thì ô trống chưa báo gì.
    function validateName(strict) {
        var v = $('#mapName').value, ok = true;
        if (!v) ok = strict ? Check.set('fName', 'err', 'Nhập tên bản đồ.') : Check.set('fName', '', '');
        else if (!MB.isValidMapName(v)) ok = Check.set('fName', 'err', 'Tên cần ít nhất 2 ký tự.');
        else if (findMap(v)) Check.set('fName', 'warn', 'Kho đã có bản đồ này. Tạo mới sẽ ghi đè, bản cũ được giữ trong data/backup.');
        else Check.set('fName', 'ok', 'Tên dùng được.');
        renderFilePlan(v || '{TenBanDo}');
        $$('.step')[2].classList.toggle('done', ok && !!v);
        return ok && !!v;
    }
    // Ràng buộc ngay lúc gõ: bỏ dấu tiếng Việt, khoảng trắng và mọi ký tự không dùng được trong tên file.
    $('#mapName').addEventListener('input', function (e) {
        if (e.isComposing) return;
        // Gõ "nhom xa" thì khoảng trắng bị bỏ và chữ kế tiếp tự viết hoa: "nhomXa".
        var caret = this.selectionStart, raw = this.value;
        if (this.dataset.up && caret) raw = raw.slice(0, caret - 1) + raw.charAt(caret - 1).toUpperCase() + raw.slice(caret);
        if (/\s$/.test(raw.slice(0, caret))) this.dataset.up = '1'; else delete this.dataset.up;
        var v = MB.boDau(raw.replace(/\s+(\S)/g, function (a, c) { return c.toUpperCase(); }), true).replace(/[^A-Za-z0-9_]/g, '').replace(/^[^A-Za-z]+/, ''), at = caret - (raw.length - v.length);
        S.nameTouched = !!v; raw = this.value;
        if (v !== raw) { this.value = v; this.setSelectionRange(Math.max(0, at), Math.max(0, at)); }
        validateName();
        if (v !== raw && !findMap(v)) Check.set('fName', 'warn', 'Tên file chỉ nhận chữ không dấu, số và gạch dưới, bắt đầu bằng chữ cái. Ký tự khác đã được bỏ.');
    });
    $('#mapName').addEventListener('compositionend', function () { this.dispatchEvent(new Event('input')); });
    $('#mapName').addEventListener('blur', function () { validateName(); });
    function syncLevelMsg() {
        var n = S.selected.length, level = +$('#levelSel').value, p = n && S.selected[0].kind === 'P';
        if (p && level > 9) Check.set('fLevel', 'warn', 'Cả nước ở level ' + level + ' cho file rất lớn, có thể vượt giới hạn 64 MB. Nên dùng level 7.');
        else if (n > MANY_UNITS && level > 12) Check.set('fLevel', 'warn', fmt(n) + ' đơn vị ở level ' + level + ': file có thể tới vài chục MB và lấy lâu hơn.');
        else Check.clear('fLevel');
    }
    $('#levelSel').addEventListener('change', syncLevelMsg);
    function renderFilePlan(n) {
        var L = S.layout || { geojson: 'js/data-map/{n}.js', convert: 'js/data-map/ConvertToaDo_{n}.js', mapael: 'lib/jQuery-Mapael-2.2.0/js/maps/{n}.js' }, ex = findMap(n);
        $('#filePlan').innerHTML = ['geojson', 'convert', 'mapael'].map(function (k) {
            return '<div class="row-f"><code>' + esc(L[k].replace('{n}', n)) + '</code>' + (ex && ex.files[k] && ex.files[k].exists ? '<em>sẽ ghi đè</em>' : '') + '</div>';
        }).join('');
    }
    // checkForm: kiểm cả form khi bấm nút, báo lỗi tại TỪNG ô rồi trỏ tới ô sai đầu tiên.
    function checkForm() {
        var bad = [];
        if (!S.selected.length) {
            if (!S.province) { Check.set('fProvince', 'err', S.units ? 'Chọn tỉnh, thành phố hoặc bấm vào bản đồ.' : 'Chưa tải được danh sách tỉnh. Bấm "Cập nhật danh sách đơn vị" ở cuối bảng.'); bad.push('fProvince'); }
            Check.set('fCommune', 'err', 'Chọn ít nhất một xã, phường.'); bad.push('fCommune');
        }
        if (!validateName(true)) bad.push('fName');
        if (bad.length) Check.focus(bad[0]);
        return !bad.length;
    }

    // ================================================================= 8. Sân khấu bản đồ
    var stage = new window.BanDoStage($('#stage'), {
        onHover: hoverStage, onClick: clickStage,
        onEmpty: function () { if (cur === 'detail') { markUnit(-1); stage.focusUnit(null); } }
    });
    // atlas: bản đồ cả nước dùng để duyệt kho. ids[i] = id tỉnh của vùng thứ i, at[id] = ngược lại.
    var atlas = { ids: [], at: {}, ready: null };
    function provinceMap(pid) { return S.maps.find(function (m) { return m.info.kind === 'province' && m.info.pid === pid; }); }
    function bounds(b) { return L.latLngBounds([b[1], b[0]], [b[3], b[2]]); }
    // note: dòng hướng dẫn nổi trên bản đồ. html đã được esc ở nơi gọi.
    function note(html) { var n = $('#stageNote'); if (n.dataset.h === (html || '')) return; n.dataset.h = html || ''; n.hidden = !html; if (html) { n.innerHTML = html; n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; } }
    // syncPad: phần bản đồ bị che (điện thoại: thanh trên và bảng dưới) để khi bay tới đâu thì hình nằm giữa phần còn thấy.
    function syncPad() {
        // Chừa thêm chỗ cho dòng hướng dẫn nổi ở mép trên (tạo mới) và thanh chọn nền ở mép dưới (chi tiết), để hai thanh này không che bản đồ.
        if (PHONE.matches) stage.setPad({ t: $('.top').offsetHeight + (cur === 'create' ? 44 : 0), b: Math.max(0, $('#stage').offsetHeight - $('#panel').offsetTop) + (cur === 'detail' ? 44 : 0) });
        // Điện thoại cầm ngang: bản đồ thấp nên thanh chọn nền ở trên và nút thu phóng bên phải chiếm chỗ đáng kể, cũng chừa ra.
        else { var thap = $('#stage').offsetHeight < 480; stage.setPad({ t: thap && cur !== 'list' ? 54 : 14, r: thap ? 48 : 0 }); }
    }
    // loadView: nạp bản hiển thị nhẹ của một bản đồ, nhớ vài bản gần nhất.
    var geo = {}, geoKeys = [];
    function viewUrl(m, lod) { return '/api/maps/' + encodeURIComponent(m.name) + '/view/' + lod + (m.view ? '?v=' + encodeURIComponent(m.view.stamp) : ''); }
    function loadView(m, lod) {
        var k = m.name + '|' + lod + '|' + Math.round(m.files.geojson.mtime || 0);
        if (!geo[k]) {
            geoKeys.push(k); if (geoKeys.length > 14) delete geo[geoKeys.shift()];
            geo[k] = fetch(viewUrl(m, lod)).then(function (r) { if (!r.ok) return r.json().catch(function () { return {}; }).then(function (d) { throw new Error(d.error || 'Không đọc được bản đồ ' + m.name + ' (HTTP ' + r.status + ').'); }); return r.json(); }).then(window.GeoView.parse);
            geo[k].catch(function () { delete geo[k]; });
        }
        return geo[k];
    }
    // afterFlight: chạy việc nặng khi camera đã dừng, để lúc bay không bị khựng.
    function afterFlight(fn) { var done = false, el = $('#stage'); function run() { if (done) return; done = true; el.removeEventListener('stage:settle', run); setTimeout(fn, 60); } el.addEventListener('stage:settle', run); setTimeout(run, 1900); }

    // loadAtlas: đưa bản đồ cả nước lên sân khấu (một lần, hoặc khi file VietNam đổi).
    function loadAtlas() {
        var m = S.maps.find(function (x) { return x.info.kind === 'country' && x.files.geojson.exists; });
        if (!m) { atlas.ready = null; if (!STATIC && S.maps.length) note('Kho chưa có bản đồ cả nước nên chưa bấm chọn tỉnh trên bản đồ được. <button type="button" class="btn btn-sm btn-soft" data-make="country">' + icon('earth-asia') + ' Tạo bản đồ cả nước</button>'); return Promise.resolve(); }
        var key = m.name + Math.round(m.files.geojson.mtime);
        if (atlas.ready === key) { stage.setMissing(missingProvinces()); return Promise.resolve(); }
        return loadView(m, 'fit').then(function (v) {
            atlas.ready = key; atlas.ids = unitIds(m, v); atlas.at = {}; atlas.ids.forEach(function (id, i) { if (id) atlas.at[id] = i; });
            stage.setCountry(v, missingProvinces());
        }).catch(function (e) { toast(e.message, 'err'); });
    }
    function missingProvinces() { var out = []; atlas.ids.forEach(function (id, i) { if (id && !provinceMap(id)) out.push(i); }); return out; }
    // unitIds: id đơn vị ứng với từng vùng trong bản hiển thị (file do tool tạo giữ đúng thứ tự meta.units; kiểm lại bằng tên).
    function unitIds(m, v) {
        var u = (m.meta && m.meta.units) || [], byName = {}; u.forEach(function (x) { byName[norm(x.name)] = x.id; });
        return v.units.map(function (x, i) { return u[i] && u[i].name === x.name ? u[i].id : byName[norm(x.name)] || null; });
    }
    document.addEventListener('click', function (e) { if (e.target.closest('[data-make="country"]')) { note(''); go('#create'); setTimeout(function () { $('#btnCountry').click(); }, 60); } });

    // ---- Rê chuột trên bản đồ: trả về nội dung chú thích (HTML), null = không có gì
    function hoverStage(h) {
        if (cur === 'list') rowOf(h && atlas.ids[h.i]);
        if (!h) { if (cur === 'preview') hoverRow(-1); return null; }
        var name = '<b>' + esc(h.unit.name) + '</b>', p, id;
        if (h.layer === stage.current()) {
            if (cur === 'create' && S.pick) { id = S.pick.ids[h.i]; return name + '<span>' + (!id ? 'Không còn trong danh sách đơn vị hiện tại' : chosenIds()[id] ? 'Đã chọn, bấm để bỏ' : 'Bấm để chọn') + '</span>'; }
            if (cur === 'preview') hoverRow(h.i);
            if (cur === 'detail') hoverUnit(h.i);
            return name;
        }
        p = provinceMap(atlas.ids[h.i]);
        if (cur === 'list') return name + '<span>' + (p ? esc(p.info.count) : 'Chưa có bản đồ trong kho' + (STATIC ? '' : ', bấm để tạo')) + '</span>';
        if (cur === 'create') return name + '<span>Bấm để chọn xã, phường</span>';
        return name;
    }
    function clickStage(h) {
        if (h.layer === stage.current()) {
            if (cur === 'create' && S.pick) {
                var id = S.pick.ids[h.i], c = id && S.province.communes.find(function (x) { return x.id === id; });
                if (!c) return toast('“' + h.unit.name + '” không còn trong danh sách đơn vị hiện tại.', 'err');
                var on = !chosenIds()[id]; stage.select(h.i, on, h.x, h.y);
                if (on) addUnit(communeUnit(c, S.province)); else removeUnit(id);
            } else if (cur === 'detail') { markUnit(h.i, true); stage.focusUnit(h.i); }
            return;
        }
        var pid = atlas.ids[h.i], m = provinceMap(pid), p = S.units && S.units.provinces.find(function (x) { return x.id === pid; });
        if (cur === 'list') {
            if (m) go('#map/' + m.name); else if (!STATIC && p) { go('#create'); setTimeout(function () { setProvince(p, true); }, 0); }
        } else if (cur === 'create' && p) {
            if (S.selected.length && S.selected[0].kind === 'P') { S.selected = []; S.nameTouched = false; $('#levelSel').value = '18'; onSelectionChange(); }
            setProvince(p, true);
        }
    }

    // syncPick: bản đồ để bấm chọn theo bước đang làm. Chưa chọn tỉnh -> cả nước; đã chọn tỉnh -> các xã của tỉnh đó.
    var pickSeq = 0;
    function syncPick() {
        if (cur !== 'create') return;
        var all = S.selected.length && S.selected[0].kind === 'P', p = S.province;
        if (all || !p) {
            pickSeq++; if (S.pick || stage.current()) { S.pick = null; stage.showCountry(); }
            stage.markCountry(all ? atlas.ids.map(function (x, i) { return i; }) : []);
            note(!stage.hasCountry() ? '' : all ? 'Đã chọn <b>cả nước</b>: ' + fmt(S.selected.length) + ' tỉnh, thành phố.' : 'Bấm vào một <b>tỉnh</b> để chọn xã, phường.');
            return;
        }
        if (S.pick && S.pick.pid === p.id) return paintPick();
        var m = provinceMap(p.id), tk = ++pickSeq, at = atlas.at[p.id], cv = stage.countryView();
        if (!m || !m.files.geojson.exists) {
            S.pick = null; if (stage.current()) stage.showCountry(); stage.markCountry(at === undefined ? [] : [at]);
            if (at !== undefined) stage.fit(cv.latLngBounds(cv.units[at]));
            note('Kho chưa có bản đồ <b>' + esc(shortProvince(p.name)) + '</b> để bấm chọn. Hãy tìm xã, phường theo tên trong bảng.'); return;
        }
        stage.markCountry([]); if (at !== undefined && cv) stage.fit(m.view ? bounds(m.view.bbox) : cv.latLngBounds(cv.units[at]));
        loadView(m, 'fit').then(function (v) {
            if (tk !== pickSeq || cur !== 'create') return;
            var known = {}; p.communes.forEach(function (c) { known[c.id] = 1; });
            stage.setBase('mau'); stage.setFocus(at);
            S.pick = { pid: p.id, view: v, ids: unitIds(m, v).map(function (id) { return known[id] ? id : null; }), layer: stage.showMap(v, { stay: at !== undefined && !!cv }) };
            paintPick(); note('Bấm vào <b>xã, phường</b> để chọn hoặc bỏ chọn.');
        }).catch(function (e) { toast(e.message, 'err'); });
    }
    // paintPick: tô các xã đang chọn. Đổi ít thì cho màu loang từng xã, đổi hàng loạt thì tô ngay.
    function paintPick() {
        var ids = chosenIds(), have = S.pick.layer.sel, diff = [], want = [];
        S.pick.ids.forEach(function (id, i) { var on = !!(id && ids[id]); if (on) want.push(i); if (on !== !!have[i]) diff.push(i); });
        if (diff.length > 14) stage.setSelection(want); else diff.forEach(function (i) { stage.select(i, want.indexOf(i) >= 0, undefined, undefined, S.pick.layer); });
    }

    // Nền bản đồ, nút phóng to / thu nhỏ
    function paintBase(b) { $$('#baseTabs .seg-btn').forEach(function (x) { x.setAttribute('aria-pressed', x.dataset.base === b); }); $('.st-foot').classList.toggle('by-on', b === 'duong' || b === 'vetinh'); }
    function setBase(b) {
        paintBase(b);
        if (b === 'mapael') return showMapael(S.detail);
        hideMapael(); stage.setBase(b);
    }
    $('#baseTabs').addEventListener('click', function (e) { var b = e.target.closest('.seg-btn'); if (!b) return; if (b.dataset.base !== 'mapael') S.base = b.dataset.base; setBase(b.dataset.base); });
    $('#zoomBox').addEventListener('click', function (e) {
        var b = e.target.closest('[data-zoom]'); if (!b) return;
        if (b.dataset.zoom !== 'fit') return stage.zoomBy(b.dataset.zoom === 'in' ? 1 : -1);
        var l = stage.current(); if (l) { if (cur === 'detail') { markUnit(-1); stage.focusUnit(null); } stage.fit(l.view.latLngBounds(l.view.box)); } else stage.home();
    });

    // ================================================================= 9. Lấy ranh giới
    // loadTemplates: tải 3 file mẫu (js/tool/templates/*.tpl.js), chỉ tải một lần.
    function loadTemplates() {
        if (S.templates) return Promise.resolve(S.templates);
        var names = ['geojson', 'convert', 'mapael'];
        return Promise.all(names.map(function (n) {
            return fetch('/js/tool/templates/' + n + '.tpl.js', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('Không đọc được mẫu ' + n + '.tpl.js'); return r.text(); });
        })).then(function (arr) {
            var t = {}; names.forEach(function (n, i) { t[n] = arr[i].replace(/\r\n/g, '\n').replace(/^\uFEFF/, ''); });
            t.geojson = t.geojson.replace(/\n+$/, '');       // mẫu geojson có thể bị thêm dòng trống ở cuối
            return S.templates = t;
        });
    }
    // buildFiles: dựng nội dung 3 file trong luồng riêng (build-worker.js) để trang vẫn mượt dù file hàng chục MB.
    function buildFiles(mapName, units, T) {
        return new Promise(function (ok, no) {
            var w = new Worker('/js/tool/build-worker.js');
            w.onmessage = function (e) { w.terminate(); if (e.data.ok) ok(e.data); else no(new Error(e.data.error)); };
            w.onerror = function (e) { w.terminate(); no(new Error('Lỗi khi dựng file: ' + (e.message || 'không chạy được build-worker.js'))); };
            w.postMessage({ mapName: mapName, units: units.map(function (u) { return { name: u.name, polygons: u.polygons }; }), templates: T });
        });
    }
    // selectionBox: khung kinh vĩ độ của các đơn vị đã chọn, đoán trước từ bản đồ đang có để camera đứng sẵn đúng chỗ.
    function selectionBox(sel) {
        var b = null, v, at;
        function add(view, u) { var q = view.latLngBounds(u); b = b ? b.extend(q) : q; }
        if (sel[0].kind === 'P') return [101.8, 6.4, 118, 23.6];
        if (S.pick) sel.forEach(function (u) { at = S.pick.ids.indexOf(u.id); if (at >= 0) add(S.pick.view, S.pick.view.units[at]); });
        v = stage.countryView(); if (v) sel.forEach(function (u) { if (S.pick && S.pick.ids.indexOf(u.id) >= 0) return; at = atlas.at[u.provinceId]; if (at !== undefined) add(v, v.units[at]); });
        return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : [101.8, 6.4, 118, 23.6];
    }
    var job = null;       // lượt lấy ranh giới đang chạy (để bấm Dừng lại)
    $('#createForm').addEventListener('submit', function (e) { e.preventDefault(); if (checkForm()) fetchBoundaries(); });
    $('#btnStopFetch').addEventListener('click', function () { if (job) { job.stopped = true; job.abort.abort(); } });
    // fetchBoundaries: LUỒNG CHÍNH của việc tạo bản đồ.
    //   1. Gọi POST /api/boundary cho TỪNG đơn vị, tối đa 4 yêu cầu cùng lúc; xã nào về trước thì hiện lên bản đồ trước
    //   2. Đủ ranh giới -> dựng nội dung 3 file trong luồng riêng -> màn hình xem trước
    //   3. Lỗi hoặc bấm Dừng lại -> về form, lựa chọn vẫn còn nguyên
    function fetchBoundaries() {
        if (!S.layout) return toast('Chưa kết nối được máy chủ của tool.', 'err');
        var sel = S.selected.slice(), level = +$('#levelSel').value, mapName = $('#mapName').value, units = new Array(sel.length), next = 0, done = 0, failed = null;
        var me = job = { stopped: false, abort: new AbortController() }, tints = {};
        if (S.pick) S.pick.ids.forEach(function (id, i) { if (id) tints[id] = S.pick.view.units[i].tint; });
        var box = selectionBox(sel), layer;
        S.step = 'loading'; S.fetched = null; showView('loading'); note(''); $('#baseTabs').hidden = true;
        $('#loadingTotal').textContent = '/ ' + fmt(sel.length); progress(0, 'Đang chuẩn bị…');
        // Tỉnh đang chọn làm nền mờ (thấy các xã lân cận); lấy trọn cả tỉnh thì không cần nền.
        var around = S.pick && !wholeProvince() ? S.pick.view : null;
        stage.setFocus(S.pick ? atlas.at[S.pick.pid] : null);
        layer = stage.beginBuild(box, sel.length); stage.setParent(around); S.pick = null;
        function getOne(u, retry) {
            return api.post('/api/boundary', { id: u.id, level: level, type: u.kind === 'P' ? 'P' : 'W' }, me.abort.signal).catch(function (e) {
                // Lỗi do dữ liệu gửi (4xx) thì thôi; lỗi mạng hoặc máy chủ thì thử lại một lần.
                if (retry && !me.stopped && !(e.status >= 400 && e.status < 500)) return getOne(u, false);
                throw e;
            });
        }
        function worker() {
            if (failed || me.stopped || next >= sel.length) return Promise.resolve();
            var i = next++, u = sel[i];
            return getOne(u, true).then(function (r) {
                units[i] = { name: u.name, polygons: r.polygons, ref: u }; done++;
                stage.addBuilt(layer, i, u.name, tints[u.id] !== undefined ? tints[u.id] : i % 6, r.polygons);
                progress(done / sel.length, u.name, done); return worker();
            }, function (e) { if (!failed) { failed = e; if (!me.stopped) e.message = u.name + ': ' + e.message; } throw failed; });
        }
        loadTemplates().then(function (T) {
            var pool = []; for (var k = 0; k < Math.min(4, sel.length); k++) pool.push(worker());
            return Promise.all(pool).then(function () {
                if (me.stopped) throw new Error('stop');
                progress(1, 'Đang dựng nội dung file…', done); return buildFiles(mapName, units, T);
            });
        }).then(function (r) {
            if (me.stopped || job !== me) throw new Error('stop');
            r.units = units; r.level = level; r.mapName = mapName; r.view = window.GeoView.parse(r.view);
            S.fetched = r; S.step = 'preview'; job = null;
            renderPreview();
            if (cur === 'loading') { stage.showMap(r.view, { fit: r.view.latLngBounds(r.view.box) }); showView('preview'); $('#pvTitle').focus({ preventScroll: true }); }
        }).catch(function (e) {
            if (job !== me && !me.stopped) return;
            var stopped = me.stopped; job = null; S.step = 'create';
            if (cur === 'loading') backToForm();
            if (stopped) toast('Đã dừng. Lựa chọn của bạn vẫn còn nguyên.'); else toast(e.message, 'err');
        });
    }
    // backToForm: từ màn hình đang lấy / xem trước quay về form, lựa chọn vẫn còn nguyên.
    function backToForm() { S.step = 'create'; showView('create'); stage.setParent(null); syncPick(); }
    function progress(frac, text, done) {
        $('#loadingBar').style.transform = 'scaleX(' + frac + ')'; $('#loadingBarBox').setAttribute('aria-valuenow', Math.round(frac * 100));
        $('#loadingDone').textContent = fmt(done || 0); $('#loadingText').textContent = text;
    }

    // ================================================================= 10. Xem trước và ghi file
    var FILE_LABELS = { geojson: 'GeoJSON', convert: 'ConvertToaDo', mapael: 'Mapael' };
    function dab(tint) { return '<span class="dab" style="--c:var(--map-t' + (tint || 0) + ')"></span>'; }
    function facts(list) { return list.map(function (x) { return '<div><dt>' + x[0] + '</dt><dd>' + x[1] + '</dd></div>'; }).join(''); }
    function renderPreview() {
        var f = S.fetched, size = f.texts.geojson.length + f.texts.mapael.length + f.texts.convert.length, ex = findMap(f.mapName);
        $('#pvTitle').textContent = f.mapName;
        $('#pvStats').innerHTML = facts([['Đơn vị', fmt(f.units.length)], ['Số điểm', fmt(f.stats.points)], ['Dung lượng', 'khoảng ' + fmtSize(size)], ['Level', f.level]]);
        $('#pvUnits').innerHTML = '<thead><tr><th scope="col">Đơn vị</th><th scope="col">Số vòng</th><th scope="col">Số điểm</th></tr></thead><tbody>' +
            f.stats.units.map(function (u, i) { return '<tr data-i="' + i + '"><td>' + dab(f.view.units[i].tint) + esc(u.name) + '</td><td>' + fmt(u.rings) + '</td><td>' + fmt(u.points) + '</td></tr>'; }).join('') + '</tbody>';
        $('#fileTabBar').innerHTML = Object.keys(FILE_LABELS).map(function (k) { return '<button type="button" class="seg-btn" data-k="' + k + '">' + FILE_LABELS[k] + '</button>'; }).join('');
        setActiveFile(S.activeFile || 'geojson');
        // Bản đồ đã có trong kho: phải tích ô "Ghi đè" mới ghi được.
        $('#fOverwrite').hidden = !ex; $('#chkOverwrite').checked = false; Check.clear('fOverwrite');
        $('#overwriteText').textContent = 'Ghi đè bản đồ “' + f.mapName + '” đã có. Bản cũ được giữ trong data/backup.';
        resetSave();
    }
    // Bảng đơn vị và bản đồ sáng theo nhau khi rê chuột.
    function hoverRow(i) { $$('#pvUnits tr.on').forEach(function (r) { r.classList.remove('on'); }); var r = i >= 0 && $('#pvUnits tr[data-i="' + i + '"]'); if (r) r.classList.add('on'); }
    $('#pvUnits').addEventListener('mouseover', function (e) { var r = e.target.closest('tr[data-i]'); if (r) stage.highlight(+r.dataset.i); });
    $('#pvUnits').addEventListener('mouseleave', function () { stage.highlight(null); });
    $('#pvUnits').addEventListener('click', function (e) { var r = e.target.closest('tr[data-i]'); if (r) stage.focusUnit(+r.dataset.i); });
    // setActiveFile: chỉ hiện 80 dòng đầu, mỗi dòng cắt 220 ký tự (file có thể hàng chục MB). Sao chép / Tải về vẫn đủ nội dung.
    function setActiveFile(k) {
        S.activeFile = k; $$('#fileTabBar .seg-btn').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.k === k); });
        var full = S.fetched.texts[k], head = full.slice(full.charCodeAt(0) === 0xFEFF ? 1 : 0, 60000).replace(/\r\n/g, '\n').split('\n'), cut = full.length > 60000 || head.length > 80;
        $('#filePath').textContent = S.layout[k].replace('{n}', S.fetched.mapName);
        $('#codeView').innerHTML = esc(head.slice(0, 80).map(function (l) { return l.length > 220 ? l.slice(0, 220) + ' …' : l; }).join('\n')) + (cut ? '\n<span class="more">… còn tiếp, cả file ' + fmtSize(full.length) + '. Bấm Sao chép hoặc Tải về để lấy đủ.</span>' : '');
        $('#codeView').scrollTop = 0;
    }
    $('#fileTabBar').addEventListener('click', function (e) { var b = e.target.closest('.seg-btn'); if (b) setActiveFile(b.dataset.k); });
    $('#btnCopyFile').addEventListener('click', function () { copyText(S.fetched.texts[S.activeFile].replace(/^\uFEFF/, ''), 'Đã sao chép nội dung file ' + FILE_LABELS[S.activeFile] + '.'); });
    $('#btnDownloadFile').addEventListener('click', function () { download(S.layout[S.activeFile].replace('{n}', S.fetched.mapName).split('/').pop(), S.fetched.texts[S.activeFile]); });
    $('#btnResetPreview').addEventListener('click', function () { S.fetched = null; backToForm(); });
    $('#chkOverwrite').addEventListener('change', function () { if (this.checked) Check.clear('fOverwrite'); });

    function resetSave() { var b = $('#btnSave'); b.disabled = false; b.innerHTML = icon('floppy-disk') + ' Tạo file và thêm vào kho'; }
    $('#btnSave').addEventListener('click', saveFiles);
    // saveFiles: gửi nội dung 3 file lên server.js để ghi vào dự án.
    function saveFiles() {
        var f = S.fetched, btn = $('#btnSave'), ow = $('#chkOverwrite').checked; if (!f) return;
        if (!$('#fOverwrite').hidden && !ow) { Check.set('fOverwrite', 'err', 'Tích vào ô này nếu muốn thay bản đồ cũ, hoặc quay lại để đổi tên.'); return Check.focus('fOverwrite'); }
        var total = f.texts.geojson.length + f.texts.convert.length + f.texts.mapael.length;
        if (total > 60 * 1024 * 1024) return toast('Ba file tổng cộng ' + fmtSize(total) + ', vượt giới hạn ghi 64 MB. Hãy quay lại chọn độ chi tiết thấp hơn.', 'err');
        btn.disabled = true; btn.innerHTML = icon('rotate', 'spin fa-solid') + ' Đang ghi file…';
        // meta: nguồn của bản đồ (id đơn vị, level, số điểm...) lưu vào data/maps-index.json để sau này tạo lại được.
        var meta = {
            source: 'vietbando', level: f.level, points: f.stats.points, width: f.width, height: f.height,
            units: f.units.map(function (u) { return { name: u.name, id: u.ref.id, adminId: u.ref.adminId, provinceId: u.ref.provinceId, provinceName: u.ref.provinceName, kind: u.ref.kind === 'P' ? 'P' : 'W' }; })
        };
        api.post('/api/save', { mapName: f.mapName, files: f.texts, meta: meta, overwrite: ow }).then(function (r) {
            return loadMaps().then(function () { showDone(r, f); });
        }).catch(function (e) { toast(e.message + (e.data && e.data.exists ? '\n' + e.data.exists.join('\n') : ''), 'err'); }).then(resetSave);
    }
    function showDone(r, f) {
        S.step = 'done'; S.fetched = null;
        $('#view-done').innerHTML = '<svg class="done-mark" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="27"/><path d="M18 31l9 9 16-19"/></svg>' +
            '<div class="d-head"><h2 tabindex="-1">Đã tạo ' + esc(f.mapName) + '</h2><p>Bản đồ đã nằm trong kho, dự án khác gọi API là lấy được.' + (r.backedUp ? ' Bản cũ được giữ ở <code>' + esc(r.backedUp) + '</code>.' : '') + '</p></div>' +
            '<div class="d-actions"><button type="button" class="btn btn-sm btn-act" data-goto="map/' + esc(f.mapName) + '">' + icon('map') + ' Xem bản đồ</button><button type="button" class="btn btn-sm btn-soft" id="doneNew">' + icon('plus') + ' Tạo bản đồ khác</button></div>' +
            '<ul class="written">' + r.written.map(function (w) { return '<li><code>' + esc(w.path) + '</code><small>' + fmtSize(w.size) + '</small></li>'; }).join('') + '</ul>';
        $('#doneNew').onclick = resetCreate;
        if (cur === 'preview') { showView('done'); $('#view-done h2').focus({ preventScroll: true }); }
    }
    function resetCreate() { S.selected = []; S.fetched = null; S.nameTouched = false; S.step = 'create'; $('#mapName').value = ''; $('#levelSel').value = '18'; showView('create'); stage.setParent(null); S.pick = null; onSelectionChange(); }
    function openCreate() {
        S.detail = null; hideMapael(); $('#baseTabs').hidden = true; note(''); stage.setParent(null); stage.setBase('mau'); paintBase('mau');
        showView(S.step); syncPad();
        if (S.step === 'create') { S.pick = null; if (!S.province && stage.current()) stage.showCountry(); validateName(); syncPick(); }
        else if (S.step === 'preview' && S.fetched) stage.showMap(S.fetched.view);
        else if (S.step === 'done') stage.showCountry();
    }

    // ================================================================= 11. Danh sách bản đồ
    // describe: đọc phạm vi của bản đồ ra tên dễ hiểu. 'TinhNgheAn' -> { title: 'Nghệ An', kind: 'province', count: '110 xã, 20 phường' }
    var KINDS = [['country', 'Cả nước'], ['province', 'Tỉnh, thành phố'], ['commune', 'Xã, phường'], ['group', 'Nhóm xã, phường']];
    function describe(m) {
        var u = (m.meta && m.meta.units) || [], sig = (m.meta && m.meta.scope && m.meta.scope.signature) || '', kind = sig.split(':')[0], pid = u.length ? u[0].provinceId : null, pv = u.length ? u[0].provinceName : '', provs = {};
        u.forEach(function (x) { provs[x.provinceName] = 1; });
        if (kind === 'provinces' || !KINDS.some(function (k) { return k[0] === kind; })) kind = u.length > 1 && u.every(function (x) { return x.provinceId === 0; }) ? 'country' : m.unitCount === 1 ? 'commune' : 'group';
        return {
            kind: kind, pid: kind === 'country' ? null : pid, count: countKinds(m.units),
            title: kind === 'country' ? 'Việt Nam' : kind === 'province' ? shortProvince(pv) : kind === 'commune' ? (m.units[0] || m.name) : m.name,
            place: kind === 'commune' || kind === 'group' ? Object.keys(provs).map(shortProvince).join(', ') : ''
        };
    }
    // countKinds: ['Xã A', 'Phường B', ...] -> '110 xã, 20 phường'
    function countKinds(names) {
        var c = {}, order = ['tỉnh', 'thành phố', 'xã', 'phường', 'đặc khu'];
        names.forEach(function (n) { var k = order.find(function (o) { return n.toLowerCase().indexOf(o + ' ') === 0; }) || 'đơn vị'; c[k] = (c[k] || 0) + 1; });
        return order.concat('đơn vị').filter(function (k) { return c[k]; }).map(function (k) { return fmt(c[k]) + ' ' + k; }).join(', ');
    }
    function zipUrl(name) { return STATIC ? 'download/' + encodeURIComponent(name) + '.zip' : '/api/v1/maps/' + encodeURIComponent(name) + '/download'; }
    function fileUrl(name, kind) { return STATIC ? S.layout[kind].replace('{n}', encodeURIComponent(name)) : '/api/v1/maps/' + encodeURIComponent(name) + '/files/' + kind; }
    function thumbSvg(t) { return '<svg class="thumb" viewBox="0 0 ' + t.box + ' ' + t.box + '" aria-hidden="true"><path d="' + t.d + '"/>' + (t.f ? '<rect x="' + t.f[0] + '" y="' + t.f[1] + '" width="' + t.f[2] + '" height="' + t.f[3] + '" rx="6"/><path class="far" d="' + t.i + '"/>' : '') + '</svg>'; }

    // matches: các bản đồ khớp từ khoá, kèm những xã khớp bên trong (hits). Khớp tên bản đồ xếp trước.
    function matches() {
        var q = norm(clean($('#mapSearch').value)), sort = $('#mapSort').value, out = [];
        S.maps.forEach(function (m) {
            if (S.scope !== 'all' && m.info.kind !== S.scope) return;
            if (!q) return out.push({ m: m, rank: 0, hits: [] });
            var top = m.find.indexOf(q) >= 0, hits = [];
            if (m.info.kind !== 'commune') m.keys.forEach(function (k, i) { if (k.indexOf(q) >= 0) hits.push(i); });
            if (top || hits.length || m.keys.some(function (k) { return k.indexOf(q) >= 0; })) out.push({ m: m, rank: top ? 0 : 1, hits: hits });
        });
        var lv = { country: 0, province: 1, commune: 2, group: 3 }, byName = function (a, b) { return a.m.info.title.localeCompare(b.m.info.title, 'vi'); };
        out.sort(function (a, b) {
            return a.rank - b.rank || (sort === 'recent' ? b.m.updatedAt - a.m.updatedAt : sort === 'units' ? b.m.unitCount - a.m.unitCount : sort === 'name' ? 0 : lv[a.m.info.kind] - lv[b.m.info.kind]) || byName(a, b);
        });
        return { q: q, list: out, grouped: sort === 'level' && !q && S.scope === 'all' };
    }
    function rowHtml(x, q) {
        var m = x.m, f = m.info, lack = ['geojson', 'mapael'].filter(function (k) { return !m.files[k].exists; }).map(function (k) { return FILE_LABELS[k]; }), one = m.unitCount === 1;
        var sub = lack.length ? '<span class="lack">' + icon('triangle-exclamation') + ' Thiếu file ' + lack.join(', ') + '</span>' : esc((f.place ? f.place + ', ' : '') + 'file ' + m.name);
        return '<article class="mrow" data-name="' + esc(m.name) + '" data-pid="' + (f.pid || '') + '"><a class="mrow-open" href="#map/' + esc(m.name) + '" aria-label="Xem bản đồ ' + esc(f.title) + '"></a>' +
            (m.view ? thumbSvg(m.view.thumb) : '<div class="thumb-wait" data-wait="' + esc(m.name) + '"></div>') +
            '<div><h3>' + mark(f.title, q) + '</h3><p>' + sub + '</p></div>' +
            '<div class="mrow-num"><b>' + fmt(one ? m.points : m.unitCount) + '</b>' + (one ? 'điểm' : f.kind === 'country' ? 'tỉnh, thành' : 'xã, phường') + '</div>' +
            '<div class="mrow-act">' +
            (m.files.geojson.exists || m.files.mapael.exists ? '<a class="btn btn-sm btn-soft keep" href="' + zipUrl(m.name) + '" download title="Tải các file của bản đồ ' + esc(f.title) + ' (.zip)">' + icon('download') + ' <span>Tải</span></a>' : '') +
            (m.files.geojson.exists && !STATIC ? '<a class="btn btn-sm btn-soft" href="/demo-3d.html?map=' + encodeURIComponent(m.name) + '" target="_blank" rel="noopener" title="Mở chế độ 3D ở tab mới">' + icon('cube') + ' <span>3D</span></a>' : '') + '</div>' +
            (q && x.hits.length ? '<div class="mrow-hits">' + x.hits.slice(0, 4).map(function (i) { return '<a class="hit" href="#map/' + esc(m.name) + '/' + ((m.meta && m.meta.units && m.meta.units[i] || {}).id || i) + '">' + icon('location-dot') + '<span>' + mark(m.units[i], q) + '</span></a>'; }).join('') + (x.hits.length > 4 ? '<a class="hit" href="#map/' + esc(m.name) + '">và ' + fmt(x.hits.length - 4) + ' đơn vị khác</a>' : '') + '</div>' : '') + '</article>';
    }
    function renderList() {
        var r = matches(), arr = r.list, empty = $('#mapEmpty'), last = null, q = clean($('#mapSearch').value);
        $('#mapCount').textContent = fmt(S.maps.length);
        $('#scopeTabs').innerHTML = [['all', 'Tất cả']].concat(KINDS).map(function (k) {
            var n = k[0] === 'all' ? S.maps.length : S.maps.filter(function (m) { return m.info.kind === k[0]; }).length;
            return n && (k[0] !== 'country' || n > 1) ? '<button type="button" class="seg-btn" data-scope="' + k[0] + '" aria-pressed="' + (S.scope === k[0]) + '">' + k[1].replace(' phố', '').replace(' xã, phường', '') + ' <small>' + fmt(n) + '</small></button>' : '';
        }).join('');
        $('#listCount').textContent = r.q ? (arr.length ? fmt(arr.length) + ' kết quả' : 'Không có kết quả') : fmt(arr.length) + ' bản đồ';
        $('#mapList').innerHTML = arr.map(function (x) {
            var h = ''; if (r.grouped && x.m.info.kind !== last) { last = x.m.info.kind; h = '<h2 class="mgroup">' + KINDS.find(function (k) { return k[0] === last; })[1] + '</h2>'; }
            return h + rowHtml(x, r.q);
        }).join('');
        empty.hidden = !!arr.length;
        if (!arr.length) empty.innerHTML = !S.maps.length ? '<h3>Kho chưa có bản đồ nào</h3><p>Lấy ranh giới một xã, một tỉnh hoặc cả nước từ Vietbando để bắt đầu.</p>' + (STATIC ? '' : '<button type="button" class="btn btn-sm btn-act" data-goto="create">' + icon('plus') + ' Tạo bản đồ mới</button>')
            : '<h3>Không tìm thấy “' + esc(q) + '”</h3><p>Thử bớt chữ, hoặc gõ không dấu.' + (STATIC ? '' : ' Nếu kho chưa có, bạn có thể tạo mới.') + '</p>' + (STATIC ? '' : '<button type="button" class="btn btn-sm btn-soft" data-goto="create">' + icon('plus') + ' Tạo bản đồ mới</button>');
        waitThumbs(); aim(r);
    }
    // waitThumbs: bản đồ chưa có hình thu nhỏ (lần đầu chạy, hoặc vừa kéo từ Git về) thì xin máy chủ tính, xong thì thay vào chỗ chờ.
    var seen = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { seen.unobserve(e.target); askThumb(e.target); } }); }, { rootMargin: '240px' }) : null;
    function waitThumbs() { if (seen) seen.disconnect(); $$('[data-wait]', $('#mapList')).forEach(function (n) { if (seen) seen.observe(n); else askThumb(n); }); }
    function askThumb(n) {
        var m = findMap(n.dataset.wait); if (!m || !m.files.geojson.exists) return;
        api.get(viewUrl(m, 'thumb')).then(function (t) { m.view = t; if (n.isConnected) n.outerHTML = thumbSvg(t.thumb); }).catch(function () { n.title = 'Không đọc được file GeoJSON của bản đồ này'; });
    }
    // aim: tìm kiếm thu hẹp còn vài tỉnh thì bản đồ sáng các tỉnh đó và bay tới; xoá từ khoá thì về cả nước.
    var aimed = false;
    var aimLater = debounce(function (list) {
        if (cur !== 'list' || !stage.hasCountry()) return;
        var v = stage.countryView(); stage.markCountry(list);
        if (list.length && list.length <= 6) { var b = v.latLngBounds(v.units[list[0]]); list.forEach(function (i) { b.extend(v.latLngBounds(v.units[i])); }); aimed = true; stage.fit(b, { maxZoom: 8 }); }
        else if (aimed) { aimed = false; stage.home(); }
    }, 320);
    function aim(r) { var set = {}; if (r.q) r.list.forEach(function (x) { var i = atlas.at[x.m.info.pid]; if (i !== undefined) set[i] = 1; }); aimLater(Object.keys(set).map(Number)); }
    // Dòng trong danh sách và tỉnh trên bản đồ sáng theo nhau.
    function rowOf(pid) { $$('.mrow.on').forEach(function (r) { r.classList.remove('on'); }); var r = pid && $('.mrow[data-pid="' + pid + '"]'); if (r) r.classList.add('on'); }
    $('#mapList').addEventListener('mouseover', function (e) { var r = e.target.closest('.mrow'); if (!r || cur !== 'list') return; var i = atlas.at[r.dataset.pid]; stage.highlight(i === undefined ? null : i); });
    $('#mapList').addEventListener('mouseleave', function () { stage.highlight(null); });
    $('#mapSearch').addEventListener('input', debounce(renderList, 90));
    $('#mapSearch').addEventListener('keydown', function (e) { if (e.key === 'Escape' && this.value) { e.preventDefault(); this.value = ''; renderList(); } if (e.key === 'Enter') { var f = $('#mapList .hit') || $('#mapList .mrow-open'); if (clean(this.value) && f) go(f.getAttribute('href')); } });
    $('#scopeTabs').addEventListener('click', function (e) { var b = e.target.closest('[data-scope]'); if (!b) return; S.scope = b.dataset.scope; renderList(); });
    $('#mapSort').addEventListener('change', function () { try { localStorage.setItem('kbd.sort', this.value); } catch (e) { /* bỏ qua */ } renderList(); });
    $('#btnReloadMaps').addEventListener('click', function () { var i = $('i', this); i.classList.add('spin'); loadMaps().then(function () { i.classList.remove('spin'); toast('Đã quét lại: ' + fmt(S.maps.length) + ' bản đồ.'); }); });
    // Phím "/" nhảy thẳng vào ô tìm kiếm.
    document.addEventListener('keydown', function (e) {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
        e.preventDefault(); if (cur !== 'list') go('#list'); setTimeout(function () { $('#mapSearch').focus(); }, 0);
    });
    function loadMaps() {
        return api.get('/api/maps').then(function (d) {
            S.maps = d.maps;
            S.maps.forEach(function (m) { m.info = describe(m); m.keys = m.units.map(norm); m.find = norm(m.info.title + ' ' + m.info.place + ' ' + m.name); });
            renderList(); validateName(); return loadAtlas();
        }).catch(function (e) { toast(e.message, 'err'); });
    }
    function openList() {
        S.detail = null; pickSeq++; S.pick = null; hideMapael(); $('#baseTabs').hidden = true; note(''); stage.setBase('mau'); paintBase('mau');
        showView('list'); syncPad(); stage.markCountry([]); rowOf(null);
        if (stage.current()) stage.showCountry(); else stage.setParent(null);
        if (clean($('#mapSearch').value)) aim(matches()); else if (!stage.hasCountry()) loadAtlas();
    }

    // ================================================================= 12. Chi tiết bản đồ
    var openSeq = 0, snippetKind = 'mapael', pane = 'units';
    var SNIPPET_DESC = {
        mapael: 'Dán nguyên khối vào trang dùng cùng thư viện và đường dẫn như dự án này. Mỗi xã, phường có màu, màu khi rê chuột và chú thích riêng.',
        leaflet: 'Dán nguyên khối vào trang dùng cùng thư viện và đường dẫn như dự án này. Nền bản đồ chỉ hiện trong ranh giới, viền vàng phát sáng.'
    };
    // openMap: mở một bản đồ. unitId: id xã (hoặc số thứ tự) cần phóng tới ngay, dùng cho kết quả tìm kiếm.
    function openMap(name, unitId) {
        var m = findMap(name);
        if (!m) { toast('Kho không có bản đồ “' + name + '”.', 'err'); history.replaceState(null, '', '#list'); return openList(); }
        if (S.detail === m && cur === 'detail') return unitId == null ? null : focusById(m, unitId);
        S.detail = m; pickSeq++; S.pick = null; note(''); renderDetail(m); showView('detail'); pageTitle(); syncPad();
        showOnStage(m, unitId);
        $('#detailTitle').focus({ preventScroll: true }); slideInk($('#detailTabs'));
    }
    function showOnStage(m, unitId) {
        var seq = ++openSeq, box = m.view && m.view.bbox;
        stage.setFocus(atlas.at[m.info.pid]);
        hideMapael(); $('#baseTabs').hidden = !m.files.geojson.exists; $('#baseMapael').hidden = !m.files.mapael.exists;
        if (!m.files.geojson.exists) { note('Thiếu file GeoJSON nên chưa vẽ được bản đồ này.'); if (m.files.mapael.exists) showMapael(m); return; }
        // Nhiều đơn vị thì mở nền Màu cho dễ phân biệt; một xã thì mở nền Bản đồ cho dễ nhận ra. Đã tự chọn thì giữ lựa chọn đó.
        var b = S.base || (m.unitCount > 1 ? 'mau' : 'duong'); stage.setBase(b); paintBase(b);
        if (box && unitId == null) stage.fit(bounds(box));        // biết trước khung thì bay ngay, dữ liệu nạp song song
        // Bản đồ xã: lấy bản đồ tỉnh trong kho làm nền mờ để thấy các xã lân cận.
        var pm = (m.info.kind === 'commune' || m.info.kind === 'group') && provinceMap(m.info.pid);
        if (pm && pm.files.geojson.exists) loadView(pm, 'fit').then(function (v) { if (seq === openSeq && S.detail === m) stage.setParent(v); }); else stage.setParent(null);
        loadView(m, 'fit').then(function (v) {
            if (seq !== openSeq || S.detail !== m) return;
            var layer = stage.showMap(v, { stay: !!box || unitId != null }); paintDabs(v);
            if (unitId != null) focusById(m, unitId, v);
            // Bản đủ điểm nạp sau khi bay xong, để phóng sâu vẫn thấy đúng từng khúc ranh.
            afterFlight(function () { if (S.detail === m) loadView(m, 'full').then(function (f) { if (seq === openSeq && S.detail === m) stage.upgrade(layer, f); }).catch(function () { /* mức fit vẫn xem được */ }); });
        }).catch(function (e) { if (seq === openSeq) note(esc(e.message)); });
    }
    function focusById(m, id, v) {
        var i = ((m.meta && m.meta.units) || []).findIndex(function (u) { return u.id === id; }); if (i < 0) i = id < m.unitCount ? id : -1;
        if (i < 0) return; setPane('units'); $('#unitSearch').value = ''; renderUnits(); markUnit(i, true); stage.focusUnit(i);
    }
    function renderDetail(m) {
        var f = m.info, meta = m.meta || {}, zip = ['geojson', 'convert', 'mapael'].reduce(function (a, k) { return a + (m.files[k].size || 0); }, 0);
        $('#detailTitle').textContent = f.title;
        $('#detailSub').textContent = (f.kind === 'commune' ? (f.place ? 'Thuộc ' + f.place + '. ' : '') : 'Gồm ' + f.count + (f.place ? ' của ' + f.place : '') + '. ') + 'Tên file: ' + m.name + '.';
        $('#detailFacts').innerHTML = facts([['Số điểm', fmt(m.points)], ['Độ chi tiết', meta.level ? 'level ' + esc(meta.level) : 'làm tay'], ['Phiên bản', esc(meta.version || 1)], ['Cập nhật', fmtDate(m.updatedAt)]]);
        $('#btnDownloadZip').href = zipUrl(m.name); $('#btnDownloadZip').hidden = !zip;
        $('#btnOpen3d').href = '/demo-3d.html?map=' + encodeURIComponent(m.name); $('#btnOpen3d').hidden = STATIC || !m.files.geojson.exists;
        $('#unitCount').textContent = fmt(m.unitCount); $('#unitSearch').value = ''; $('#unitFindBox').hidden = m.unitCount < 13;
        $('#detailFiles').innerHTML = [['geojson', 'cho Leaflet, API'], ['mapael', 'cho jQuery Mapael'], ['convert', 'mã chuyển đổi toạ độ']].map(function (a) {
            var x = m.files[a[0]];
            return '<li><span><b>' + FILE_LABELS[a[0]] + '</b><small' + (x.exists ? '>' + fmtSize(x.size) + ', ' + a[1] : ' class="miss">chưa có file') + '</small></span><code>' + esc(x.path) + '</code>' +
                (x.exists ? '<span class="f-act"><button type="button" class="btn btn-sm btn-ghost" data-copy="' + esc(x.path) + '" title="Sao chép đường dẫn" aria-label="Sao chép đường dẫn file ' + FILE_LABELS[a[0]] + '">' + icon('copy', 'fa-regular') + '</button><a class="btn btn-sm btn-ghost" href="' + fileUrl(m.name, a[0]) + '" download title="Tải file này" aria-label="Tải file ' + FILE_LABELS[a[0]] + '">' + icon('download') + '</a></span>' : '') + '</li>';
        }).join('');
        $('#btnRegen').hidden = STATIC || !(meta.units && meta.units.length);
        renderUnits(); renderSnippet(); setPane(pane === 'units' && m.unitCount === 1 ? 'files' : pane);
    }
    // Danh sách đơn vị: rê chuột thì sáng trên bản đồ, bấm thì bay tới.
    function renderUnits() {
        var m = S.detail, q = norm(clean($('#unitSearch').value)), v = stage.current() && stage.current().view;
        var li = m.units.map(function (n, i) { return q && m.keys[i].indexOf(q) < 0 ? '' : '<li data-i="' + i + '"><button type="button">' + dab(v && v.units.length === m.units.length && v.units[i] ? v.units[i].tint : 0) + '<span>' + mark(n, q) + '</span></button></li>'; }).join('');
        $('#detailUnits').innerHTML = li || '<li class="none">Bản đồ này không có “' + esc(clean($('#unitSearch').value)) + '”.</li>';
    }
    function paintDabs(v) { $$('#detailUnits li[data-i]').forEach(function (li) { var u = v.units[+li.dataset.i]; if (u) $('.dab', li).style.setProperty('--c', 'var(--map-t' + u.tint + ')'); }); }
    function markUnit(i, scroll) { $$('#detailUnits .on').forEach(function (n) { n.classList.remove('on'); }); var n = i >= 0 && $('#detailUnits li[data-i="' + i + '"]'); if (n) { n.classList.add('on'); if (scroll && !PHONE.matches) n.scrollIntoView({ block: 'nearest' }); } }
    function hoverUnit(i) { markUnit(i); }
    $('#unitSearch').addEventListener('input', debounce(renderUnits, 80));
    $('#detailUnits').addEventListener('mouseover', function (e) { var n = e.target.closest('li[data-i]'); if (n) stage.highlight(+n.dataset.i); });
    $('#detailUnits').addEventListener('mouseleave', function () { stage.highlight(null); });
    $('#detailUnits').addEventListener('click', function (e) { var n = e.target.closest('li[data-i]'); if (!n) return; markUnit(+n.dataset.i); stage.focusUnit(+n.dataset.i); if (PHONE.matches) window.scrollTo({ top: 0, behavior: 'smooth' }); });

    function setPane(name) {
        pane = name; $$('#detailTabs .tab').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.pane === name); });
        ['units', 'files', 'embed'].forEach(function (k) { $('#pane-' + k).hidden = k !== name; }); slideInk($('#detailTabs'));
    }
    $('#detailTabs').addEventListener('click', function (e) { var b = e.target.closest('.tab'); if (b) setPane(b.dataset.pane); });
    $('#detailFiles').addEventListener('click', function (e) { var b = e.target.closest('[data-copy]'); if (b) copyText(b.dataset.copy, 'Đã sao chép đường dẫn.'); });
    function renderSnippet() {
        $$('#snippetTabs .seg-btn').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.kind === snippetKind); });
        $('#snippetDesc').textContent = SNIPPET_DESC[snippetKind]; $('#detailSnippet').textContent = window.EmbedCode.code(S.detail.name, snippetKind); $('#detailSnippet').scrollTop = 0;
    }
    function copySnippet() { copyText(window.EmbedCode.code(S.detail.name, snippetKind), 'Đã sao chép mã nhúng ' + (snippetKind === 'leaflet' ? 'Leaflet' : 'Mapael') + '.'); }
    $('#snippetTabs').addEventListener('click', function (e) { var b = e.target.closest('.seg-btn'); if (b) { snippetKind = b.dataset.kind; renderSnippet(); } });
    $('#btnCopySnippet').addEventListener('click', copySnippet); $('#btnQuickSnippet').addEventListener('click', copySnippet);
    // Tạo lại từ Vietbando: nạp đúng lựa chọn đã lưu của bản đồ vào form tạo mới, người dùng chỉ việc bấm lấy ranh giới.
    $('#btnRegen').addEventListener('click', function () {
        var m = S.detail, u; if (!m || !m.meta) return; u = m.meta.units;
        S.selected = u.map(function (x) { return { id: x.id, adminId: x.adminId, name: x.name, provinceId: x.provinceId, provinceName: x.provinceName, kind: x.kind || (x.provinceId === 0 ? 'P' : 'W') }; });
        S.nameTouched = true; S.step = 'create'; S.fetched = null; $('#mapName').value = m.name; if (m.meta.level) $('#levelSel').value = String(m.meta.level);
        var p = S.units && S.units.provinces.find(function (x) { return x.id === u[0].provinceId; });
        S.province = p || null; cbProvince.setValue(p ? { label: p.name, data: p } : null);
        go('#create'); onSelectionChange(); toast('Đã nạp lại lựa chọn của ' + m.info.title + '. Bấm "Lấy ranh giới" để cập nhật.');
    });

    // ---- Xem bằng đúng file Mapael trong dự án (thư viện chỉ nạp khi cần)
    var mapaelSeq = 0;
    function hideMapael() {
        mapaelSeq++; if ($('#mapaelBox').hidden) return;
        var mp = window.jQuery && jQuery('#detailMapContainer').data('mapael'); if (mp) mp.destroy();
        $('#detailMapContainer').innerHTML = ''; $('#mapaelBox').hidden = true; $('#zoomBox').hidden = false; stage.redraw();
    }
    function showMapael(m) {
        hideMapael(); var seq = mapaelSeq, box = $('#detailMapContainer'), say = function (t) { $('#detailMapNote').textContent = t; }, lib = ROOT + 'lib/';
        paintBase('mapael'); $('#mapaelBox').hidden = false; $('#zoomBox').hidden = true;       // Mapael có nút phóng to riêng
        say('Đang nạp file Mapael (' + fmtSize(m.files.mapael.size) + ')…');
        loadScript(lib + 'jquery/dist/jquery.min.js').then(function () { return loadScript(lib + 'jQuery-Mapael-2.2.0/raphael.min.js'); }).then(function () { return loadScript(lib + 'jQuery-Mapael-2.2.0/js/jquery.mapael.js'); })
            .then(function () { if (jQuery.mapael.maps) delete jQuery.mapael.maps[m.name]; var src = ROOT + S.layout.mapael.replace('{n}', m.name) + '?v=' + Math.round(m.files.mapael.mtime); delete scripts[src]; return loadScript(src); })
            .then(function () {
                if (seq !== mapaelSeq) return;
                // Mapael co theo chiều rộng: thu hẹp khung để bản đồ dáng cao không tràn ra ngoài.
                var w = Math.min(box.clientWidth, Math.floor(box.clientHeight * m.width / m.height)); box.innerHTML = '<div class="map" style="max-width:' + w + 'px"></div>';
                var opt = window.EmbedCode.options(m); jQuery(box).mapael(opt); if (opt.map.zoom) window.EmbedCode.bindWheel(box);
                say('Vẽ bằng đúng file Mapael trong dự án, cùng cấu hình với mã nhúng.');
            }).catch(function (e) { if (seq === mapaelSeq) say('Không vẽ được bằng Mapael: ' + e.message); });
    }

    // ================================================================= 13. Danh sách đơn vị hành chính
    function loadUnits() {
        return fetch('/data/vietbando-admin-units.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('Chưa có danh sách tỉnh, xã. Bấm nút bên dưới để tải từ Vietbando.'); return r.json(); }).then(function (d) {
            S.units = d; cbProvince.setItems(provinceItems());
            $('#unitsMeta').textContent = fmt(d.provinceCount) + ' tỉnh, thành phố và ' + fmt(d.communeCount) + ' xã, phường, theo dữ liệu ngày ' + String(d.capturedAt).split('-').reverse().join('/') + '.';
            if (S.province) S.province = d.provinces.find(function (x) { return x.id === S.province.id; }) || S.province;
            syncCommuneBox(); syncCountryBtn();
        }).catch(function (e) { $('#unitsMeta').textContent = e.message; });
    }
    $('#btnRefreshUnits').addEventListener('click', function () {
        var b = this, html = b.innerHTML; b.disabled = true; b.innerHTML = icon('rotate', 'spin fa-solid') + ' Đang tải từ Vietbando…';
        api.post('/api/units/refresh').then(function (r) {
            toast('Đã cập nhật: ' + fmt(r.provinceCount) + ' tỉnh, ' + fmt(r.communeCount) + ' xã, phường' + (r.previousCommuneCount != null ? ' (trước đó ' + fmt(r.previousCommuneCount) + ')' : '') + '.'); return loadUnits();
        }).catch(function (e) { toast(e.message, 'err'); }).then(function () { b.disabled = false; b.innerHTML = html; });
    });

    // ================================================================= 14. Khởi động
    function setServer(ok, text) { var s = $('#serverStatus'); s.className = 'server ' + (ok ? 'ok' : 'bad'); $('.txt', s).textContent = text; $('#offlineBanner').hidden = ok; }
    function init() {
        return api.get('/api/health').then(function (h) {
            S.layout = h.layout;
            if (STATIC) { setServer(true, 'Cập nhật ' + h.built); return loadMaps(); }      // bản công khai: không tạo mới nên không cần danh sách đơn vị
            setServer(true, 'Máy chủ sẵn sàng');
            $('#serverStatus').title = 'Thư mục dự án: ' + h.root + '\nNguồn ranh giới: ' + h.vietbando + '\nNode ' + h.node;
            loadUnits(); return loadMaps();
        }).then(function () { route(); }, function () { S.layout = null; setServer(false, 'Mất kết nối máy chủ'); showView('list'); });
    }
    $('#btnRetryServer').addEventListener('click', init);
    // Điện thoại: thanh nắm ở đầu bảng để kéo bảng lên hết cỡ hoặc hạ xuống xem bản đồ.
    $('#btnGrip').addEventListener('click', function () { var up = window.scrollY < 40; window.scrollTo({ top: up ? $('#panel').getBoundingClientRect().top - $('.top').offsetHeight : 0, behavior: 'smooth' }); });
    PHONE.addEventListener('change', function () { syncPad(); slideInk($('#tabs')); slideInk($('#detailTabs')); });
    window.addEventListener('resize', debounce(function () { syncPad(); slideInk($('#tabs')); slideInk($('#detailTabs')); }, 120));
    try { var so = localStorage.getItem('kbd.sort'); if (so && $('#mapSort option[value="' + so.replace(/[^a-z]/g, '') + '"]')) $('#mapSort').value = so; } catch (e) { /* bỏ qua */ }
    paintTheme(); renderFilePlan('{TenBanDo}'); syncPad();
    // Phông chữ về sau thì đo lại nhãn trên bản đồ và vạch dưới tab.
    if (document.fonts && document.fonts.ready) Promise.all([document.fonts.load('700 12px "National Park"'), document.fonts.load('400 12px "National Park"')]).then(function () { stage.reflow(); slideInk($('#tabs')); slideInk($('#detailTabs')); });
    init();
})();
