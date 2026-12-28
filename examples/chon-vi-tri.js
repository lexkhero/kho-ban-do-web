/**
 * chon-vi-tri.js - Ví dụ dùng API Kho bản đồ cho trang tương tác:
 *   B1. Mở trang: vẽ bản đồ cả nước (mỗi tỉnh/thành một vùng, có id).
 *   B2. Chọn tỉnh (ô chọn hoặc bấm lên bản đồ): kho có sẵn bản đồ tỉnh thì vẽ ngay; chưa có thì kho tự tạo
 *       (hiện tiến độ), xong thì vẽ các xã/phường của tỉnh.
 *   B3. Chọn xã/phường: tô nổi xã đó, phóng to, bật chế độ chấm vị trí.
 *   B4. Bấm vào bản đồ (chỉ nhận điểm NẰM TRONG ranh giới xã) hoặc gõ toạ độ: lấy vĩ độ/kinh độ.
 *
 * API dùng (xem docs/API.md):
 *   GET  {API}/units                      danh sách tỉnh
 *   POST {API}/maps   {scope,...}         có sẵn -> 200 {status:'exists', map}; chưa có -> 202 {job}
 *   GET  {API}/jobs/{id}?wait=15          theo dõi kho tạo bản đồ
 *   GET  {API}/maps/{tên}/geojson         GeoJSON gọn: properties {id, name, key, kind, provinceId, provinceName}
 * Chỉ dùng Leaflet, không cần jQuery. Toạ độ GeoJSON/Leaflet là WGS84.
 */
