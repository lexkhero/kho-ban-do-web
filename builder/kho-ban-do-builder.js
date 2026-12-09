/* kho-ban-do-builder.js - sinh tự động bởi tools/build-pages.js (2026-12-09 14:20). Bộ dựng 3 file bản đồ, GIỐNG HỆT tool. */
'use strict';
const MB = (function () { var module = { exports: {} };
/*!
 * map-builder.js - Chuyển Polygon ranh giới (lng,lat) thành dữ liệu cho dự án bản đồ.
 * Chạy được cả trên trình duyệt (window.MapBuilder) lẫn Node (require) để dùng chung và kiểm thử.
 *
 * Thuật toán giữ nguyên quy ước của ConvertToaDo_*.js trong dự án:
 *  - Chiếu Web Mercator (TILE_SIZE = 256), tịnh tiến về góc trên-trái của bounding box chung, nhân 1000,
 *    làm tròn 2 chữ số thập phân.
 *  - Mỗi đơn vị -> 1 chuỗi path "M x,y x,y ... z" (nhiều vòng nối bằng dấu cách).
 *  - width/height của file Mapael = kích thước bounding box sau khi nhân 1000.
 */
// ======================================================================
// HƯỚNG DẪN ĐỌC FILE NÀY (dành cho người mới)
// ----------------------------------------------------------------------
// File này là "bộ máy tính toán" thuần tuý: nhận toạ độ ranh giới (kinh độ, vĩ độ) -> trả về
// nội dung của 3 file bản đồ. KHÔNG đọc/ghi file, KHÔNG gọi mạng, KHÔNG đụng giao diện.
// Vì vậy nó chạy được ở hai nơi:
//   - Trình duyệt: app.js gọi MapBuilder.build(...) (sau khi lấy ranh giới qua server.js)
//   - Node.js: server.js dùng MB.isValidMapName, và thư mục test/ dùng để kiểm thử
//
// QUY TRÌNH TÍNH (hàm build):
//   1. Mỗi đơn vị hành chính  -> 1 GeoJSON Feature (Name = tên, Name_2 = khoá không dấu)
//   2. Chiếu từng điểm (kinh độ, vĩ độ) sang toạ độ phẳng x,y bằng phép chiếu Web Mercator
//   3. Quét mọi điểm để tìm khung bao nhỏ nhất (minX, minY, maxX, maxY)
//   4. Tịnh tiến về góc trên-trái của khung (x - minX), nhân 1000, làm tròn 2 số lẻ
//   5. Ghép thành chuỗi path SVG "M x,y x,y ... z" cho mỗi đơn vị  -> dữ liệu Mapael
//   6. Các hàm render* đổ dữ liệu vào các file mẫu (templates/*.tpl.js) -> nội dung file cuối
// ======================================================================
//
// Mẫu "UMD" (Universal Module Definition): một file dùng được cả trong Node lẫn trình duyệt.
// Cả file là MỘT hàm tự gọi ngay: (function (root, factory) {...}(giá_trị_root, hàm_factory));
//   root    = đối tượng toàn cục (trình duyệt: self/window; Node: this)
//   factory = hàm tạo ra object chứa các hàm công khai (xem lệnh return ở cuối file)
(function (root, factory) {
    // Trong Node có biến 'module' -> xuất factory() qua module.exports (để require() lấy được).
    // Trong trình duyệt không có 'module' -> gắn vào window.MapBuilder (app.js dùng window.MapBuilder).
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.MapBuilder = factory();
// Phần gọi hàm: truyền root = self (trình duyệt) hoặc this (Node), và hàm factory ngay bên dưới.
}(typeof self !== 'undefined' ? self : this, function () {
    // Chế độ nghiêm ngặt: biến chưa khai báo sẽ báo lỗi thay vì âm thầm tạo biến toàn cục.
    'use strict';

    // Kích thước (pixel) của 1 ô bản đồ (tile) trong hệ Web Mercator của Google/OSM. Chuẩn là 256.
    // Dùng làm "thước đo" để đổi kinh độ/vĩ độ ra toạ độ phẳng.
    var TILE_SIZE = 256;
    // Hệ số phóng đại 1000 để toạ độ phẳng không quá nhỏ (đúng quy ước của các file ConvertToaDo_* cũ).
    var SCALE = 1000;

    /** Bỏ dấu tiếng Việt (giữ hoa/thường nếu giuHoaThuong = true) - cùng hành vi BoDauTiengViet trong Lee.js */
    // boDau: bỏ dấu tiếng Việt. Cách làm:
    //   normalize('NFD')   : tách chữ có dấu thành chữ gốc + dấu rời (vd 'ễ' -> 'e' + dấu mũ + dấu ngã)
    //   replace(/[dấu rời]/g, '') : xoá các dấu rời (dải ký tự U+0300 đến U+036F)
    //   'đ'/'Đ' không tách được bằng NFD nên phải thay riêng thành 'd'/'D'
    // Tham số giuHoaThuong = true thì giữ nguyên hoa/thường, ngược lại đổi hết sang chữ thường.
    function boDau(text, giuHoaThuong) {
        // String(...) ép về chuỗi; null/undefined -> '' để hàm không bao giờ ném lỗi.
        var s = String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'D');
        // Toán tử ba ngôi: điều_kiện ? nếu_đúng : nếu_sai.
        return giuHoaThuong ? s : s.toLowerCase();
    }

    /** "Xã Nghĩa Hưng" -> "xa_nghia_hung" (Name_2 trong GeoJSON và khoá trong elems của Mapael) */
    // slug: tạo khoá viết thường, không dấu, nối bằng gạch dưới. Các bước nối chuỗi (chain):
    //   trim() cắt khoảng trắng 2 đầu -> toLowerCase() -> boDau() -> split(/\s+/) tách theo khoảng trắng
    //   -> join('_') nối bằng '_' -> replace(/[^a-z0-9_]/g, '') xoá mọi ký tự không phải chữ/số/gạch dưới.
    // Ví dụ: 'Xã Nghĩa Hưng' -> 'xa_nghia_hung'
    function slug(name) {
        return boDau(String(name).trim().toLowerCase()).split(/\s+/).join('_').replace(/[^a-z0-9_]/g, '');
    }

    /** "Xã Nghĩa Hưng" -> "XaNghiaHung" (tên bản đồ = tên file .js = tên biến) */
    // pascal: tạo tên kiểu PascalCase (mỗi từ viết hoa chữ đầu, dính liền) để làm tên file/tên biến.
    // Ở đây giữ nguyên hoa/thường của chữ gốc (giuHoaThuong = true) rồi bỏ khoảng trắng và ký tự lạ.
    function pascal(name) {
        return boDau(String(name).trim(), true).split(/\s+/).join('').replace(/[^A-Za-z0-9]/g, '');
    }

    // Tên bản đồ hợp lệ: chữ cái đầu + chữ/số/gạch dưới, tổng 2-80 ký tự.
    // Regex ^[A-Za-z][A-Za-z0-9_]{1,79}$ : ^ đầu chuỗi, $ cuối chuỗi, {1,79} lặp 1-79 lần.
    // Cực kỳ quan trọng về bảo mật: tên này được ghép vào đường dẫn file ở server.js, nên phải chặn '../', '/', '\' ...
    function isValidMapName(name) {
        return /^[A-Za-z][A-Za-z0-9_]{1,79}$/.test(name || '');
    }

    // project: phép chiếu Web Mercator - đổi (kinh độ lng, vĩ độ lat) thành toạ độ phẳng (x, y) trên 'bản đồ thế giới' rộng 256px.
    //   x tuyến tính theo kinh độ: kinh độ -180..180 -> 0..256
    //   y theo công thức Mercator (vĩ độ càng gần cực càng bị kéo giãn); trục y hướng XUỐNG (như màn hình).
    // Công thức này giống hệt bản đồ Google/OSM nên hình vẽ ra khớp với bản đồ nền.
    function project(lng, lat) {
        // sin(vĩ độ) với vĩ độ đổi từ độ sang radian (nhân PI/180). Kẹp giá trị trong [-0.9999, 0.9999]
        // để tránh chia cho 0 / log(vô cực) tại hai cực.
        var siny = Math.min(Math.max(Math.sin(lat * Math.PI / 180), -0.9999), 0.9999);
        return {
            // 0.5 + lng/360 : đưa kinh độ về khoảng 0..1 rồi nhân kích thước ô.
            x: TILE_SIZE * (0.5 + lng / 360),
            // Công thức Mercator: y = 0.5 - ln((1+sinφ)/(1-sinφ)) / (4π)  (Math.log là logarit tự nhiên).
            y: TILE_SIZE * (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI))
        };
    }

    // toPairs: mảng phẳng [lng1, lat1, lng2, lat2, ...] -> mảng cặp [[lng1, lat1], [lng2, lat2], ...].
    // Vòng for nhảy bước 2 (i += 2); điều kiện i + 1 < length để không đọc lẻ 1 phần tử cuối.
    function toPairs(flat) {
        var out = [];
        for (var i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
        return out;
    }

    /**
     * Chuẩn hoá polygons của Vietbando ([polygon][ring] = mảng phẳng lng,lat,...) thành
     * GeoJSON MultiPolygon coordinates ([polygon][ring][[lng,lat]]).
     */
    // Cấu trúc dữ liệu hay gây rối, hãy nhớ:
    //   polygons : danh sách các Polygon (vd một huyện có nhiều đảo = nhiều polygon)
    //   polygon  : danh sách các vòng (ring): vòng đầu là đường biên ngoài, các vòng sau là lỗ thủng bên trong
    //   ring     : danh sách điểm. Vietbando trả dạng mảng phẳng, GeoJSON cần dạng cặp [lng,lat].
    // Hàm này duyệt 2 tầng .map(): polygon -> ring; ring nào còn là mảng phẳng (phần tử đầu là số) thì đổi bằng toPairs.
    function toMultiPolygon(polygons) {
        return polygons.map(function (poly) {
            return poly.map(function (ring) {
                return typeof ring[0] === 'number' ? toPairs(ring) : ring;
            });
        });
    }

    // Làm tròn 2 chữ số thập phân: nhân 100, làm tròn nguyên, chia 100. Vd 3.14159 -> 3.14
    function round2(v) { return Math.round(v * 100) / 100; }

    /**
     * units: [{ name: 'Xã Nghĩa Hưng', polygons: [[ [lng,lat,lng,lat,...], ...rings ], ...polygons ] }]
     * Trả về { features, elems, width, height, stats }.
     */
    // build: HÀM CHÍNH. Nhận danh sách đơn vị, trả về { features, elems, width, height, stats }.
    //   features : mảng GeoJSON Feature (để sinh file GeoJSON)
    //   elems    : object { khoá_không_dấu: 'chuỗi path SVG' } (để sinh file Mapael)
    //   width/height : kích thước khung bao sau khi nhân SCALE (để sinh viewBox cho Mapael)
    //   stats    : thống kê số điểm, số vòng mỗi đơn vị, khung bao theo kinh/vĩ độ (để hiện ở màn xem trước)
    function build(units) {
        // Kiểm tra đầu vào; throw Error để nơi gọi (app.js) bắt bằng .catch và hiện thông báo.
        if (!units || !units.length) throw new Error('Chưa có đơn vị hành chính nào.');
        // Bước 1: mỗi đơn vị -> 1 Feature. Name = tên hiển thị, Name_2 = khoá không dấu (xa_nghia_hung).
        var features = units.map(function (u) {
            return {
                type: 'Feature',
                properties: { Name: u.name, Name_2: slug(u.name) },
                geometry: { type: 'MultiPolygon', coordinates: toMultiPolygon(u.polygons) }
            };
        });

        // Bước 2: chuẩn bị tìm khung bao. Bắt đầu min = +Infinity, max = -Infinity để điểm đầu tiên luôn thay thế được.
        // minX..maxY là toạ độ phẳng (sau chiếu); minLng..maxLat là kinh/vĩ độ gốc (chỉ để thống kê).
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        var minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
        // Đếm tổng số điểm.
        var points = 0;
        // LƯỢT 1: duyệt 4 tầng lồng nhau feature -> polygon -> ring -> điểm để tìm khung bao.
        // Phải duyệt hết lượt 1 mới có minX/minY, rồi mới tính được toạ độ tương đối ở lượt 2.
        features.forEach(function (f) {
            f.geometry.coordinates.forEach(function (poly) {
                poly.forEach(function (ring) {
                    ring.forEach(function (c) {
                        // c = [lng, lat] -> p = {x, y}.
                        var p = project(c[0], c[1]);
                        // Cập nhật min/max (khung bao ngày càng mở rộng theo từng điểm).
                        if (p.x < minX) minX = p.x;
                        if (p.y < minY) minY = p.y;
                        if (p.x > maxX) maxX = p.x;
                        if (p.y > maxY) maxY = p.y;
                        if (c[0] < minLng) minLng = c[0];
                        if (c[0] > maxLng) maxLng = c[0];
                        if (c[1] < minLat) minLat = c[1];
                        if (c[1] > maxLat) maxLat = c[1];
                        // Tăng bộ đếm sau khi xử lý mỗi điểm.
                        points++;
                    });
                });
            });
        });
        // Không có điểm nào -> dữ liệu rỗng, báo lỗi.
        if (!points) throw new Error('Ranh giới không có điểm toạ độ nào.');

        // LƯỢT 2: tạo kết quả. elems[khoá] = chuỗi path; perUnit = thống kê từng đơn vị.
        var elems = {};
        var perUnit = [];
        // Với mỗi đơn vị, ghép tất cả vòng của nó thành chuỗi path SVG.
        features.forEach(function (f) {
            // paths: mỗi vòng thành 1 chuỗi con; n: đếm số điểm của đơn vị này.
            var paths = [], n = 0;
            f.geometry.coordinates.forEach(function (poly) {
                poly.forEach(function (ring) {
                    // Vòng rỗng thì bỏ qua (return trong forEach = sang phần tử kế, giống 'continue').
                    if (!ring.length) return;
                    // Cú pháp path SVG: M = di chuyển tới điểm đầu; các cặp 'x,y' tiếp theo là đường nối; z = đóng kín hình.
                    // Kết quả mỗi vòng có dạng: 'M x1,y1 x2,y2 x3,y3 z'
                    var d = 'M ';
                    ring.forEach(function (c) {
                        // Chiếu lại điểm (tính lại cho đơn giản, đỡ phải lưu mảng trung gian).
                        var p = project(c[0], c[1]);
                        // CÔNG THỨC QUAN TRỌNG: (toạ độ - góc trên-trái khung bao) * 1000, làm tròn 2 số lẻ.
                        // Nhờ trừ minX/minY nên hình luôn bắt đầu từ gốc (0,0); mọi đơn vị trong cùng bản đồ dùng CHUNG minX/minY
                        // nên ghép lại vẫn đúng vị trí tương đối với nhau.
                        d += round2((p.x - minX) * SCALE) + ',' + round2((p.y - minY) * SCALE) + ' ';
                        n++;
                    });
                    // Đóng vòng bằng 'z' và thêm vào danh sách.
                    paths.push(d + 'z');
                });
            });
            // Nối các vòng bằng dấu cách thành 1 path duy nhất cho đơn vị, lưu theo khoá Name_2.
            elems[f.properties.Name_2] = paths.join(' ');
            // Lưu thống kê: tên, số điểm, số vòng.
            perUnit.push({ name: f.properties.Name, points: n, rings: paths.length });
        });

        return {
            // Object kết quả. width/height = kích thước khung bao đã nhân SCALE -> chính là viewBox của bản đồ Mapael.
            features: features,
            elems: elems,
            width: round2((maxX - minX) * SCALE),
            height: round2((maxY - minY) * SCALE),
            stats: {
                points: points,
                units: perUnit,
                bbox: { minLng: minLng, minLat: minLat, maxLng: maxLng, maxLat: maxLat }
            }
        };
    }

    // ---------- Sinh nội dung file ----------

    /** js/data-map/<TenBanDo>.js : 1 đơn vị -> Feature, nhiều đơn vị -> FeatureCollection */
    // ---------- Các hàm render*: đổ dữ liệu vào file mẫu ----------
    // File mẫu (js/tool/templates/*.tpl.js) chứa các chỗ giữ chỗ như __MAP_NAME__, __GEOJSON__, __WIDTH__...
    // Hàm render* thay chỗ giữ chỗ bằng dữ liệu thật rồi trả về nội dung file hoàn chỉnh (dạng chuỗi).
    function renderGeoJsonJs(tpl, mapName, result) {
        // 1 đơn vị -> dùng Feature; nhiều đơn vị -> gói trong FeatureCollection (đúng chuẩn GeoJSON).
        var obj = result.features.length === 1
            ? result.features[0]
            : { type: 'FeatureCollection', features: result.features };
        // replace(chuỗi_tìm, chuỗi_thay) chỉ thay lần xuất hiện ĐẦU TIÊN.
        // Với phần dữ liệu lớn phải truyền một HÀM (function) làm chuỗi thay thế: nếu truyền chuỗi thẳng thì JS sẽ hiểu
        // các ký tự đặc biệt như $& hay $1 trong dữ liệu và làm hỏng nội dung. JSON.stringify(obj, null, 2) = JSON thụt lề 2 khoảng trắng.
        return tpl.replace('__MAP_NAME__', mapName).replace('__GEOJSON__', function () {
            return JSON.stringify(obj, null, 2);
        });
    }

    /** lib/jQuery-Mapael-2.2.0/js/maps/<TenBanDo>.js */
    // Sinh file Mapael: gồm tên bản đồ, width, height và khối elems (mỗi vùng một dòng khoá: "path").
    function renderMapaelJs(tpl, mapName, result) {
        // Mỗi khoá -> một dòng: <8 khoảng trắng>"khoá": "path". JSON.stringify tự thêm dấu nháy và escape ký tự đặc biệt.
        var lines = Object.keys(result.elems).map(function (k) {
            return '                        ' + JSON.stringify(k) + ': ' + JSON.stringify(result.elems[k]);
        });
        // Chuỗi các replace nối tiếp nhau (method chaining): mỗi lệnh thay 1 chỗ giữ chỗ.
        return tpl.replace('__MAP_NAME__', mapName)
            .replace('__WIDTH__', String(result.width))
            .replace('__HEIGHT__', String(result.height))
            .replace('__ELEMS__', function () { return lines.join(',\n'); });
    }

    // flat: đảm bảo vòng ở dạng mảng phẳng [x,y,x,y,...]; nếu đang là cặp [[x,y],...] thì dàn phẳng bằng reduce.
    // (reduce cộng dồn vào mảng a, a.push(c[0], c[1]) thêm 2 giá trị cho mỗi điểm.)
    function flat(ring) {
        return typeof ring[0] === 'number' ? ring : ring.reduce(function (a, c) { a.push(c[0], c[1]); return a; }, []);
    }

    /**
     * js/data-map/ConvertToaDo_<TenBanDo>.js : khối window.VietBanDo = [ {"Tên": ...} ]
     * Định dạng giá trị (giữ tương thích mẫu cũ, thêm dạng cho nhiều polygon/đảo):
     *   1 polygon, 1 vòng      -> [x,y,x,y,...]
     *   1 polygon, nhiều vòng  -> [[x,y,...],[x,y,...]]
     *   nhiều polygon          -> [ [[x,y,...]], [[x,y,...],[x,y,...]] ]   (polygon -> vòng -> mảng phẳng)
     */
    // Sinh file ConvertToaDo_<Tên>.js: dữ liệu kinh/vĩ độ dạng mảng số, được trình bày theo mẫu cũ của dự án để
    // tương thích với công cụ chuyển đổi thủ công ngày trước.
    function renderConvertJs(tpl, units) {
        // T3, T4 = 3 và 4 ký tự Tab dùng để thụt lề khi in ra file.
        var T3 = '\t\t\t', T4 = '\t\t\t\t';
        // nums: mỗi số một dòng, có thụt lề ind, nối bằng ',\n'.
        function nums(arr, ind) { return arr.map(function (n) { return ind + n; }).join(',\n'); }
        // ringsBlock: mỗi vòng là một khối '[ ...các số... ]' xuống dòng.
        function ringsBlock(rings, ind) {
            return rings.map(function (r) { return ind + '[\n' + nums(r, ind + '\t') + '\n' + ind + ']'; }).join(',\n');
        }
        // Mỗi đơn vị -> một khối text; nối các khối ở dòng return cuối hàm.
        var blocks = units.map(function (u) {
            // Chuẩn hoá: mọi vòng về mảng phẳng bằng flat().
            var polys = u.polygons.map(function (poly) { return poly.map(flat); });
            // Chọn cách in tuỳ độ phức tạp (xem mô tả ở trên): 1 vòng / nhiều vòng / nhiều polygon.
            var body;
            if (polys.length === 1 && polys[0].length === 1) body = nums(polys[0][0], T4);
            else if (polys.length === 1) body = ringsBlock(polys[0], T4);
            else body = polys.map(function (rings) { return T4 + '[\n' + ringsBlock(rings, T4 + '\t') + '\n' + T4 + ']'; }).join(',\n');
            // Ghép: { "Tên đơn vị": [ ...body... ] } với các ký tự Tab (\t) và xuống dòng (\n).
            return '\t\t{\n' + T3 + JSON.stringify(u.name) + ': [\n' + body + '\n' + T3 + ']\n\t\t}';
        });
        // Thay chỗ giữ chỗ bằng toàn bộ các khối, ngăn cách bằng dấu phẩy + xuống dòng.
        return tpl.replace('__VIETBANDO__', function () { return blocks.join(',\n'); });
    }

    /** File trong data-map dùng CRLF + BOM (như Visual Studio) để đồng nhất với các file hiện có. */
    // toCrlfBom: chuẩn hoá văn bản theo định dạng file của Visual Studio: BOM ở đầu + kết thúc dòng CRLF (\r\n).
    // Bước: đổi hết CRLF về LF trước (tránh thành \r\r\n) rồi đổi mọi LF thành CRLF.
    function toCrlfBom(text) {
        // Ký tự trong dấu nháy đầu dòng này là BOM (U+FEFF, vô hình): đánh dấu file là UTF-8 để tiếng Việt không bị lỗi.
        return '﻿' + text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    }
    // toLf: ngược lại, chuyển CRLF về LF (file Mapael dùng LF, không BOM).
    function toLf(text) { return text.replace(/\r\n/g, '\n'); }

    return {
        // Các thành phần được "xuất" ra ngoài (public API). Bên ngoài chỉ gọi được những hàm có trong object này,
        // các hàm khác (toPairs, round2, flat...) là hàm nội bộ. Cú pháp tên: giá_trị.
        TILE_SIZE: TILE_SIZE,
        SCALE: SCALE,
        boDau: boDau,
        slug: slug,
        pascal: pascal,
        isValidMapName: isValidMapName,
        project: project,
        build: build,
        renderGeoJsonJs: renderGeoJsonJs,
        renderMapaelJs: renderMapaelJs,
        renderConvertJs: renderConvertJs,
        toCrlfBom: toCrlfBom,
        toLf: toLf
    };
}));

; return module.exports; }).call(globalThis);
const T = {"geojson":"var __MAP_NAME__ = __GEOJSON__","convert":"$(document).ready(function () {\n\n    // File này do công cụ tạo bản đồ sinh ra: chứa Polygon ranh giới lấy từ Vietbando (thứ tự: kinh độ, vĩ độ).\n    window.VietBanDo = [\n__VIETBANDO__\n    ];\n\n    var DanhSachXaPhuong = [];\n    window.coordinates = [];\n\n    // Chuẩn hoá dữ liệu đầu vào thành cấu trúc GeoJSON MultiPolygon\n    // 1) Mảng phẳng số [x,y,x,y,...]            -> [[[ [x,y], ... ]]]\n    // 2) Nhiều mảng phẳng [[x,y,...],[x,y,...]] -> [[ ring1, ring2, ... ]]\n    // 3) Nhiều polygon [ [[x,y,...]], [[x,y,...],[x,y,...]] ] -> [ [ring], [ring, ring] ] (đảo = polygon riêng)\n    function toPairsFromFlat(flat) {\n        var coords = [];\n        for (var j = 0; j < flat.length; j += 2) coords.push([flat[j], flat[j + 1]]);\n        return coords;\n    }\n    function normalizeToMultiPolygon(data) {\n        if (!Array.isArray(data)) return [];\n        if (typeof data[0] === 'number') return [[toPairsFromFlat(data)]];\n        if (Array.isArray(data[0]) && data[0].length > 0 && typeof data[0][0] === 'number') {\n            return [data.map(toPairsFromFlat)];\n        }\n        if (Array.isArray(data[0]) && Array.isArray(data[0][0]) && typeof data[0][0][0] === 'number') {\n            return data.map(function (poly) { return poly.map(toPairsFromFlat); });\n        }\n        return [];\n    }\n\n    $.each(VietBanDo, function (i, object) {\n        for (var key in object) {\n            if (object.hasOwnProperty(key)) {\n                DanhSachXaPhuong.push(key);\n                window.coordinates.push(normalizeToMultiPolygon(object[key]));\n            }\n        }\n    });\n\n    var data = [];\n    $.each(coordinates, function (i, item) {\n        data.push({\n            \"type\": \"Feature\",\n            \"properties\": {\n                \"Name\": DanhSachXaPhuong[i],\n                \"Name_2\": BoDauTiengViet(DanhSachXaPhuong[i].toLowerCase()).split(' ').join('_')\n            },\n            \"geometry\": {\n                \"type\": \"MultiPolygon\",\n                \"coordinates\": item\n            }\n        });\n    });\n    console.log(data) // Nội dung file js/data-map/<TenBanDo>.js\n\n    var TILE_SIZE = 256;\n    function project(latLng) {\n        var siny = Math.sin((latLng.lat * Math.PI) / 180);\n        siny = Math.min(Math.max(siny, -0.9999), 0.9999);\n        return {\n            x: TILE_SIZE * (0.5 + latLng.lng / 360),\n            y: TILE_SIZE * (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI))\n        };\n    }\n\n    function drawPoly(node) {\n        var svg = node.cloneNode(false);\n        node.parentNode.replaceChild(svg, node);\n\n        var scale = 1000;\n        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;\n        coordinates.forEach(function (feature) {\n            feature.forEach(function (polygon) {\n                polygon.forEach(function (ring) {\n                    ring.forEach(function (c) {\n                        var pt = project({ lat: c[1], lng: c[0] });\n                        if (pt.x < minX) minX = pt.x;\n                        if (pt.y < minY) minY = pt.y;\n                        if (pt.x > maxX) maxX = pt.x;\n                        if (pt.y > maxY) maxY = pt.y;\n                    });\n                });\n            });\n        });\n\n        var obj2 = {};\n        coordinates.forEach(function (feature, fi) {\n            var featurePaths = [];\n            feature.forEach(function (polygon) {\n                polygon.forEach(function (ring) {\n                    var svgPath = 'M ';\n                    ring.forEach(function (c) {\n                        var pt = project({ lat: c[1], lng: c[0] });\n                        var x = Math.round((pt.x - minX) * scale * 100) / 100;\n                        var y = Math.round((pt.y - minY) * scale * 100) / 100;\n                        svgPath += x + ',' + y + ' ';\n                    });\n                    svgPath += 'z';\n                    featurePaths.push(svgPath);\n                });\n            });\n            var combined = featurePaths.join(' ');\n            obj2[BoDauTiengViet(DanhSachXaPhuong[fi].toLowerCase()).split(' ').join('_')] = combined;\n            featurePaths.forEach(function (d) {\n                var el = document.createElementNS(\"http://www.w3.org/2000/svg\", 'path');\n                el.setAttribute('d', d);\n                svg.appendChild(el);\n            });\n        });\n\n        var vbW = Math.round((maxX - minX) * scale * 100) / 100;\n        var vbH = Math.round((maxY - minY) * scale * 100) / 100;\n        svg.setAttribute('viewBox', [0, 0, vbW, vbH].join(' '));\n\n        console.log(obj2) // elems của file lib/jQuery-Mapael-2.2.0/js/maps/<TenBanDo>.js\n        console.log('width: ' + vbW + ', height: ' + vbH) // width, height của file Mapael\n    }\n\n    var svgNode = document.getElementById('svg-converted') || document.getElementById('svg');\n    if (svgNode) drawPoly(svgNode);\n\n});\n","mapael":"/*!\n *\n * Jquery Mapael - Dynamic maps jQuery plugin (based on raphael.js)\n * Requires jQuery and Mapael\n *\n * Map of metropolitan France by department\n * Equirectangular projection\n *\n * @author Vincent Brouté\n * @source http://fr.m.wikipedia.org/wiki/Fichier:France_location_map-Departements.svg\n *\n * @deprecated : this map will be definitely moved to 'mapael-maps' repository starting from the next major release (3.0.0).\n * You can use instead https://github.com/neveldo/mapael-maps/blob/master/france/france_departments.js\n */\n(function (factory) {\n    if (typeof exports === 'object') {\n        // CommonJS\n        module.exports = factory(require('jquery'), require('jquery-mapael'));\n    } else if (typeof define === 'function' && define.amd) {\n        // AMD. Register as an anonymous module.\n        define(['jquery', 'mapael'], factory);\n    } else {\n        // Browser globals\n        factory(jQuery, jQuery.mapael);\n    }\n}(function ($, Mapael) {\n\n    \"use strict\";\n\n    $.extend(true, Mapael,\n        {\n            maps: {\n                __MAP_NAME__: {\n                    // Width of the map, in pixel\n                    width: __WIDTH__,\n                    // Height of the map, in pixel\n                    height: __HEIGHT__,\n                    getCoords: function (lat, lon) {\n                        var xfactor,\n                            xoffset,\n                            yfactor,\n                            yoffset,\n                            x,\n                            y;\n                        // Corse\n                        if (lat < 43.15710 && lon > 8.17199) {\n                            xfactor = 43.64246;\n                            xoffset = 181.34520;\n                            x = (lon * xfactor) + xoffset;\n\n                            yfactor = -65.77758;\n                            yoffset = 3346.37839;\n                            y = (lat * yfactor) + yoffset;\n                        } else {\n                            xfactor = 45.48385;\n                            xoffset = 220.22005;\n                            x = (lon * xfactor) + xoffset;\n\n                            yfactor = -65.97284;\n                            yoffset = 3371.10748;\n                            y = (lat * yfactor) + yoffset;\n                        }\n                        return { x: x, y: y };\n                    },\n                    elems: {\n__ELEMS__\n                    }\n                }\n            }\n        }\n    );\n\n    return Mapael;\n\n}));"};
module.exports = {
    pascal: MB.pascal, isValidMapName: MB.isValidMapName,
    buildTexts: function (mapName, units) {
        const result = MB.build(units);
        return { result: result, texts: {
            geojson: MB.toCrlfBom(MB.renderGeoJsonJs(T.geojson, mapName, result) + '\n'),
            convert: MB.toCrlfBom(MB.renderConvertJs(T.convert, units)),
            mapael: MB.toLf(MB.renderMapaelJs(T.mapael, mapName, result))
        } };
    }
};
