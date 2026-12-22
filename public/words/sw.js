// 词间背词 PWA service worker — v73
// 策略：/api/* 永远只走网络（不拦截）；页面导航 stale-while-revalidate：
// 先秒开缓存首页，后台抓新版更新缓存；带版本号的静态资源（app.js?v= / styles.css?v=）
// 缓存优先；其余 /words/ 静态文件按需缓存优先。
var CACHE = 'words-v73';
var DATA_CACHE = 'words-data-v1'; // 词库数据独立缓存：升版不删，1.2MB 词库只下一次
var PRECACHE = [
  '/words/',
  '/words/index.html',
  '/words/styles.css?v=65',
  '/words/app.js?v=73-stage2r',
  '/words/manifest.webmanifest',
  '/words/icons/icon-192.png',
  '/words/icons/icon-512.png',
  '/words/icons/icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE).then(function (cache) { return cache.addAll(PRECACHE); }),
      caches.open(DATA_CACHE).then(function (cache) {
        return cache.match('/words/words-data.js?v=1').then(function (hit) {
          if (!hit) return cache.add('/words/words-data.js?v=1');
        });
      })
    ]).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE && key !== DATA_CACHE) return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // API：只走网络，绝不缓存、绝不回退
  if (url.pathname.indexOf('/api/') === 0) return;
  // 页面导航：stale-while-revalidate —— 有缓存先秒开，后台更新缓存；
  // 没缓存才等网络；网络也失败则回退缓存的 /words/。
  if (req.mode === 'navigate') {
    var networkFetch = fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (cache) { cache.put('/words/index.html', copy); });
      return res;
    });
    event.waitUntil(networkFetch.catch(function () {}));
    event.respondWith(
      caches.match('/words/index.html').then(function (hit) {
        if (hit) return hit;
        return networkFetch.catch(function () {
          return caches.match('/words/');
        });
      })
    );
    return;
  }
  // 其余同源静态资源：缓存优先，未命中再联网并顺手存入缓存（bgm 等按需）
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && url.pathname.indexOf('/words/') === 0) {
          var copy = res.clone();
          var target = url.pathname === '/words/words-data.js' ? DATA_CACHE : CACHE;
          caches.open(target).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      });
    })
  );
});