(function () {
    'use strict';
    var API = (window.KHO_BAN_DO_API || '/api/v1').replace(/\/+$/, '');
    var $ = function (id) { return document.getElementById(id); };

    // ------------------------------------------------------------------ Trạng thái
    var S = {
        tinh: null,        // { id, name }
        xa: null,          // { id, name, feature }
        point: null,       // { lat, lng }
        layerNuoc: null, layerTinh: null, marker: null,
        token: 0           // tăng mỗi lần đổi lựa chọn: kết quả của lựa chọn cũ về muộn thì bỏ qua
    };

    // ------------------------------------------------------------------ Bản đồ nền
    // preferCanvas: ranh giới vẽ bằng canvas nên tỉnh có hàng trăm nghìn điểm vẫn kéo, phóng to mượt.
    var map = L.map('map', { zoomSnap: 0.25, minZoom: 4, preferCanvas: true, zoomControl: false }).setView([16.2, 106.5], 5);
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Phóng to', zoomOutTitle: 'Thu nhỏ' }).addTo(map);
    // Nền OpenStreetMap chỉ hiện khi đã phóng tới cấp xã và chỉ trên đất liền: ở mức nhìn cả Biển Đông nền này ghi tên nước ngoài
    // tại Hoàng Sa, Trường Sa. Hai quần đảo luôn vẽ bằng dữ liệu ranh giới của kho.
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        minZoom: 9, maxZoom: 19, bounds: [[8.5, 102], [23.5, 109.5]], attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    map.attributionControl.setPrefix(false);
    [['Quần đảo Hoàng Sa', 'Đà Nẵng', 17.3, 112.05], ['Quần đảo Trường Sa', 'Khánh Hòa', 11.9, 114.35]].forEach(function (q) {
        L.tooltip({ permanent: true, direction: 'top', className: 'ten-dao', interactive: false }).setLatLng([q[2], q[3]]).setContent('<b>' + q[0] + '</b>(' + q[1] + ')').addTo(map);
    });
    var IT_CHUYEN_DONG = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // bayToi: đưa camera tới một vùng, chừa chỗ cho thanh đường dẫn ở mép trên. Có chuyển động, trừ khi máy người dùng đặt "giảm chuyển động".
    function bayToi(bounds, le) {
        var c = $('crumb'); le = le || 20;
        map.flyToBounds(bounds, { paddingTopLeft: [le, c.offsetTop + c.offsetHeight + 10], paddingBottomRight: [le, le + 8], duration: 0.8, animate: !IT_CHUYEN_DONG });
    }

    // ------------------------------------------------------------------ Gọi API
    function api(method, path, body) {
        return fetch(API + path, {
            method: method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) {
                if (!r.ok) { var e = new Error(d.error || ('Lỗi HTTP ' + r.status)); e.data = d; throw e; }
                return d;
            });
        });
    }
    /**
     * layBanDo: đảm bảo kho có bản đồ cho phạm vi rồi trả GeoJSON.
     * Chưa có -> kho tạo, trang hiện tiến độ (lần đầu một tỉnh có thể mất vài phút; các lần sau tức thì).
     */
    function layBanDo(phamVi, nhan) {
        return api('POST', '/maps', phamVi).then(function (r) {
            if (r.status === 'exists') return r.map;
            return theoDoi(r.job, nhan);
        }).then(function (m) {
            setProgress(null);
            return api('GET', '/maps/' + encodeURIComponent(m.name) + '/geojson');
        });
    }
    function theoDoi(job, nhan) {
        setProgress(job.progress.done / Math.max(1, job.progress.total), 'Kho đang tạo bản đồ ' + nhan + ' lần đầu: ' + job.progress.done + '/' + job.progress.total);
        if (job.status === 'done') return Promise.resolve(job.map);
        if (job.status === 'error') return Promise.reject(new Error('Kho tạo bản đồ lỗi: ' + job.error));
        return api('GET', '/jobs/' + job.id + '?wait=15').then(function (j) { return theoDoi(j, nhan); });
    }

    // ------------------------------------------------------------------ Giao diện phụ
    function status(text, isErr) { var s = $('status'); s.textContent = text || ''; s.className = 'field-msg' + (isErr ? ' err' : ''); }
    function setProgress(frac, text) {
        $('prog').hidden = frac === null;
        if (frac !== null) { $('progBar').style.transform = 'scaleX(' + frac + ')'; status(text); }
    }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    // Đường dẫn phía trên bản đồ: bấm để quay lại cấp trên. Kèm đánh dấu bước nào đã xong ở bảng bên trái.
    function renderCrumb() {
        var h = S.tinh ? '<button type="button" data-go="nuoc">Việt Nam</button><i></i>' : '<b>Việt Nam</b>';
        if (S.tinh) h += S.xa ? '<button type="button" data-go="tinh">' + esc(S.tinh.name) + '</button><i></i><b>' + esc(S.xa.name) + '</b>' : '<b>' + esc(S.tinh.name) + '</b>';
        $('crumb').innerHTML = h;
        $('b1').classList.toggle('done', !!S.tinh); $('b2').classList.toggle('done', !!S.xa); $('b3').classList.toggle('done', !!S.point);
    }
    $('crumb').addEventListener('click', function (e) {
        var a = e.target.closest('[data-go]'); if (!a) return;
        if (a.dataset.go === 'nuoc') veCaNuoc(); else if (S.tinh) chonTinh(S.tinh.id);
    });
    function renderOut() {
        $('b3').classList.toggle('done', !!S.point);
        $('out').textContent = JSON.stringify({
            tinh: S.tinh ? { id: S.tinh.id, ten: S.tinh.name } : null,
            xa: S.xa ? { id: S.xa.id, ten: S.xa.name } : null,
            viDo: S.point ? S.point.lat : null,
            kinhDo: S.point ? S.point.lng : null
        }, null, 2);
    }

    $('btnCopy').addEventListener('click', function () {
        var b = this, text = $('out').textContent;
        function xong(t) { b.textContent = t; setTimeout(function () { b.textContent = 'Sao chép'; }, 1600); }
        // Trình duyệt chặn clipboard (trang không chạy HTTPS chẳng hạn) thì bôi đen sẵn nội dung để người dùng tự chép.
        function chonTay() { var r = document.createRange(), s = getSelection(); r.selectNodeContents($('out')); s.removeAllRanges(); s.addRange(r); xong(document.execCommand('copy') ? 'Đã sao chép' : 'Bấm Ctrl + C'); }
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { xong('Đã sao chép'); }, chonTay); else chonTay();
    });

    // ------------------------------------------------------------------ B1. Cả nước
    var VIEN = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? '#8fcfc5' : '#2d5a6b';      // màu đường ranh theo nền tối / sáng
    var STYLE_TINH = { color: VIEN, weight: 1, fillColor: '#2f8f8c', fillOpacity: 0.85 };
    function veCaNuoc() {
        var tk = ++S.token;
        S.tinh = S.xa = S.point = null; xoaGhim(); batChamViTri(false);
        $('selTinh').value = ''; resetXa('Chọn tỉnh trước'); renderCrumb(); renderOut();
        if (S.layerTinh) { map.removeLayer(S.layerTinh); S.layerTinh = null; }
        if (S.layerNuoc) { S.layerNuoc.addTo(map); bayToi(S.layerNuoc.getBounds()); status('Chọn một tỉnh trong danh sách hoặc bấm lên bản đồ.'); return; }
        status('Đang tải bản đồ cả nước…');
        layBanDo({ scope: 'country' }, 'cả nước').then(function (geo) {
            if (tk !== S.token) return;
            S.layerNuoc = L.geoJSON(geo, {
                style: STYLE_TINH,
                onEachFeature: function (f, l) {
                    l.bindTooltip(f.properties.name, { sticky: true });
                    l.on('mouseover', function () { l.setStyle({ fillColor: '#f5c04a', fillOpacity: 0.9 }); });
                    l.on('mouseout', function () { l.setStyle(STYLE_TINH); });
                    l.on('click', function () { if (f.properties.id) chonTinh(f.properties.id); });
                }
            }).addTo(map);
            bayToi(S.layerNuoc.getBounds());
            status('Chọn một tỉnh trong danh sách hoặc bấm lên bản đồ.');
        }).catch(function (e) { status(e.message, true); });
    }

    // ------------------------------------------------------------------ B2. Tỉnh
    var STYLE_XA = { color: VIEN, weight: 0.9, fillColor: '#2f8f8c', fillOpacity: 0.5 };
    function chonTinh(id) {
        var p = DS_TINH.find(function (x) { return x.id === Number(id); });
        if (!p) return;
        var tk = ++S.token;
        S.tinh = { id: p.id, name: p.name }; S.xa = S.point = null;
        xoaGhim(); batChamViTri(false); $('selTinh').value = String(p.id);
        resetXa('Đang tải…'); renderCrumb(); renderOut();
        if (S.layerNuoc) map.removeLayer(S.layerNuoc);
        if (S.layerTinh) { map.removeLayer(S.layerTinh); S.layerTinh = null; }
        status('Đang tải bản đồ ' + p.name + '…');
        layBanDo({ scope: 'province', province: p.id }, p.name).then(function (geo) {
            if (tk !== S.token) return;   // người dùng đã chọn tỉnh khác trong lúc chờ
            S.layerTinh = L.geoJSON(geo, {
                style: STYLE_XA,
                onEachFeature: function (f, l) {
                    l.bindTooltip(f.properties.name, { sticky: true });
                    l.on('mouseover', function () { if (!S.xa) l.setStyle({ fillColor: '#f5c04a', fillOpacity: 0.7 }); });
                    l.on('mouseout', function () { if (!S.xa) l.setStyle(STYLE_XA); });
                    l.on('click', function (e) {
                        // Đang chấm vị trí trong xã đã chọn thì để sự kiện bấm cho bản đồ xử lý.
                        if (S.xa && S.xa.id === f.properties.id) return;
                        L.DomEvent.stop(e); chonXa(f.properties.id);
                    });
                }
            }).addTo(map);
            bayToi(S.layerTinh.getBounds());
            // Ô chọn xã lấy từ chính bản đồ (bảo đảm xã nào chọn được cũng có ranh giới).
            var ds = geo.features.map(function (f) { return f.properties; }).filter(function (x) { return x.id; })
                .sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
            $('selXa').innerHTML = '<option value="">Chọn trong ' + ds.length + ' xã, phường</option>' +
                ds.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
            $('selXa').disabled = false;
            status('Chọn xã, phường trong danh sách hoặc bấm lên bản đồ.');
        }).catch(function (e) { if (tk === S.token) { status(e.message, true); resetXa('Không tải được'); } });
    }
    function resetXa(text) { $('selXa').innerHTML = '<option value="">' + esc(text) + '</option>'; $('selXa').disabled = true; }

    // ------------------------------------------------------------------ B3. Xã
    function chonXa(id) {
        if (!S.layerTinh) return;
        var found = null;
        S.layerTinh.eachLayer(function (l) {
            var hit = l.feature.properties.id === Number(id);
            l.setStyle(hit ? { color: '#e08a00', weight: 3.5, fillColor: '#f5c04a', fillOpacity: 0.16 } : { color: '#0d4150', weight: 0.6, fillColor: '#5f7b85', fillOpacity: 0.16 });
            if (hit) { found = l; l.bringToFront(); }
        });
        if (!found) return;
        S.xa = { id: found.feature.properties.id, name: found.feature.properties.name, feature: found.feature };
        $('selXa').value = String(S.xa.id);
        // Ghim cũ nằm ngoài xã mới thì bỏ.
        if (S.point && !trongXa(S.point.lat, S.point.lng)) { S.point = null; xoaGhim(); }
        bayToi(found.getBounds(), 40);
        batChamViTri(true); renderCrumb(); renderOut();
        status('');
    }

    // ------------------------------------------------------------------ B4. Chấm vị trí
    var GHIM = '<svg viewBox="0 0 34 44"><path d="M17 1.5a14 14 0 0 0-14 14C3 26 17 42.5 17 42.5S31 26 31 15.5a14 14 0 0 0-14-14z"/><circle cx="17" cy="15.5" r="5.2"/></svg>';
    function batChamViTri(on) {
        map.getContainer().classList.toggle('picking', !!on);
        ['Lat', 'Lng'].forEach(function (k) { $('txt' + k).disabled = !on; loi(k, ''); if (!on) $('txt' + k).value = ''; });
        msg('', '');
    }
    map.on('click', function (e) {
        if (!S.xa) return;
        datViTri(e.latlng.lat, e.latlng.lng, true);
    });
    function datViTri(lat, lng, fromMap) {
        if (!trongXa(lat, lng)) { msg('err', 'Điểm này nằm ngoài ranh giới ' + S.xa.name + '. Hãy chọn trong vùng viền vàng.'); return false; }
        lat = Math.round(lat * 1e6) / 1e6; lng = Math.round(lng * 1e6) / 1e6;
        S.point = { lat: lat, lng: lng };
        if (!S.marker) {
            S.marker = L.marker([lat, lng], { draggable: true, autoPan: true, title: 'Kéo để chỉnh vị trí', icon: L.divIcon({ className: 'ghim roi', iconSize: [34, 44], iconAnchor: [17, 43], html: GHIM }) }).addTo(map);
            S.marker.on('dragend', function () {
                var p = S.marker.getLatLng();
                if (!datViTri(p.lat, p.lng, true) && S.point) S.marker.setLatLng([S.point.lat, S.point.lng]);   // kéo ra ngoài -> trả về chỗ cũ
            });
        } else S.marker.setLatLng([lat, lng]);
        if (fromMap) { $('txtLat').value = lat.toFixed(6); $('txtLng').value = lng.toFixed(6); }
        loi('Lat', ''); loi('Lng', '');
        msg('ok', 'Đã chọn vị trí trong ' + S.xa.name + '.');
        renderOut();
        return true;
    }
    function xoaGhim() { if (S.marker) { map.removeLayer(S.marker); S.marker = null; } }
    function msg(kind, text) { var m = $('coordMsg'); m.className = 'field-msg' + (kind ? ' ' + kind : ''); m.textContent = text; }

    // Ô nhập toạ độ: lúc gõ chỉ nhận số và một dấu chấm; rời ô thì kiểm khoảng giá trị, báo lỗi ngay dưới ô sai.
    var KHOANG = { Lat: [6, 24, 'Vĩ độ ở Việt Nam từ 6 đến 24.'], Lng: [102, 118, 'Kinh độ ở Việt Nam từ 102 đến 118.'] };
    ['Lat', 'Lng'].forEach(function (k) {
        var o = $('txt' + k);
        o.addEventListener('input', function () {
            var v = o.value.replace(/,/g, '.').replace(/[^\d.]/g, '').replace(/^\.+/, '').replace(/(\..*)\./g, '$1').replace(/^(\d{3})\d+/, '$1').replace(/(\.\d{7})\d+$/, '$1');
            if (v !== o.value) o.value = v;
            loi(k, ''); msg('', '');
        });
        o.addEventListener('change', apDungToaDo);
        o.addEventListener('keydown', function (e) { if (e.key === 'Enter') apDungToaDo(); });
    });
    function loi(k, text) { $('f' + k).classList.toggle('bad', !!text); var m = $('msg' + k); m.className = 'field-msg' + (text ? ' err' : ''); m.textContent = text; if (text) $('txt' + k).setAttribute('aria-invalid', 'true'); else $('txt' + k).removeAttribute('aria-invalid'); }
    function kiemO(k) {
        var v = $('txt' + k).value, r = KHOANG[k]; if (!v) return null;
        if (!/^\d{1,3}(\.\d{1,7})?$/.test(v) || +v < r[0] || +v > r[1]) { loi(k, r[2]); return null; }
        loi(k, ''); return +v;
    }
    function apDungToaDo() {
        var lat = kiemO('Lat'), lng = kiemO('Lng');
        if (lat !== null && lng !== null && datViTri(lat, lng, false)) { map.panTo([lat, lng]); return; }
        // Toạ độ gõ vào chưa dùng được: bỏ vị trí cũ để dữ liệu gửi đi không lệch với ô nhập.
        S.point = null; xoaGhim(); renderOut();
    }

    // trongXa: điểm có nằm trong (Multi)Polygon của xã không - thuật toán tia (ray casting), tính cả lỗ trong vùng.
    function trongXa(lat, lng) {
        if (!S.xa) return false;
        var g = S.xa.feature.geometry;
        var polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        return polys.some(function (rings) {
            if (!trongVong(rings[0], lng, lat)) return false;
            for (var i = 1; i < rings.length; i++) if (trongVong(rings[i], lng, lat)) return false;   // rơi vào lỗ
            return true;
        });
    }
    function trongVong(ring, x, y) {
        var inside = false;
        for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    // ------------------------------------------------------------------ Khởi động
    var DS_TINH = [];
    $('selTinh').addEventListener('change', function () { if (this.value) chonTinh(this.value); else veCaNuoc(); });
    $('selXa').addEventListener('change', function () { if (this.value) chonXa(this.value); });
    api('GET', '/units').then(function (d) {
        DS_TINH = d.provinces.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
        $('selTinh').innerHTML = '<option value="">Cả nước</option>' +
            DS_TINH.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
        $('selTinh').disabled = false;
        veCaNuoc();
    }).catch(function (e) { status('Không gọi được API kho bản đồ (' + API + '): ' + e.message, true); });
})();
