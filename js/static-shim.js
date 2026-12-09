/* static-shim.js - sinh tự động bởi tools/build-pages.js (2026-12-09 13:57). Bản xem trên GitHub Pages. */
(function () {
    'use strict';
    window.KHO_STATIC = true;
    var HEALTH = {"ok":true,"root":"GitHub Pages","node":"-","vietbando":"-","hasUnits":true,"layout":{"geojson":"js/data-map/{n}.js","convert":"js/data-map/ConvertToaDo_{n}.js","mapael":"lib/jQuery-Mapael-2.2.0/js/maps/{n}.js"},"defaultLevel":18};
    var realFetch = window.fetch.bind(window);
    function json(obj, status) { return Promise.resolve(new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } })); }
    window.fetch = function (url, opt) {
        if (typeof url === 'string') {
            var m;
            if (url === '/api/health') return json(HEALTH);
            if (url === '/api/maps') url = 'data/maps.json';
            else if ((m = url.match(/^\/api\/maps\/([A-Za-z0-9_]+)\/preview$/))) url = 'data/preview/' + m[1] + '.json';
            else if (url.indexOf('/api/') === 0) return json({ error: 'Bản xem trên GitHub Pages chỉ để xem và tải bản đồ. Tạo bản đồ mới bằng tool trên máy.' }, 403);
            else if (url.charAt(0) === '/') url = url.slice(1);
        }
        return realFetch(url, opt);
    };
    if (location.hash === '#create') history.replaceState(null, '', '#list');
    var css = '#tabBtnCreate,#tab-create,#btnRegen,#serverStatus,#offlineBanner,#btnRefreshUnits,[data-goto="create"],a[href*="demo-3d.html"]{display:none!important}' +
        '.static-note{background:#eef6f3;color:#1f5f4a;border-bottom:1px solid #d5e8e0;font-size:13px;padding:6px 16px;text-align:center}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    document.addEventListener('DOMContentLoaded', function () {
        var n = document.createElement('div'); n.className = 'static-note';
        n.innerHTML = 'Bản xem trên GitHub Pages: xem và tải các bản đồ có sẵn. Danh mục cho dự án khác: <a href="api/maps.json">api/maps.json</a>. Cập nhật 2026-12-09 13:57.';
        var h = document.querySelector('header'); if (h && h.parentNode) h.parentNode.insertBefore(n, h.nextSibling); else document.body.insertBefore(n, document.body.firstChild);
    });
})();
