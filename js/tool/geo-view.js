/*!
 * geo-view.js - Đọc "bản hiển thị" nhẹ của bản đồ (do js/server/map-view.js sinh ra) và chuẩn bị nét vẽ cho canvas.
 *
 * Một GeoView gồm:
 *   arcs  : các CUNG ranh giới (hai xã giáp nhau dùng chung một cung), toạ độ nguyên Web Mercator tính từ gốc ox, oy
 *   units : các đơn vị { name, key, tint, label, rings }, rings = danh sách cung ghép lại (số âm ~i = đi ngược cung i)
 *   dots  : các đảo quá nhỏ để vẽ thành hình (Hoàng Sa, Trường Sa...), vẽ bằng chấm để luôn nhìn thấy
 *
 * Quy ước toạ độ: bề ngang thế giới = view.s đơn vị. Leaflet ở mức zoom z có bề ngang thế giới 256 * 2^z pixel,
 * nên 1 đơn vị = 256 * 2^z / view.s pixel (xem hàm scaleAt).
 *
 * Nét vẽ (Path2D) được dựng một lần rồi dùng lại; bản đồ nhiều điểm thì bỏ các điểm cách nhau dưới nửa pixel, nên
 * hàng trăm nghìn điểm vẫn vẽ nhẹ khi nhìn từ xa, còn phóng to thì hiện đủ điểm.
 */
