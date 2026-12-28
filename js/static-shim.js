/* static-shim.js - sinh tự động bởi tools/build-pages.js (2026-12-28 08:54). Bản xem trên GitHub Pages. */
(function () {
    'use strict';
    window.KHO_STATIC = true;
    var HEALTH = {"ok":true,"layout":{"geojson":"js/data-map/{n}.js","convert":"js/data-map/ConvertToaDo_{n}.js","mapael":"lib/jQuery-Mapael-2.2.0/js/maps/{n}.js"},"built":"28/12/2026"};
    var realFetch = window.fetch.bind(window);
    function json(obj, status) { return Promise.resolve(new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } })); }
    window.fetch = function (url, opt) {
        if (typeof url === 'string') {
            var m;
            if (url === '/api/health') return json(HEALTH);
            if (url === '/api/maps') url = 'data/maps.json';
            else if ((m = url.match(/^\/api\/maps\/([A-Za-z0-9_]+)\/view\/(fit|full)(\?.*)?$/))) url = 'data/view/' + m[1] + '.' + m[2] + '.json' + (m[3] || '');
            else if (url.indexOf('/api/') === 0) return json({ error: 'Trang này chỉ để xem và tải bản đồ có sẵn.' }, 403);
            else if (url.charAt(0) === '/') url = url.slice(1);
        }
        return realFetch(url, opt);
    };
})();
