/**
 * static-api.js - Giả lập API Kho bản đồ bằng file JSON tĩnh để ví dụ chon-vi-tri.html chạy được trên GitHub Pages.
 * Chỉ dùng được các bản đồ ĐÃ CÓ trong kho (api/maps.json); không tạo bản đồ mới (Pages không có server).
 * Trang ví dụ đặt window.KHO_BAN_DO_API = '/__static__' để bật chế độ này.
 */
(function () {
    'use strict';
    var BASE = '/__static__';
    var realFetch = window.fetch.bind(window);

    function json(status, body) {
        return Promise.resolve(new Response(JSON.stringify(body), { status: status, headers: { 'Content-Type': 'application/json' } }));
    }
    function danhMuc() {
        return realFetch('../api/maps.json').then(function (r) {
            if (!r.ok) throw new Error('Không đọc được api/maps.json (HTTP ' + r.status + ')');
            return r.json();
        });
    }

    window.fetch = function (url, opt) {
        url = String(url);
        if (url.indexOf(BASE) !== 0) return realFetch(url, opt);
        var path = url.slice(BASE.length).split('?')[0];
        var method = ((opt && opt.method) || 'GET').toUpperCase();
        var m;

        if (method === 'GET' && path === '/units') return realFetch('../api/units.json');

        if (method === 'GET' && (m = /^\/maps\/([A-Za-z0-9_]+)\/geojson$/.exec(path))) {
            return realFetch('../api/maps/' + m[1] + '.geojson');
        }

        if (method === 'POST' && path === '/maps') {
            var body = {};
            try { body = JSON.parse(opt.body || '{}'); } catch (e) { /* bỏ qua */ }
            var sig = body.scope === 'country' ? 'country'
                : body.scope === 'province' ? 'province:' + Number(body.province) : '';
            return danhMuc().then(function (d) {
                var found = d.maps.filter(function (x) { return x.scope && x.scope.signature === sig; })[0];
                if (found) return json(200, { status: 'exists', map: found });
                return json(404, {
                    error: 'Bản đồ này chưa có trong kho. Bản xem công khai chỉ dùng được bản đồ đã tạo sẵn: '
                        + d.maps.map(function (x) { return x.name; }).join(', ')
                        + '. Muốn có thêm, hãy tạo bằng tool rồi chạy PUBLISH_GIT.bat.'
                });
            }).catch(function (e) { return json(502, { error: e.message }); });
        }

        return json(404, { error: 'Chế độ xem tĩnh không hỗ trợ ' + method + ' ' + path });
    };
})();