(function (root) {
    'use strict';

    // Bảng tra ngược base64 (mã ký tự -> 0..63) để giải mã nhanh.
    var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var CODE = new Uint8Array(128);
    for (var c = 0; c < 64; c++) CODE[B64.charCodeAt(c)] = c;

    /** Giải mã một cung: chuỗi chênh lệch x, y, x, y... -> hai mảng toạ độ và khung bao. */
    function decodeArc(s) {
        var x = [], y = [], i = 0, n = s.length, px = 0, py = 0, isY = false;
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        while (i < n) {
            var r = 0, m = 1, d;
            do { d = CODE[s.charCodeAt(i++)]; r += (d & 31) * m; m *= 32; } while (d & 32);
            var v = r % 2 ? -(r - 1) / 2 : r / 2;
            if (isY) { py += v; y.push(py); if (py < y0) y0 = py; if (py > y1) y1 = py; }
            else { px += v; x.push(px); if (px < x0) x0 = px; if (px > x1) x1 = px; }
            isY = !isY;
        }
        return { x: Float64Array.from(x), y: Float64Array.from(y), x0: x0, y0: y0, x1: x1, y1: y1, edge: false, uses: null };
    }

    function GeoView() {
        this.s = 1; this.ox = 0; this.oy = 0;
        this.box = null; this.main = null;
        this.arcs = []; this.units = []; this.dots = []; this.points = 0;
        this._cache = {};           // mức chi tiết -> { gap, arcs: [], units: [], bulk } các Path2D đã dựng
        this._zs = [];              // các mức đang nhớ, cũ nhất ở đầu
    }

    /** Dựng GeoView từ JSON mức fit/full. */
    GeoView.parse = function (j) {
        var v = new GeoView();
        v.s = j.s; v.ox = j.o[0]; v.oy = j.o[1];
        v.box = { x0: j.b[0], y0: j.b[1], x1: j.b[2], y1: j.b[3] };
        v.main = { x0: j.m[0], y0: j.m[1], x1: j.m[2], y1: j.m[3] };
        v.loose = !!j.z;
        v.arcs = j.a.map(function (s, i) { var a = decodeArc(s); a.edge = j.e.charAt(i) === '1'; v.points += a.x.length; return a; });
        v.units = j.u.map(function (u) { return makeUnit(v, u.n, u.k, u.c, u.g, u.l); });
        v.dots = j.d.map(function (d) { return { unit: d[0], x: d[1], y: d[2] }; });
        v.finish();
        return v;
    };
    /**
     * GeoView từ ranh giới thô vừa lấy của Vietbando (chưa có bản hiển thị): mỗi vòng là một cung riêng.
     * Dùng cho lúc đang lấy ranh giới và xem trước. Thêm dần từng đơn vị bằng view.addRaw(...).
     */
    GeoView.raw = function (bbox, count) {
        var v = new GeoView(); v.units = new Array(count); v.single = count === 1;
        var a = project(bbox[0], bbox[3]), b = project(bbox[2], bbox[1]);
        v.s = WORLD; v.ox = Math.floor(a.x); v.oy = Math.floor(a.y);
        v.box = v.main = { x0: 0, y0: 0, x1: b.x - v.ox, y1: b.y - v.oy };
        return v;
    };

    var WORLD = Math.pow(2, 28);
    function project(lng, lat) {
        var s = Math.min(Math.max(Math.sin(lat * Math.PI / 180), -0.9999), 0.9999);
        return { x: (0.5 + lng / 360) * WORLD, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD };
    }

    function makeUnit(v, name, key, tint, rings, label) {
        return { name: name, key: key, tint: tint || 0, rings: rings, label: label ? { x: label[0], y: label[1], r: label[2], area: label[3] } : null, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    }
    function grow(u, b) { if (b.x0 < u.x0) u.x0 = b.x0; if (b.y0 < u.y0) u.y0 = b.y0; if (b.x1 > u.x1) u.x1 = b.x1; if (b.y1 > u.y1) u.y1 = b.y1; }

    var P = GeoView.prototype;

    /** Tính khung bao từng đơn vị (để biết đơn vị nào đang nằm trong màn hình, đơn vị nào nằm dưới con trỏ). */
    P.finish = function () {
        var v = this;
        v.units.forEach(function (u) { u.rings.forEach(function (refs) { refs.forEach(function (r) { grow(u, v.arcs[r < 0 ? ~r : r]); }); }); });
        v.dots.forEach(function (d) { grow(v.units[d.unit], { x0: d.x, y0: d.y, x1: d.x, y1: d.y }); });
    };

    /** Thêm một đơn vị từ toạ độ thô: polygons[đa giác][vòng] = [lng, lat, lng, lat, ...]. */
    P.addRaw = function (index, name, tint, polygons) {
        var v = this, rings = [], u = makeUnit(v, name, '', tint, rings, null), best = 0;
        polygons.forEach(function (poly) {
            poly.forEach(function (flat, ri) {
                var n = flat.length >> 1, x = new Float64Array(n), y = new Float64Array(n), a = { x: x, y: y, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, edge: v.single };
                for (var i = 0; i < n; i++) {
                    var p = project(flat[2 * i], flat[2 * i + 1]); x[i] = p.x - v.ox; y[i] = p.y - v.oy;
                    if (x[i] < a.x0) a.x0 = x[i]; if (x[i] > a.x1) a.x1 = x[i]; if (y[i] < a.y0) a.y0 = y[i]; if (y[i] > a.y1) a.y1 = y[i];
                }
                rings.push([v.arcs.length]); v.arcs.push(a); v.points += n; grow(u, a);
                // Nhãn đặt giữa vòng lớn nhất (đủ tốt cho lúc xem trước).
                var area = (a.x1 - a.x0) * (a.y1 - a.y0);
                if (!ri && area > best) { best = area; u.label = { x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2, r: Math.min(a.x1 - a.x0, a.y1 - a.y0) / 3, area: area }; }
            });
        });
        v.units[index] = u;
        // Nét vẽ gộp đang dùng thì nối thêm đơn vị mới vào, khỏi dựng lại từ đầu.
        v._zs.forEach(function (k) { var b = v._cache[k]; if (b.bulk) appendUnit(v, b, index); });
        return u;
    };

    /** Số pixel của một đơn vị ở mức zoom z. */
    P.scaleAt = function (z) { return 256 * Math.pow(2, z) / this.s; };

    /** Khung bao -> L.LatLngBounds (box: this.box, this.main hoặc một đơn vị). */
    P.latLngBounds = function (b) {
        var v = this;
        function ll(x, y) { var n = Math.PI * (1 - 2 * (v.oy + y) / v.s); return [180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), ((v.ox + x) / v.s - 0.5) * 360]; }
        return L.latLngBounds(ll(b.x0, b.y1), ll(b.x1, b.y0));
    };

    // ------------------------------------------------------------------ Nét vẽ theo mức zoom
    // Bản đồ ít điểm (mức fit) dùng chung một bộ nét cho mọi mức zoom nên lúc bay không phải dựng lại gì.
    // Bản đồ nhiều điểm (mức full) thì cứ hai mức zoom dựng một bộ, bỏ các điểm cách nhau dưới nửa pixel.
    var FEW = 45000;
    function level(v, z) {
        var k = v.points < FEW ? 0 : Math.ceil(z / 2) * 2, b = v._cache[k];
        if (!b) {
            b = v._cache[k] = { gap: k ? 0.55 / v.scaleAt(k) : 0, arcs: [], units: [], bulk: null };
            v._zs.push(k);
            if (v._zs.length > 4) delete v._cache[v._zs.shift()];     // chỉ nhớ vài mức gần nhất cho đỡ tốn bộ nhớ
        }
        return b;
    }
    // Nối một cung vào đường vẽ, bỏ các điểm cách nhau dưới gap. start: có đặt bút ở điểm đầu không.
    function trace(path, a, back, gap, start) {
        var x = a.x, y = a.y, n = x.length, i = back ? n - 1 : 0, step = back ? -1 : 1, lx = x[i], ly = y[i];
        if (start) path.moveTo(lx, ly);
        for (var k = 1; k < n; k++) {
            i += step; var dx = x[i] - lx, dy = y[i] - ly;
            if (k < n - 1 && (dx < 0 ? -dx : dx) < gap && (dy < 0 ? -dy : dy) < gap) continue;
            lx = x[i]; ly = y[i]; path.lineTo(lx, ly);
        }
    }
    function traceUnit(path, v, u, gap) {
        u.rings.forEach(function (refs) {
            refs.forEach(function (r, k) { trace(path, v.arcs[r < 0 ? ~r : r], r < 0, gap, k === 0); });
            path.closePath();
        });
    }
    /** Nét của một cung / một đơn vị (dùng khi phóng sâu, chỉ vẽ những gì trong màn hình). */
    P.arcPath = function (i, z) {
        var b = level(this, z), p = b.arcs[i];
        if (!p) { p = b.arcs[i] = new Path2D(); trace(p, this.arcs[i], false, b.gap, true); }
        return p;
    };
    P.unitPath = function (i, z) {
        var b = level(this, z), p = b.units[i];
        if (!p) { p = b.units[i] = new Path2D(); traceUnit(p, this, this.units[i], b.gap); }
        return p;
    };
    /** Nét gộp của cả bản đồ: t[màu] = vùng tô, inner = ranh giữa các xã, edge = bờ ngoài, dots = đảo nhỏ. */
    P.bulk = function (z) {
        var v = this, b = level(v, z);
        if (!b.bulk) {
            var k = b.bulk = { t: [], inner: new Path2D(), edge: new Path2D(), dots: new Path2D() };
            v.units.forEach(function (u) { if (u) traceUnit(k.t[u.tint] = k.t[u.tint] || new Path2D(), v, u, b.gap); });
            v.arcs.forEach(function (a) { trace(a.edge ? k.edge : k.inner, a, false, b.gap, true); });
            v.dots.forEach(function (d) { k.dots.moveTo(d.x, d.y); k.dots.lineTo(d.x + .01, d.y); });
        }
        return b.bulk;
    };
    function appendUnit(v, b, i) {
        var u = v.units[i], k = b.bulk;
        traceUnit(k.t[u.tint] = k.t[u.tint] || new Path2D(), v, u, b.gap);
        u.rings.forEach(function (refs) { refs.forEach(function (r) { var a = v.arcs[r]; trace(a.edge ? k.edge : k.inner, a, false, b.gap, true); }); });
    }

    // ------------------------------------------------------------------ Hoàng Sa, Trường Sa
    // Nền OpenStreetMap và Google ghi tên nước ngoài ở hai quần đảo này. Vì vậy các đảo ở đây KHÔNG dùng ảnh nền: luôn tô bằng màu của mình
    // và ghi tên tiếng Việt. Vùng này là phía đông kinh độ 110,5 (đất liền chỉ tới 109,5), thêm các bãi phía nam vĩ độ 9,4 và đông kinh độ 108.
    P.isFar = function (x, y) {
        var v = this, f = v._f || (v._f = { a: project(110.5, 9.4), b: project(108, 9.4) }), k = WORLD / v.s, wx = (x + v.ox) * k;
        return wx >= f.a.x || (wx >= f.b.x && (y + v.oy) * k >= f.b.y);
    };
    /** farPath: nét vẽ của các đảo đó (null nếu bản đồ không có). */
    P.farPath = function () {
        var v = this;
        if (v._far === undefined) {
            v._far = null;
            if (v.isFar(v.box.x1, v.box.y1)) v.units.forEach(function (u) {
                if (u) u.rings.forEach(function (refs) {
                    var a = v.arcs[refs[0] < 0 ? ~refs[0] : refs[0]]; if (!v.isFar(a.x[0], a.y[0])) return;
                    v._far = v._far || new Path2D(); refs.forEach(function (r, k) { trace(v._far, v.arcs[r < 0 ? ~r : r], r < 0, 0, k === 0); }); v._far.closePath();
                });
            });
        }
        return v._far;
    };

    // ------------------------------------------------------------------ Tìm đơn vị dưới con trỏ
    /** unitAt: chỉ số đơn vị chứa điểm (x, y) tính bằng đơn vị của view; near: bán kính bắt các chấm đảo nhỏ. -1 = không có. */
    P.unitAt = function (x, y, near) {
        var v = this, i, u;
        for (i = 0; i < v.units.length; i++) {
            u = v.units[i];
            if (!u || x < u.x0 || x > u.x1 || y < u.y0 || y > u.y1) continue;
            if (inUnit(v, u, x, y)) return i;
        }
        var best = -1, d2 = near * near;
        for (i = 0; i < v.dots.length; i++) {
            var dx = v.dots[i].x - x, dy = v.dots[i].y - y, d = dx * dx + dy * dy;
            if (d < d2) { d2 = d; best = v.dots[i].unit; }
        }
        return best;
    };
    function inUnit(v, u, x, y) {
        var inside = false;
        u.rings.forEach(function (refs) {
            refs.forEach(function (r) {
                var a = v.arcs[r < 0 ? ~r : r];
                if (y < a.y0 || y > a.y1 || x > a.x1) return;      // tia bắn sang phải không cắt được cung này
                var ax = a.x, ay = a.y;
                for (var i = 1; i < ax.length; i++) {
                    if ((ay[i] > y) !== (ay[i - 1] > y) && x < (ax[i - 1] - ax[i]) * (y - ay[i]) / (ay[i - 1] - ay[i]) + ax[i]) inside = !inside;
                }
            });
        });
        return inside;
    }

    /**
     * outline: đường bao ngoài của cả bản đồ dạng GeoJSON MultiPolygon (đã gộp mọi xã), dùng để cắt ô nền
     * (BoundaryCanvas) nên chỉ cần cung bờ ngoài, không phải nạp lại toàn bộ ranh giới từng xã. Bỏ Hoàng Sa, Trường Sa (xem isFar).
     */
    P.outline = function () {
        var v = this, refs = [], start = {}, rings = [];
        if (v._outline) return v._outline;
        v.units.forEach(function (u) { if (u) u.rings.forEach(function (ring) { ring.forEach(function (r) { if (v.arcs[r < 0 ? ~r : r].edge) refs.push(r); }); }); });
        // Bản đồ level thấp: ranh các tỉnh không trùng đỉnh nên không gộp được, lấy nguyên từng tỉnh.
        if (v.loose) {
            refs = [];
            v.units.forEach(function (u) { u.rings.forEach(function (ring) { var pts = []; ring.forEach(function (r) { push(pts, r); }); rings.push(pts); }); });
        }
        function push(pts, r) { var a = v.arcs[r < 0 ? ~r : r], n = a.x.length; for (var i = pts.length ? 1 : 0; i < n; i++) { var j = r < 0 ? n - 1 - i : i; pts.push([a.x[j], a.y[j]]); } }
        function end(r, last) { var a = v.arcs[r < 0 ? ~r : r], i = (r < 0) !== last ? a.x.length - 1 : 0; return a.x[i] + ',' + a.y[i]; }
        refs.forEach(function (r) { var k = end(r, false); (start[k] = start[k] || []).push(r); });
        var used = {};
        refs.forEach(function (r0) {
            if (used[r0]) return;
            var pts = [], r = r0, first = end(r0, false);
            while (r !== undefined && !used[r]) {
                used[r] = 1; push(pts, r);
                var k = end(r, true); if (k === first) break;
                r = (start[k] || []).filter(function (q) { return !used[q]; })[0];
            }
            if (pts.length > 3) rings.push(pts);
        });
        // Các đảo nhỏ đã đổi thành chấm: cho một ô vuông nhỏ để ảnh nền vẫn hiện quanh đảo.
        var h = (v.box.x1 - v.box.x0) / 900;
        rings = rings.filter(function (pts) { return !v.isFar(pts[0][0], pts[0][1]); });
        v.dots.forEach(function (d) { if (!v.isFar(d.x, d.y)) rings.push([[d.x - h, d.y - h], [d.x + h, d.y - h], [d.x + h, d.y + h], [d.x - h, d.y + h], [d.x - h, d.y - h]]); });
        v._outline = {
            type: 'MultiPolygon',
            coordinates: rings.map(function (pts) {
                return [pts.map(function (p) { var n = Math.PI * (1 - 2 * (v.oy + p[1]) / v.s); return [((v.ox + p[0]) / v.s - 0.5) * 360, 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))]; })];
            })
        };
        return v._outline;
    };

    root.GeoView = GeoView;
})(window);
