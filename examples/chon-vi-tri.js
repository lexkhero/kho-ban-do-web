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
    var map = L.map('map', { zoomSnap: 0.25, preferCanvas: false }).setView([16.2, 106.5], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; OpenStreetMap'
    }).addTo(map);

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
    function status(text, isErr) { var s = $('status'); s.textContent = text || ''; s.className = 'status' + (isErr ? ' err' : ''); }
    function setProgress(frac, text) {
        $('prog').hidden = frac === null;
        if (frac !== null) { $('progBar').style.width = Math.round(frac * 100) + '%'; status(text); }
    }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function renderCrumb() {
        var h = '<a data-go="nuoc">Việt Nam</a>';
        if (S.tinh) h += ' › <a data-go="tinh">' + esc(S.tinh.name) + '</a>';
        if (S.xa) h += ' › <b>' + esc(S.xa.name) + '</b>';
        $('crumb').innerHTML = h;
    }
    $('crumb').addEventListener('click', function (e) {
        var a = e.target.closest('[data-go]'); if (!a) return;
        if (a.dataset.go === 'nuoc') veCaNuoc(); else if (S.tinh) chonTinh(S.tinh.id);
    });
    function renderOut() {
        $('out').textContent = JSON.stringify({
            tinh: S.tinh ? { id: S.tinh.id, ten: S.tinh.name } : null,
            xa: S.xa ? { id: S.xa.id, ten: S.xa.name } : null,
            viDo: S.point ? S.point.lat : null,
            kinhDo: S.point ? S.point.lng : null
        }, null, 2);
    }

    // ------------------------------------------------------------------ B1. Cả nước
    var STYLE_TINH = { color: '#0f6b5c', weight: 1, fillColor: '#2bb5a0', fillOpacity: 0.35 };
    function veCaNuoc() {
        var tk = ++S.token;
        S.tinh = S.xa = S.point = null; xoaGhim(); batChamViTri(false);
        $('selTinh').value = ''; resetXa('Chọn tỉnh trước'); renderCrumb(); renderOut();
        if (S.layerTinh) { map.removeLayer(S.layerTinh); S.layerTinh = null; }
        if (S.layerNuoc) { S.layerNuoc.addTo(map); map.fitBounds(S.layerNuoc.getBounds()); status('Chọn một tỉnh/thành trên danh sách hoặc bấm lên bản đồ.'); return; }
        status('Đang tải bản đồ cả nước…');
        layBanDo({ scope: 'country' }, 'cả nước').then(function (geo) {
            if (tk !== S.token) return;
            S.layerNuoc = L.geoJSON(geo, {
                style: STYLE_TINH,
                onEachFeature: function (f, l) {
                    l.bindTooltip(f.properties.name, { sticky: true });
                    l.on('mouseover', function () { l.setStyle({ fillOpacity: 0.6 }); });
                    l.on('mouseout', function () { l.setStyle({ fillOpacity: 0.35 }); });
                    l.on('click', function () { if (f.properties.id) chonTinh(f.properties.id); });
                }
            }).addTo(map);
            map.fitBounds(S.layerNuoc.getBounds());
            status('Chọn một tỉnh/thành trên danh sách hoặc bấm lên bản đồ.');
        }).catch(function (e) { status(e.message, true); });
    }

    // ------------------------------------------------------------------ B2. Tỉnh
    var STYLE_XA = { color: '#0f6b5c', weight: 0.8, fillColor: '#2bb5a0', fillOpacity: 0.25 };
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
                    l.on('click', function (e) {
                        // Đang chấm vị trí trong xã đã chọn thì để sự kiện bấm cho bản đồ xử lý.
                        if (S.xa && S.xa.id === f.properties.id) return;
                        L.DomEvent.stop(e); chonXa(f.properties.id);
                    });
                }
            }).addTo(map);
            map.fitBounds(S.layerTinh.getBounds());
            // Ô chọn xã lấy từ chính bản đồ (bảo đảm xã nào chọn được cũng có ranh giới).
            var ds = geo.features.map(function (f) { return f.properties; }).filter(function (x) { return x.id; })
                .sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
            $('selXa').innerHTML = '<option value="">-- Chọn xã/phường (' + ds.length + ') --</option>' +
                ds.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
            $('selXa').disabled = false;
            status('Chọn xã/phường trên danh sách hoặc bấm lên bản đồ.');
        }).catch(function (e) { if (tk === S.token) { status(e.message, true); resetXa('Không tải được'); } });
    }
    function resetXa(text) { $('selXa').innerHTML = '<option value="">' + esc(text) + '</option>'; $('selXa').disabled = true; }

    // ------------------------------------------------------------------ B3. Xã
    function chonXa(id) {
        if (!S.layerTinh) return;
        var found = null;
        S.layerTinh.eachLayer(function (l) {
            var hit = l.feature.properties.id === Number(id);
            l.setStyle(hit ? { color: '#f2b705', weight: 3, fillColor: '#ffe28a', fillOpacity: 0.25 } : { color: '#0f6b5c', weight: 0.6, fillColor: '#94a3b8', fillOpacity: 0.12 });
            if (hit) { found = l; l.bringToFront(); }
        });
        if (!found) return;
        S.xa = { id: found.feature.properties.id, name: found.feature.properties.name, feature: found.feature };
        $('selXa').value = String(S.xa.id);
        // Ghim cũ nằm ngoài xã mới thì bỏ.
        if (S.point && !trongXa(S.point.lat, S.point.lng)) { S.point = null; xoaGhim(); }
        map.fitBounds(found.getBounds(), { padding: [20, 20] });
        batChamViTri(true); renderCrumb(); renderOut();
        status('Bấm vào bên trong ranh giới ' + S.xa.name + ' để chấm vị trí.');
    }

    // ------------------------------------------------------------------ B4. Chấm vị trí
    function batChamViTri(on) {
        map.getContainer().classList.toggle('picking', !!on);
        ['txtLat', 'txtLng'].forEach(function (k) { $(k).disabled = !on; if (!on) $(k).value = ''; });
        if (!on) msg('', '');
    }
    map.on('click', function (e) {
        if (!S.xa) return;
        datViTri(e.latlng.lat, e.latlng.lng, true);
    });
    function datViTri(lat, lng, fromMap) {
        if (!trongXa(lat, lng)) { msg('err', 'Điểm nằm ngoài ranh giới ' + S.xa.name + '.'); return false; }
        lat = Math.round(lat * 1e6) / 1e6; lng = Math.round(lng * 1e6) / 1e6;
        S.point = { lat: lat, lng: lng };
        if (!S.marker) {
            S.marker = L.marker([lat, lng], { draggable: true }).addTo(map);
            S.marker.on('dragend', function () {
                var p = S.marker.getLatLng();
                if (!datViTri(p.lat, p.lng, true) && S.point) S.marker.setLatLng([S.point.lat, S.point.lng]);   // kéo ra ngoài -> trả về chỗ cũ
            });
        } else S.marker.setLatLng([lat, lng]);
        if (fromMap) { $('txtLat').value = lat.toFixed(6); $('txtLng').value = lng.toFixed(6); }
        msg('ok', 'Đã chọn vị trí trong ' + S.xa.name + '.');
        renderOut();
        return true;
    }
    function xoaGhim() { if (S.marker) { map.removeLayer(S.marker); S.marker = null; } }
    function msg(kind, text) { var m = $('coordMsg'); m.className = 'field-msg' + (kind ? ' ' + kind : ''); m.textContent = text; }

    // Ô nhập toạ độ: chỉ cho gõ số, dấu chấm, dấu trừ; kiểm tra khoảng giá trị và phải nằm trong xã.
    var RX_SO = /^-?\d{1,3}(\.\d{1,7})?$/;
    ['txtLat', 'txtLng'].forEach(function (k) {
        $(k).addEventListener('input', function () {
            var v = this.value.replace(',', '.').replace(/[^\d.\-]/g, '');
            if (v !== this.value) this.value = v;
        });
        $(k).addEventListener('change', apDungToaDo);
        $(k).addEventListener('keydown', function (e) { if (e.key === 'Enter') apDungToaDo(); });
    });
    function apDungToaDo() {
        var a = $('txtLat').value.trim(), b = $('txtLng').value.trim();
        if (!a || !b) { msg('', ''); return; }
        if (!RX_SO.test(a) || !RX_SO.test(b)) { msg('err', 'Toạ độ là số thập phân, dùng dấu chấm, tối đa 7 chữ số lẻ.'); return; }
        var lat = Number(a), lng = Number(b);
        if (lat < 6 || lat > 24) { msg('err', 'Vĩ độ ở Việt Nam trong khoảng 6 - 24.'); return; }
        if (lng < 102 || lng > 118) { msg('err', 'Kinh độ ở Việt Nam trong khoảng 102 - 118.'); return; }
        if (datViTri(lat, lng, false)) map.panTo([lat, lng]);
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
        $('selTinh').innerHTML = '<option value="">-- Cả nước (chọn tỉnh/thành) --</option>' +
            DS_TINH.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
        $('selTinh').disabled = false;
        veCaNuoc();
    }).catch(function (e) { status('Không gọi được API kho bản đồ (' + API + '): ' + e.message, true); });
})();
