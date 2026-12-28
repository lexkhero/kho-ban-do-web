/*!
 * stage.js - "Sân khấu bản đồ": MỘT bản đồ duy nhất dùng cho mọi màn hình của tool.
 *   Danh sách : bản đồ cả nước, bấm tỉnh nào thì bay liền mạch vào tỉnh đó.
 *   Chi tiết  : ranh giới của bản đồ đang xem, đổi nền Màu / Bản đồ / Vệ tinh.
 *   Tạo mới   : bấm thẳng lên bản đồ để chọn tỉnh, chọn xã; từng xã hiện ra khi lấy xong ranh giới.
 *
 * Phân công:
 *   Leaflet       : camera (kéo, phóng to, chụm hai ngón) và ô nền bản đồ / vệ tinh
 *   canvas .st-back  (dưới ô nền): mặt biển, lưới kinh vĩ tuyến, vân bờ biển, các tỉnh làm nền mờ
 *   canvas .st-front (trên ô nền): ranh giới đang xem, phần đang rê chuột / đang chọn, nhãn tên
 * Vẽ bằng canvas nên hàng trăm nghìn điểm vẫn mượt; chỉ vẽ lại khi có thay đổi (đứng yên thì không tốn CPU).
 *
 * Màu lấy từ biến CSS --map-* trong css/tool.css (đổi chế độ Ngày / Đêm thì gọi stage.theme()).
 */
