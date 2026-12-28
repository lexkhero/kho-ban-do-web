/*!
 * embed-code.js - Sinh "mã nhúng" (HTML + JS) để dán bản đồ sang trang của dự án khác, theo hai cách: jQuery Mapael và Leaflet.
 * Tách từ app.js. Nội dung mã sinh ra giữ nguyên như trước, chỉ thêm một đoạn cho bản đồ có Hoàng Sa, Trường Sa (xem leafletSnippet).
 *   EmbedCode.use(S)            : trao trạng thái của trang (S.maps, S.layout) để tra thông tin bản đồ
 *   EmbedCode.code(tên, loại)   : chuỗi mã nhúng, loại = 'mapael' | 'leaflet'
 *   EmbedCode.options(bản đồ)   : cấu hình $.fn.mapael dùng cho chế độ xem Mapael trong tool
 *   EmbedCode.bindWheel(khung)  : zoom bằng con lăn cho bản đồ Mapael
 */
(function (root) {
    'use strict';

    var S = { maps: [], layout: null };
    // Bảng màu xoay vòng để tô các xã/phường: đơn vị thứ i dùng PALETTE[i % số_màu].
    var PALETTE = ['#14b8a6', '#6366f1', '#f59e0b', '#ec4899', '#22c55e', '#0ea5e9', '#f97316', '#a855f7', '#84cc16', '#ef4444'];
    // esc: mã hoá ký tự HTML đặc biệt (& < > " ') thành &amp; &lt; ... BẮT BUỘC dùng khi chèn text vào chuỗi HTML
    // (innerHTML) để chống XSS - nếu không, tên đơn vị chứa <script> sẽ bị trình duyệt chạy như code.
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    // Địa chỉ ô nền ({s} {x} {y} {z} được Leaflet thay: máy chủ phụ, cột, hàng, mức zoom). Khai báo chung một chỗ ở BASES trong stage.js.
    var URL_DUONG = root.BanDoStage.BASES.duong.url, URL_VE_TINH = root.BanDoStage.BASES.vetinh.url;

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
        // Bản đồ có Hoàng Sa, Trường Sa: nền OpenStreetMap, Google ghi tên nước ngoài ở đó nên không lấy ảnh nền cho hai quần đảo.
        var xa = !!(m.view && m.view.bbox[2] > 110.5), vung = xa ? 'vungNen' : 'ranhGioi';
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
            ''
        ].concat(xa ? [
            '        // Nền OpenStreetMap, Google ghi tên nước ngoài ở Hoàng Sa, Trường Sa: hai quần đảo chỉ vẽ bằng ranh giới của mình, không lấy ảnh nền',
            "        var vungNen = { type: 'MultiPolygon', coordinates: [] };",
            '        (ranhGioi.features || [ranhGioi]).forEach(function (f) {',
            '            f.geometry.coordinates.forEach(function (p) {',
            '                var kinhDo = p[0][0][0], viDo = p[0][0][1];',
            '                if (kinhDo < 110.5 && !(kinhDo > 108 && viDo < 9.4)) vungNen.coordinates.push(p);',
            '            });',
            '        });',
            ''
        ] : [], [
            '        // Nền bản đồ / vệ tinh chỉ vẽ bên trong ranh giới',
            '        var nen = {',
            "            'Bản đồ': L.TileLayer.boundaryCanvas('" + URL_DUONG + "', { boundary: " + vung + ", maxZoom: 19 }),",
            "            'Vệ tinh': L.TileLayer.boundaryCanvas('" + URL_VE_TINH + "', { boundary: " + vung + ", maxZoom: 20, subdomains: '0123' })",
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
        ]).join('\n');
    }

    root.EmbedCode = {
        use: function (state) { S = state; },
        code: function (name, kind) { return kind === 'leaflet' ? leafletSnippet(name) : mapaelSnippet(name); },
        options: mapaelOptions, bindWheel: bindMapaelWheel
    };
})(window);