(function (root) {
    'use strict';

    var REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Khung nhìn cả nước, tính cả quần đảo Hoàng Sa và Trường Sa.
    var VN = [[6.2, 101.6], [23.7, 118.2]];
    // Tên biển và hai quần đảo ghi trên bản đồ cả nước (vĩ độ, kinh độ). Quần đảo: lấy điểm cực bắc của cụm, tên đặt phía trên điểm đó.
    var PLACES = [
        { t: 'Quần đảo Hoàng Sa', s: 'Đà Nẵng', lat: 17.15, lng: 112.05 },
        { t: 'Quần đảo Trường Sa', s: 'Khánh Hòa', lat: 11.55, lng: 114.35 },
        { t: 'Biển Đông', lat: 14.35, lng: 112.9, sea: true }
    ];
    // Vùng được phép kéo bản đồ tới. Điện thoại có bảng che nửa dưới nên cần rộng hơn, nếu không Leaflet sẽ kéo ngược hình về giữa màn hình.
    var REACH = [[-3, 80], [33, 140]], REACH_PHONE = [[-45, 50], [62, 170]];
    var FONT = '"National Park", "Segoe UI", system-ui, sans-serif';
    // NGUỒN ẢNH NỀN: đổi nhà cung cấp thì chỉ sửa ở đây, mã nhúng (embed-code.js) lấy theo. Hai nguồn dưới đây hợp cho dùng thử và nội bộ;
    // đưa vào kinh doanh thì thay bằng dịch vụ có hợp đồng (xem mục "Khi đưa vào kinh doanh" trong README.md).
    var BASES = {
        duong: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', opt: { maxZoom: 19 }, by: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' },
        vetinh: { url: 'https://mt{s}.google.com/vt/lyrs=y&hl=vi&x={x}&y={y}&z={z}', opt: { maxZoom: 20, subdomains: '0123' }, by: '© Google' }
    };

    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
    function easeIO(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    // Bỏ tiền tố cấp hành chính cho nhãn trên bản đồ gọn lại.
    function shortName(n) { return String(n || '').replace(/^(Tỉnh|Thành phố|Xã|Phường|Đặc khu|Thị trấn)\s+/i, ''); }

    /**
     * Stage(el, opt): el = khung chứa. opt.onHover(unit|null), opt.onClick(unit), opt.onEmpty() báo sự kiện cho app.js.
     */
    function Stage(el, opt) {
        var self = this;
        el.insertAdjacentHTML('afterbegin', '<canvas class="st-canvas st-back" aria-hidden="true"></canvas><div class="st-map"></div><canvas class="st-canvas st-front" aria-hidden="true"></canvas><div class="st-tip" hidden></div>');
        var back = el.querySelector('.st-back'), front = el.querySelector('.st-front'), box = el.querySelector('.st-map'), tip = el.querySelector('.st-tip');
        var gb = back.getContext('2d'), gf = front.getContext('2d');
        var W = 0, H = 0, DPR = 1, C = {};

        var map = self.map = L.map(box, {
            zoomControl: false, attributionControl: false, zoomSnap: 0, zoomAnimation: false, markerZoomAnimation: false,
            scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, inertiaDeceleration: 2400, maxBoundsViscosity: .8,
            minZoom: 3, maxZoom: 19, keyboardPanDelta: 120
        });

        // ------------------------------------------------------------------ Trạng thái
        var country = null;          // lớp cả nước
        var main = null;             // lớp đang xem (một bản đồ) hoặc đang chọn xã hoặc đang dựng
        var leaving = null;          // lớp cũ đang mờ dần đi
        var parent = null;           // lớp tỉnh làm nền khi xem một xã
        var base = 'mau', tiles = null, tilesFor = null;
        var pad = { l: 0, t: 0, r: 0, b: 0 };
        var glow = null;             // ảnh dựng sẵn của vân bờ biển
        var moving = false, userMoved = false, target = null;

        function makeLayer(view, role) {
            return { view: view, role: role, alpha: 1, dim: 0, tint: 1, label: 1, hover: -1, hoverA: 0, last: -1, sel: {}, floods: [], labels: [], pickable: true };
        }

        // ------------------------------------------------------------------ Hoạt cảnh: danh sách giá trị đang chạy
        var tweens = [], raf = 0, dirty = 0;
        function tween(o, key, to, ms, ease, done) {
            tweens = tweens.filter(function (t) { return !(t.o === o && t.key === key); });
            if (!ms || REDUCE.matches) { o[key] = to; if (done) done(); return invalidate(); }
            tweens.push({ o: o, key: key, from: o[key], to: to, t0: performance.now(), ms: ms, ease: ease || easeOut, done: done });
            invalidate();
        }
        function invalidate() { dirty = 1; if (!raf) raf = requestAnimationFrame(tick); }
        function tick(now) {
            raf = 0;
            if (tweens.length) {
                var ended = [];
                tweens = tweens.filter(function (t) {
                    var k = clamp((now - t.t0) / t.ms, 0, 1);
                    t.o[t.key] = t.from + (t.to - t.from) * t.ease(k);
                    if (k >= 1) { ended.push(t); return false; }
                    return true;
                });
                ended.forEach(function (t) { if (t.done) t.done(); });
                dirty = 1;
            }
            if (dirty) draw();
            if (tweens.length && !raf) raf = requestAnimationFrame(tick);
        }

        // ------------------------------------------------------------------ Màu theo chế độ Ngày / Đêm
        self.theme = function () {
            var cs = getComputedStyle(document.documentElement);
            function v(n) { return cs.getPropertyValue('--map-' + n).trim(); }
            C = { sea: v('sea'), w: [v('w1'), v('w2'), v('w3'), v('w4')], t: [0, 1, 2, 3, 4, 5].map(function (i) { return v('t' + i); }), land: v('land'), inner: v('inner'), coast: v('coast'), label: v('label'), halo: v('halo'), water: v('water'), grid: v('grid'), tick: v('tick'), edge: v('edge'), pick: v('pick'), pickInk: v('pick-ink'), none: v('none'), lift: v('lift') };
            glow = null; invalidate();
        };

        // ------------------------------------------------------------------ Kích thước
        function resize() {
            var r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
            W = Math.round(r.width); H = Math.round(r.height);
            // Màn hình điện thoại có mật độ điểm ảnh rất cao: giới hạn 2 cho nhẹ máy, mắt thường không phân biệt được.
            DPR = Math.min(window.devicePixelRatio || 1, 2);
            [back, front].forEach(function (c) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); });
            map.invalidateSize({ pan: false });
            if (target && !userMoved) self.fit(target, { animate: false });
            draw();
        }
        new ResizeObserver(function () { requestAnimationFrame(resize); }).observe(el);

        // ------------------------------------------------------------------ Vẽ
        // place: đặt hệ toạ độ của canvas theo view; trả lại số pixel của một đơn vị.
        function place(g, v) {
            var k = v.scaleAt(map.getZoom()), o = map.getPixelOrigin(), p = map._getMapPanePos();
            var tx = v.ox * k - o.x + p.x, ty = v.oy * k - o.y + p.y;
            g.setTransform(k * DPR, 0, 0, k * DPR, tx * DPR, ty * DPR);
            return { k: k, tx: tx, ty: ty, x0: -tx / k, y0: -ty / k, x1: (W - tx) / k, y1: (H - ty) / k };
        }
        function seen(b, f, m) { return b.x1 + m >= f.x0 && b.x0 - m <= f.x1 && b.y1 + m >= f.y0 && b.y0 - m <= f.y1; }
        function screen(g) { g.setTransform(DPR, 0, 0, DPR, 0, 0); }
        function latLngXY(lat, lng) { return map.latLngToContainerPoint([lat, lng]); }

        // Có nên vẽ gộp không: thấy phần lớn bản đồ thì gộp; phóng sâu thì chỉ vẽ những xã trong màn hình.
        function whole(v, f) {
            var b = v.box, w = Math.min(b.x1, f.x1) - Math.max(b.x0, f.x0), h = Math.min(b.y1, f.y1) - Math.max(b.y0, f.y0);
            return w > 0 && h > 0 && w * h > .22 * (b.x1 - b.x0) * (b.y1 - b.y0);
        }
        function strokeArcs(g, v, f, z, edge, width, color) {
            g.lineWidth = width / f.k; g.strokeStyle = color; g.lineJoin = g.lineCap = 'round';
            if (whole(v, f)) { var b = v.bulk(z); g.stroke(edge ? b.edge : b.inner); return; }
            for (var i = 0; i < v.arcs.length; i++) { var a = v.arcs[i]; if (a.edge === edge && seen(a, f, width / f.k)) g.stroke(v.arcPath(i, z)); }
        }
        function strokeDots(g, v, f, z, width, color) {
            if (!v.dots.length) return;
            g.lineWidth = width / f.k; g.strokeStyle = color; g.lineCap = 'round'; g.stroke(v.bulk(z).dots);
        }

        // Vân bờ biển: bốn dải đậm nhạt ôm theo bờ (kiểu khắc trên hải đồ), dựng sẵn thành một ảnh để lúc bay không phải tính lại.
        function buildGlow() {
            var v = country.view, m = (v.box.y1 - v.box.y0) * .07, w = v.box.x1 - v.box.x0 + 2 * m, h = v.box.y1 - v.box.y0 + 2 * m, q = Math.min(1, 1900 / Math.max(w, h));
            var c = document.createElement('canvas'); c.width = Math.ceil(w * q); c.height = Math.ceil(h * q);
            var g = c.getContext('2d'), z = Math.log2(q * v.s / 256), b = v.bulk(z), unit = c.height / 900;
            g.setTransform(q, 0, 0, q, m * q, m * q); g.lineJoin = g.lineCap = 'round';
            [52, 37, 23, 11].forEach(function (px, i) { g.lineWidth = px * unit / q; g.strokeStyle = C.w[i]; g.stroke(b.edge); g.stroke(b.dots); });
            glow = { c: c, x: -m, y: -m, w: w, h: h };
        }

        function niceStep(px) {
            // Bước lưới kinh vĩ tuyến sao cho hai đường cách nhau ít nhất px pixel.
            var perDeg = 256 * Math.pow(2, map.getZoom()) / 360, st = [10, 5, 2, 1, 1 / 2, 1 / 4, 1 / 6, 1 / 12, 1 / 30, 1 / 60, 1 / 120, 1 / 300, 1 / 600];
            for (var i = st.length - 1; i >= 0; i--) if (st[i] * perDeg >= px) return st[i];
            return 10;
        }
        function degree(v, isLat) {
            var a = Math.abs(v) + 1e-9, d = Math.floor(a), m = Math.floor((a - d) * 60 + 1e-6), s = Math.round(((a - d) * 60 - m) * 60);
            if (s === 60) { s = 0; m++; } if (m === 60) { m = 0; d++; }
            return d + '°' + (m || s ? (m < 10 ? '0' : '') + m + '′' : '') + (s ? (s < 10 ? '0' : '') + s + '″' : '') + (isLat ? 'B' : 'Đ');
        }
        self.degree = degree;

        // Bản đồ cả nước là level 7 (nét thô). Khi đang xem một bản đồ mà phóng sâu thì cho nó mờ dần, để bờ biển thô không chệch cạnh bờ thật.
        function coarse(z) { return country.dim * clamp((z - 10) / 1.6, 0, 1); }

        function drawBack() {
            var g = gb, z = map.getZoom();
            screen(g); g.globalAlpha = 1; g.fillStyle = C.sea; g.fillRect(0, 0, W, H);
            // Vân bờ biển
            if (country && country.view) {
                if (!glow) buildGlow();
                var f = place(g, country.view); g.globalAlpha = (.35 + .65 * (1 - country.dim * .55)) * (1 - coarse(z)); g.imageSmoothingQuality = 'high';
                g.drawImage(glow.c, glow.x, glow.y, glow.w, glow.h);
            }
            // Lưới kinh vĩ tuyến
            screen(g); g.globalAlpha = 1; g.strokeStyle = C.grid; g.lineWidth = 1; g.beginPath();
            var bd = map.getBounds(), st = niceStep(W < 700 ? 90 : 120), i, p;
            for (i = Math.ceil(bd.getWest() / st); i * st <= bd.getEast(); i++) { p = Math.round(latLngXY(bd.getCenter().lat, i * st).x) + .5; g.moveTo(p, 0); g.lineTo(p, H); }
            for (i = Math.ceil(bd.getSouth() / st); i * st <= bd.getNorth(); i++) { p = Math.round(latLngXY(i * st, bd.getCenter().lng).y) + .5; g.moveTo(0, p); g.lineTo(W, p); }
            g.stroke();
            // Cả nước: rõ khi đang xem danh sách, mờ thành nền khi đang xem một bản đồ
            if (country && country.view) drawCountry(g, z);
            if (parent && parent.alpha > .01) drawParent(g, z);
        }
        function drawCountry(g, z) {
            var v = country.view, f = place(g, v), d = country.dim, c = coarse(z), b, i;
            g.globalAlpha = 1;
            if (whole(v, f) || z < 9) {
                b = v.bulk(z); g.fillStyle = C.land;
                if (d < 1) { for (i = 0; i < 6; i++) if (b.t[i]) { g.fillStyle = C.t[i]; g.globalAlpha = 1; g.fill(b.t[i], 'evenodd'); } }
                if (d > 0) { g.globalAlpha = d; g.fillStyle = C.land; for (i = 0; i < 6; i++) if (b.t[i]) g.fill(b.t[i], 'evenodd'); }
            } else {
                // Tỉnh đang xem đã có bản nét riêng (main hoặc parent) nên khi phóng sâu thì bỏ hẳn mảng thô của tỉnh đó.
                for (i = 0; i < v.units.length; i++) if (seen(v.units[i], f, 0) && (c < 1 || i !== country.focus)) {
                    g.globalAlpha = i === country.focus ? 1 - c : 1; g.fillStyle = d < 1 ? C.t[v.units[i].tint] : C.land; g.fill(v.unitPath(i, z), 'evenodd');
                }
            }
            // Tỉnh chưa có bản đồ trong kho: nhạt đi để phân biệt.
            if (country.missing && d < 1) country.missing.forEach(function (i) { g.globalAlpha = .55 * (1 - d); g.fillStyle = C.none; g.fill(v.unitPath(i, z), 'evenodd'); });
            if (c < 1) {
                g.globalAlpha = (1 - d * .45) * (1 - c); strokeArcs(g, v, f, z, false, .9, C.inner);
                g.globalAlpha = (1 - d * .6) * (1 - c); strokeArcs(g, v, f, z, true, 1.1, C.coast); strokeDots(g, v, f, z, 2.1, C.coast);
            }
            g.globalAlpha = 1;
        }
        // Tỉnh chứa xã đang xem: vẽ nền đất và ranh các xã lân cận cho biết xã nằm ở đâu.
        function drawParent(g, z) {
            var v = parent.view, f = place(g, v), i, b;
            g.globalAlpha = parent.alpha; g.fillStyle = C.land;
            if (whole(v, f)) { b = v.bulk(z); for (i = 0; i < 6; i++) if (b.t[i]) g.fill(b.t[i], 'evenodd'); }
            else for (i = 0; i < v.units.length; i++) if (seen(v.units[i], f, 0)) g.fill(v.unitPath(i, z), 'evenodd');
            g.globalAlpha = parent.alpha * .7; strokeArcs(g, v, f, z, false, .8, C.inner);
            g.globalAlpha = parent.alpha * .8; strokeArcs(g, v, f, z, true, 1.2, C.coast);
            g.globalAlpha = 1;
        }

        function drawFront() {
            var g = gf, z = map.getZoom(); screen(g); g.globalAlpha = 1; g.clearRect(0, 0, W, H);
            if (country && country.view && !main) drawMarks(g, country, z);
            if (leaving) drawMain(g, leaving, z);
            if (main) drawMain(g, main, z);
            screen(g); g.globalAlpha = 1;
            if (country && country.view && country.label > .01) drawLabels(g, country);
            if (parent && parent.label > .01) drawLabels(g, parent);
            if (leaving && leaving.label > .01) drawLabels(g, leaving);
            if (main && main.label > .01) drawLabels(g, main);
            drawFrame(g);
        }
        // Một bản đồ đang xem: mảng màu (nền Màu), ranh các xã, đường bao phát sáng.
        function drawMain(g, l, z) {
            var v = l.view; if (!v || l.alpha < .01) return;
            var f = place(g, v), b, i, big = whole(v, f), onTiles = 1 - l.tint;
            // Hoàng Sa, Trường Sa: không lấy ảnh nền của bên thứ ba, luôn tô bằng màu của mình.
            if (onTiles > .01 && v.farPath()) { g.globalAlpha = l.alpha * onTiles; g.fillStyle = C.t[2]; g.fill(v.farPath(), 'evenodd'); }
            if (l.tint > .01) {
                g.globalAlpha = l.alpha * l.tint;
                if (big) { b = v.bulk(z); for (i = 0; i < 6; i++) if (b.t[i]) { g.fillStyle = C.t[i]; g.fill(b.t[i], 'evenodd'); } }
                else for (i = 0; i < v.units.length; i++) if (v.units[i] && seen(v.units[i], f, 0)) { g.fillStyle = C.t[v.units[i].tint]; g.fill(v.unitPath(i, z), 'evenodd'); }
            }
            drawMarks(g, l, z);
            f = place(g, v);
            var many = v.units.length > 1;
            // Đơn vị nhỏ li ti trên màn hình (điện thoại, tỉnh có đảo ở xa): nét ranh và vầng sáng mảnh bớt để không bết thành một mảng.
            var m = v.main, mw = (m.x1 - m.x0) * f.k, mh = (m.y1 - m.y0) * f.k, thin = clamp(Math.sqrt(mw * mh / v.units.length) / 24, .3, 1), halo = clamp(Math.min(mw, mh) / 150, .4, 1);
            // Ranh trong: trên nền ảnh thì dùng nét vàng mảnh cho nổi, trên nền màu thì nét sẫm.
            if (many) {
                if (l.tint > .01) { g.globalAlpha = l.alpha * l.tint * (.4 + .6 * thin); strokeArcs(g, v, f, z, false, 1, C.inner); }
                if (onTiles > .01) { g.globalAlpha = l.alpha * onTiles * .9 * thin; strokeArcs(g, v, f, z, false, 2.4 * thin, 'rgba(10,30,38,.35)'); strokeArcs(g, v, f, z, false, .5 + .6 * thin, C.edge); }
            }
            // Bờ ngoài: ba nét chồng nhau tạo cảm giác phát sáng (nhẹ hơn nhiều so với bộ lọc blur của CSS).
            g.globalAlpha = l.alpha * .16; strokeArcs(g, v, f, z, true, 13 * halo, C.edge);
            g.globalAlpha = l.alpha * .28; strokeArcs(g, v, f, z, true, 6.5 * halo, C.edge);
            g.globalAlpha = l.alpha; strokeArcs(g, v, f, z, true, 1.2 + halo, C.edge); strokeDots(g, v, f, z, 3, C.edge);
            g.globalAlpha = 1;
        }
        // Phần đang rê chuột, đang chọn, đang loang màu.
        function drawMarks(g, l, z) {
            var v = l.view, f = place(g, v), ids = Object.keys(l.sel), i;
            ids.forEach(function (k) {
                i = +k; if (!v.units[i] || !seen(v.units[i], f, 0)) return;
                if (l.floods.some(function (q) { return q.unit === i && q.on; })) return;
                // Trên nền ảnh thì chỉ phủ vàng nhạt để vẫn thấy ảnh bên dưới.
                g.globalAlpha = l.alpha * (.26 + .7 * l.tint); g.fillStyle = C.pick; g.fill(v.unitPath(i, z), 'evenodd');
                g.globalAlpha = l.alpha; g.lineWidth = (l.tint > .5 ? 1.4 : 3) / f.k; g.strokeStyle = l.tint > .5 ? C.pickInk : C.pick; g.lineJoin = 'round'; g.stroke(v.unitPath(i, z));
            });
            l.floods.forEach(function (q) {
                // Màu loang từ chỗ bấm ra cả xã (hoặc rút về khi bỏ chọn).
                g.save(); g.clip(v.unitPath(q.unit, z), 'evenodd'); g.globalAlpha = l.alpha * (.26 + .7 * l.tint); g.fillStyle = C.pick;
                g.beginPath(); g.arc(q.x, q.y, Math.max(.01, q.r * q.t), 0, 7); g.fill(); g.restore();
            });
            if (l.hoverA > .01 && l.last >= 0 && v.units[l.last]) {
                // Rê chuột: sáng lên và viền vàng; đã chọn mới tô vàng đặc.
                g.globalAlpha = l.hoverA * l.alpha * .24; g.fillStyle = C.lift; g.fill(v.unitPath(l.last, z), 'evenodd');
                g.globalAlpha = l.hoverA * l.alpha; g.lineWidth = 2.4 / f.k; g.strokeStyle = C.pick; g.lineJoin = 'round'; g.stroke(v.unitPath(l.last, z));
                var h = l.last; v.dots.forEach(function (d) { if (d.unit !== h) return; g.beginPath(); g.arc(d.x, d.y, 2.6 / f.k, 0, 7); g.fillStyle = C.pick; g.fill(); });
            }
            g.globalAlpha = 1;
        }

        // ------------------------------------------------------------------ Nhãn tên
        // Chọn nhãn nào được hiện: đơn vị lớn trước, không đè lên nhau, chữ không tràn quá xa khỏi đơn vị. Tính lại khi bản đồ dừng.
        function layoutLabels(l) {
            l.labels = []; l.taken = [];
            if (!l.view) return;
            // free: chiều cao phần bản đồ không bị bảng che (điện thoại thấp hơn nhiều so với cả màn hình).
            var v = l.view, g = gf, f = place(g, v), used = l.taken, big = l === country || nation(v), free = H - pad.t - pad.b, size = big ? (free < 620 ? 10 : 11.5) : 12, edge = W < 620 ? 0 : 44;
            screen(g);
            if (big) PLACES.forEach(function (p) {
                var fs = p.sea ? clamp(free / 44, 13, 22) : size, up = p.sea ? 0 : (v.box.y1 - v.box.y0) * f.k * .028 + 8 + fs * 1.25, q = latLngXY(p.lat, p.lng), y = q.y - up;
                var it = { t: p.t, s: p.s ? '(' + p.s + ')' : '', lat: p.lat, lng: p.lng, font: (p.sea ? 'italic 400 ' : '700 ') + fs + 'px ' + FONT, sub: '400 ' + (fs - .5) + 'px ' + FONT, sea: true, space: p.sea ? '0.3em' : '0px', fs: fs, isle: !p.sea };
                g.font = it.font; var w = g.measureText(p.t).width * (p.sea ? 1.45 : 1) / 2, r = [q.x - w, y - fs, q.x + w, y + fs * (p.s ? 2 : 1)];
                if (p.sea && hits(used, r)) return;
                l.labels.push(it); used.push(r);
            });
            // Tỉnh làm nền: không ghi lại tên những xã đã có trong bản đồ đang xem, cũng không đè lên nhãn của bản đồ đó.
            var skip = {}; if (l === parent && main && main.view) { main.view.units.forEach(function (u) { if (u) skip[u.name] = 1; }); used = (main.taken || []).slice(); }
            var font = '700 ' + size + 'px ' + FONT; g.font = font;
            v.units.map(function (u, i) { return { u: u, i: i }; }).filter(function (x) { return x.u && !skip[x.u.name] && (x.u.label || x.u.x1 > x.u.x0); }).sort(function (a, b) { return ((b.u.label || {}).area || 0) - ((a.u.label || {}).area || 0); }).forEach(function (x) {
                var u = x.u, lb = u.label, t = shortName(u.name), isle = !lb || (!big && lb.area < .02 * (u.x1 - u.x0) * (u.y1 - u.y0));
                // Quần đảo (nhiều đảo nhỏ rải rác): nhãn đặt phía trên cả cụm thay vì trên một đảo. Bản đồ cả nước đã có nhãn riêng trong PLACES.
                var wx = isle ? (u.x0 + u.x1) / 2 : lb.x, wy = isle ? u.y0 : lb.y, px = wx * f.k + f.tx, py = wy * f.k + f.ty - (isle ? 11 : 0);
                // Chừa mép trên và mép trái cho khung độ.
                if (px < edge || py < edge * .6 || px > W + 20 || py > H + 10) return;
                var w = (u._w && u._wf === font ? u._w : (u._wf = font, u._w = g.measureText(t).width)) / 2, r = lb ? lb.r * f.k : 0;
                if (!isle && w > r * (big ? 2.6 : 2.1) + 7) return;
                var b = [px - w - 3, py - size * .62, px + w + 3, py + size * .62];
                if (hits(used, b)) return;
                used.push(b); l.labels.push({ t: t, x: wx, y: wy, dy: isle ? -11 : 0, font: font, unit: x.i, far: isle && v.isFar((u.x0 + u.x1) / 2, (u.y0 + u.y1) / 2) });
            });
        }
        // nation: bản đồ trải dài cả nước (trên 12 vĩ độ) thì ghi tên Biển Đông và hai quần đảo.
        function nation(v) { return (v.box.y1 - v.box.y0) / v.s * 360 > 12; }
        function hits(used, b) { return used.some(function (o) { return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; }); }
        function drawLabels(g, l) {
            var v = l.view, k = v.scaleAt(map.getZoom()), o = map.getPixelOrigin(), p = map._getMapPanePos(), tx = v.ox * k - o.x + p.x, ty = v.oy * k - o.y + p.y;
            var onTiles = l.role === 'main' && l.tint < .5;
            var alpha = l.label * l.alpha * (l === parent ? .55 : 1);
            g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
            l.labels.forEach(function (b) {
                // Nền Bản đồ / Vệ tinh đã in sẵn tên: chỉ ghi nhãn của đơn vị đang chọn cho khỏi chồng chữ.
                g.globalAlpha = l.role === 'main' && !b.sea && !b.far && !l.sel[b.unit] ? alpha * l.tint : alpha; if (g.globalAlpha < .01) return;
                var x, y; if (b.lat !== undefined) { var q = latLngXY(b.lat, b.lng); x = q.x; y = q.y - (b.isle ? (v.box.y1 - v.box.y0) * k * .028 + 8 + b.fs * 1.25 : 0); } else { x = b.x * k + tx; y = b.y * k + ty + (b.dy || 0); }
                g.font = b.font;
                if (b.sea) {
                    if ('letterSpacing' in g) g.letterSpacing = b.space; g.fillStyle = C.water; g.fillText(b.t, x, y); if ('letterSpacing' in g) g.letterSpacing = '0px';
                    if (b.s) { g.font = b.sub; g.fillText(b.s, x, y + b.fs * 1.25); }
                    return;
                }
                var on = l.sel[b.unit] && l.tint > .5;
                var photo = onTiles && !b.far;
                g.lineWidth = photo ? 3.6 : 3; g.strokeStyle = on ? C.pick : photo ? 'rgba(8,26,33,.8)' : C.halo; g.strokeText(b.t, x, y);
                g.fillStyle = on ? C.pickInk : photo ? '#fff' : C.label; g.fillText(b.t, x, y);
            });
            g.globalAlpha = 1;
        }
        // Khung độ: ghi kinh độ ở mép trên, vĩ độ ở mép trái như khung bản đồ in.
        function drawFrame(g) {
            if (W < 620) return;
            var bd = map.getBounds(), st = niceStep(120), i, p;
            g.font = '400 11px ' + FONT; g.fillStyle = C.tick; g.strokeStyle = C.tick; g.lineWidth = 1; g.textBaseline = 'middle'; g.beginPath();
            g.textAlign = 'center';
            for (i = Math.ceil(bd.getWest() / st); i * st <= bd.getEast(); i++) { p = Math.round(latLngXY(bd.getCenter().lat, i * st).x) + .5; if (p < 40 || p > W - 30) continue; g.moveTo(p, 0); g.lineTo(p, 6); g.fillText(degree(i * st, false), p, 15); }
            g.textAlign = 'left';
            for (i = Math.ceil(bd.getSouth() / st); i * st <= bd.getNorth(); i++) { p = Math.round(latLngXY(i * st, bd.getCenter().lng).y) + .5; if (p < 30 || p > H - 46) continue; g.moveTo(0, p); g.lineTo(6, p); g.fillText(degree(i * st, true), 10, p); }
            g.stroke();
        }

        function draw() { if (!W || !map._loaded) return; dirty = 0; drawBack(); drawFront(); }

        // ------------------------------------------------------------------ Camera
        map.on('move viewreset', function () { if (map._loaded && W) draw(); updateScale(); });
        map.on('movestart', function () { moving = true; hideTip(); });
        map.on('moveend', function () { if (wheel.on) return; moving = false; settle(); });
        // settle: bản đồ vừa dừng -> xếp lại nhãn và cho hiện dần.
        function settle() {
            [country, main, parent].forEach(function (l) { if (l && l.view) layoutLabels(l); });
            if (country) tween(country, 'label', main ? 0 : 1, 180);
            if (parent) tween(parent, 'label', 1, 180);
            if (main && main.role !== 'build') tween(main, 'label', 1, 180);
            invalidate(); el.dispatchEvent(new CustomEvent('stage:settle'));
        }
        function hideLabels() { [country, parent, main].forEach(function (l) { if (l) tween(l, 'label', 0, 120); }); }

        /** setPad: phần bản đồ bị thanh trên / bảng dưới che (điện thoại). Đổi thì căn lại camera, trừ khi người dùng đã tự kéo bản đồ. */
        self.setPad = function (p) {
            var old = pad; pad = { l: p.l || 0, t: p.t || 0, r: p.r || 0, b: p.b || 0 };
            if (old.l === pad.l && old.t === pad.t && old.r === pad.r && old.b === pad.b) return;
            map.setMaxBounds(pad.b ? REACH_PHONE : REACH);
            if (target && !userMoved) self.fit(target, { animate: false });
        };
        /** fit: đưa camera về trọn một khung (LatLngBounds). animate:false = nhảy thẳng. */
        self.fit = function (bounds, o) {
            o = o || {}; target = bounds; userMoved = false; wheel.stop(); setHover(active(), -1);
            var m = Math.round(clamp(Math.min(W, H) * .06, 18, 56)), opt = { paddingTopLeft: [pad.l + m, pad.t + m], paddingBottomRight: [pad.r + m, pad.b + m], maxZoom: o.maxZoom || 16 };
            if (o.animate === false || REDUCE.matches || !map._loaded) { map.fitBounds(bounds, Object.assign(opt, { animate: false })); return; }
            var z = map.getBoundsZoom(bounds, false, L.point(pad.l + pad.r + 2 * m, pad.t + pad.b + 2 * m)), jump = Math.abs(Math.min(z, opt.maxZoom) - map.getZoom());
            hideLabels();
            // Bay xa thì lâu hơn một chút để mắt theo kịp, nhưng không quá 1,5 giây.
            map.flyToBounds(bounds, Object.assign(opt, { duration: o.duration || clamp(.55 + jump * .16, .6, 1.5), easeLinearity: .22 }));
        };
        self.home = function (o) { self.fit(country && country.view ? country.view.latLngBounds(country.view.box) : L.latLngBounds(VN), o); };

        // Con lăn chuột: cộng dồn mức zoom muốn tới rồi trượt dần về đó mỗi khung hình (mượt như bản đồ của Google).
        var wheel = {
            on: false, goal: 0, at: null, last: 0,
            start: function (goal, at) { userMoved = true; if (!wheel.on) { map._stop(); map._moveStart(true, false); wheel.on = true; wheel.last = performance.now(); hideLabels(); requestAnimationFrame(wheel.step); } wheel.goal = clamp(goal, map.getMinZoom(), map.getMaxZoom()); wheel.at = at; },
            step: function (now) {
                if (!wheel.on) return;
                var dt = Math.min(64, now - wheel.last); wheel.last = now;
                var z0 = map.getZoom(), d = wheel.goal - z0, end = Math.abs(d) < .004, z = end || REDUCE.matches ? wheel.goal : z0 + d * (1 - Math.exp(-dt / 85));
                // Giữ nguyên điểm dưới con trỏ trong lúc phóng.
                var half = map.getSize().divideBy(2), off = wheel.at.subtract(half), ll = map.containerPointToLatLng(wheel.at);
                map._move(map.unproject(map.project(ll, z).subtract(off), z), z);
                if (end || REDUCE.matches) { wheel.on = false; map._moveEnd(true); return; }
                requestAnimationFrame(wheel.step);
            },
            stop: function () { if (wheel.on) { wheel.on = false; map._moveEnd(true); } }
        };
        box.addEventListener('wheel', function (e) {
            e.preventDefault();
            var dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY, from = wheel.on ? wheel.goal : map.getZoom();
            wheel.start(from - clamp(dy, -240, 240) * (e.ctrlKey ? .012 : .0042), map.mouseEventToContainerPoint(e));
        }, { passive: false });
        self.zoomBy = function (d) { wheel.start((wheel.on ? wheel.goal : map.getZoom()) + d, L.point(pad.l + (W - pad.l - pad.r) / 2, pad.t + (H - pad.t - pad.b) / 2)); };
        map.on('dblclick', function (e) { wheel.start(map.getZoom() + 1.4, e.containerPoint); });
        map.on('dragstart', function () { userMoved = true; wheel.stop(); hideLabels(); });
        box.addEventListener('touchstart', function () { userMoved = true; }, { passive: true });

        // Thước tỉ lệ
        var scaleEl = el.querySelector('.st-scale'), scaleTxt = '';
        function updateScale() {
            if (!scaleEl) return;
            var c = map.getCenter(), mpp = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / (256 * Math.pow(2, map.getZoom())), m = mpp * 110, p = Math.pow(10, Math.floor(Math.log10(m))), n = m / p; n = (n >= 5 ? 5 : n >= 2 ? 2 : 1) * p;
            var t = n >= 1000 ? (n / 1000).toLocaleString('vi-VN') + ' km' : n + ' m';
            scaleEl.style.setProperty('--w', (n / mpp).toFixed(1) + 'px'); if (t !== scaleTxt) { scaleTxt = t; scaleEl.firstElementChild.textContent = t; }
        }

        // ------------------------------------------------------------------ Con trỏ: rê chuột, bấm
        function active() { return main || country; }
        function hit(pt) {
            var l = active(); if (!l || !l.view || !l.pickable) return null;
            var v = l.view, k = v.scaleAt(map.getZoom()), o = map.getPixelOrigin(), p = map._getMapPanePos(), x = (pt.x + o.x - p.x) / k - v.ox, y = (pt.y + o.y - p.y) / k - v.oy;
            var i = v.unitAt(x, y, 12 / k); return i < 0 ? null : { layer: l, i: i, x: x, y: y, unit: v.units[i] };
        }
        function setHover(l, i) {
            [country, main].forEach(function (q) { if (q && q !== l && q.hover >= 0) { q.hover = -1; tween(q, 'hoverA', 0, 160); } });
            if (!l || l.hover === i) return;
            l.hover = i;
            if (i >= 0) { l.last = i; l.hoverA = Math.max(l.hoverA, .35); tween(l, 'hoverA', 1, 140); } else tween(l, 'hoverA', 0, 180);
        }
        function hideTip() { tip.hidden = true; }
        function showTip(html, pt) {
            if (tip.dataset.h !== html) { tip.innerHTML = html; tip.dataset.h = html; tip._w = 0; }
            tip.hidden = false; if (!tip._w) { tip._w = tip.offsetWidth; tip._h = tip.offsetHeight; }
            var x = clamp(pt.x + 16, 8, W - tip._w - 8), y = pt.y + 18 + tip._h > H - 8 ? pt.y - tip._h - 12 : pt.y + 18;
            tip.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
        }
        var coordEl = el.querySelector('.st-coord');
        function point(pt) {
            var h = hit(pt);
            setHover(active(), h ? h.i : -1); box.style.cursor = h ? 'pointer' : '';
            var text = h && opt.onHover ? opt.onHover(h) : null;
            if (text) showTip(text, pt); else { hideTip(); if (!h && opt.onHover) opt.onHover(null); }
        }
        map.on('mousemove', function (e) {
            if (coordEl) coordEl.textContent = degree(e.latlng.lat, true) + '  ' + degree(e.latlng.lng, false);
            if (!map.dragging.moving() && !wheel.on) point(e.containerPoint);
        });
        map.on('mouseout', function () { setHover(active(), -1); hideTip(); if (opt.onHover) opt.onHover(null); });
        map.on('click', function (e) {
            var h = hit(e.containerPoint); if (!h) return opt.onEmpty && opt.onEmpty();
            if (opt.onClick) opt.onClick(h);
            if (!tip.hidden) point(e.containerPoint);       // chú thích đang mở thì cập nhật ngay theo trạng thái mới
        });

        /** highlight: làm sáng một đơn vị từ bảng bên trái (rê chuột lên dòng nào thì sáng xã đó). i = null để tắt. */
        self.highlight = function (i) { var l = active(); if (l) setHover(l, i == null ? -1 : i); };
        /** focusUnit: bay tới một đơn vị và tô vàng riêng nó. i = null để bỏ tô. */
        self.focusUnit = function (i) {
            var l = active(); if (!l) return;
            Object.keys(l.sel).forEach(function (k) { if (+k !== i) self.select(+k, false); });
            if (i == null || !l.view.units[i]) return;
            self.select(i, true); self.fit(l.view.latLngBounds(l.view.units[i]), { maxZoom: 15 });
        };

        // ------------------------------------------------------------------ Lớp cả nước
        self.setCountry = function (view, missing) {
            var was = country && country.focus; country = makeLayer(view, 'country'); country.missing = missing || []; country.focus = was; country.dim = main ? 1 : 0; glow = null;
            if (!main) country.label = 0;
            layoutLabels(country); settle();
        };
        /** setFocus: tỉnh (chỉ số trên bản đồ cả nước) đang được xem bằng bản nét riêng. */
        self.setFocus = function (i) { if (country) { country.focus = i; invalidate(); } };
        self.setMissing = function (list) { if (country) { country.missing = list; invalidate(); } };
        self.hasCountry = function () { return !!country; };
        self.countryView = function () { return country && country.view; };
        /** Chọn (tô vàng) các tỉnh trên bản đồ cả nước; list = chỉ số đơn vị. */
        self.markCountry = function (list) { if (!country) return; country.sel = {}; list.forEach(function (i) { country.sel[i] = 1; }); invalidate(); };

        function leave() {
            if (!main) return;
            var old = main; leaving = old; main = null; dropTiles();
            tween(old, 'alpha', 0, 260, easeOut, function () { if (leaving === old) leaving = null; });
        }
        /** Về bản đồ cả nước. */
        self.showCountry = function (o) {
            leave(); if (parent) { var p = parent; tween(p, 'alpha', 0, 200, easeOut, function () { if (parent === p) parent = null; }); }
            if (country) tween(country, 'dim', 0, 420);
            self.home(o);
        };
        /** Mở một bản đồ. view: GeoView; o.fit: khung cần bay tới (mặc định trọn bản đồ). Trả lớp vừa tạo để thay view nét hơn sau đó. */
        self.showMap = function (view, o) {
            o = o || {}; leave();
            main = makeLayer(view, 'main'); main.alpha = 0; main.label = 0; main.tint = base === 'mau' ? 1 : 0;
            tween(main, 'alpha', 1, o.quick ? 200 : 520, easeIO);
            if (country) { tween(country, 'dim', 1, 520); tween(country, 'label', 0, 120); }
            if (!o.stay) self.fit(o.fit || view.latLngBounds(view.box), { animate: o.animate, maxZoom: o.maxZoom });
            if (!moving) { layoutLabels(main); if (parent) layoutLabels(parent); tween(main, 'label', 1, 300); }
            syncTiles();
            return main;
        };
        /** Thay view của lớp đang mở bằng bản nét hơn (không đổi camera, không nháy). */
        self.upgrade = function (layer, view) { if (!layer || (layer !== main && layer !== leaving)) return; layer.view = view; if (layer === main) { layoutLabels(main); syncTiles(true); } invalidate(); };
        self.setParent = function (view) { parent = view ? makeLayer(view, 'parent') : null; if (parent) { parent.alpha = 0; parent.label = 0; parent.pickable = false; tween(parent, 'alpha', 1, 400); if (!moving) { layoutLabels(parent); tween(parent, 'label', 1, 300); } } invalidate(); };
        self.current = function () { return main; };

        // ------------------------------------------------------------------ Nền Bản đồ / Vệ tinh (chỉ hiện bên trong ranh giới)
        var byEl = el.querySelector('.st-by');
        function dropTiles() { if (tiles) { map.removeLayer(tiles); tiles = null; tilesFor = null; } if (byEl) byEl.innerHTML = ''; }
        function syncTiles(sharper) {
            var b = BASES[base];
            if (!main || !b || main.role !== 'main') return dropTiles();
            if (tiles && tilesFor === main.view && !sharper) return;
            var old = tiles;
            tiles = L.TileLayer.boundaryCanvas(b.url, Object.assign({ boundary: main.view.outline(), updateInterval: 150 }, b.opt)); tilesFor = main.view;
            tiles.addTo(map); if (byEl) byEl.innerHTML = b.by;
            // Lớp cũ chỉ gỡ khi lớp mới đã tải xong để không bị nháy trắng.
            if (old) { var gone = function () { if (map.hasLayer(old)) map.removeLayer(old); }; tiles.once('load', gone); setTimeout(gone, 2500); }
        }
        self.setBase = function (b) {
            if (b === base) return; base = b; dropTiles();
            if (main) { tween(main, 'tint', b === 'mau' ? 1 : 0, 320); syncTiles(); }
        };
        self.base = function () { return base; };

        // ------------------------------------------------------------------ Chọn đơn vị (tạo bản đồ mới)
        /** select: chọn/bỏ chọn một đơn vị của lớp đang mở, màu loang từ điểm (x, y) nếu có. */
        self.select = function (i, on, x, y, layer) {
            var l = layer || active(); if (!l || !l.view.units[i] || !!l.sel[i] === !!on) return;
            var u = l.view.units[i], cx = x === undefined ? (u.label ? u.label.x : (u.x0 + u.x1) / 2) : x, cy = y === undefined ? (u.label ? u.label.y : (u.y0 + u.y1) / 2) : y;
            var r = Math.max(Math.hypot(cx - u.x0, cy - u.y0), Math.hypot(cx - u.x1, cy - u.y0), Math.hypot(cx - u.x0, cy - u.y1), Math.hypot(cx - u.x1, cy - u.y1));
            var q = { unit: i, x: cx, y: cy, r: r, t: on ? 0 : 1, on: on };
            l.floods = l.floods.filter(function (o) { return o.unit !== i; }); l.floods.push(q);
            if (on) l.sel[i] = 1; else delete l.sel[i];
            tween(q, 't', on ? 1 : 0, on ? 420 : 240, easeOut, function () { l.floods = l.floods.filter(function (o) { return o !== q; }); });
        };
        /** setSelection: đặt lại toàn bộ danh sách chọn, không hoạt cảnh (dùng khi chọn / bỏ hàng loạt). */
        self.setSelection = function (list) { var l = active(); if (!l) return; l.sel = {}; l.floods = []; list.forEach(function (i) { l.sel[i] = 1; }); invalidate(); };

        /** beginBuild: chuẩn bị khung trống để từng đơn vị hiện dần khi lấy xong ranh giới. */
        self.beginBuild = function (bbox, count) {
            leave(); var v = GeoView.raw(bbox, count); main = makeLayer(v, 'build'); main.pickable = false; main.label = 0;
            if (country) { tween(country, 'dim', 1, 300); tween(country, 'label', 0, 120); }
            self.fit(L.latLngBounds([bbox[1], bbox[0]], [bbox[3], bbox[2]])); return main;
        };
        self.addBuilt = function (layer, i, name, tint, polygons) {
            var u = layer.view.addRaw(i, name, tint, polygons);
            if (layer !== main || REDUCE.matches) return invalidate();
            var q = { unit: i, x: (u.x0 + u.x1) / 2, y: (u.y0 + u.y1) / 2, r: Math.hypot(u.x1 - u.x0, u.y1 - u.y0) / 2, t: 1, on: false };
            layer.floods.push(q); tween(q, 't', 0, 620, easeIO, function () { layer.floods = layer.floods.filter(function (o) { return o !== q; }); });
        };
        self.endBuild = function (layer) { if (layer === main) { layer.role = 'main'; layer.pickable = true; layoutLabels(layer); tween(layer, 'label', 1, 260); syncTiles(); } };

        map.setMaxBounds(REACH);
        self.theme(); resize(); self.home({ animate: false });
        self.redraw = invalidate;
        self.reflow = function () { layoutLabelsAll(); invalidate(); };
        function layoutLabelsAll() { [country, parent, main].forEach(function (l) { if (l && l.view) { l.view.units.forEach(function (u) { if (u) u._w = 0; }); layoutLabels(l); } }); }
    }

    Stage.BASES = BASES;
    root.BanDoStage = Stage;
})(window);
