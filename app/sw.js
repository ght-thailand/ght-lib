// เก็บหน้า app.html ไว้ในเครื่องให้เปิดได้ตอนเน็ตหลุด (ใช้ได้เมื่อเสิร์ฟจากโฮสต์แบบไฟล์ธรรมดา ไม่ใช่ผ่าน Apps Script HtmlService)
// ลองเครือข่ายก่อนเพื่อให้ได้รุ่นใหม่เสมอ ถ้าไม่ได้ค่อยใช้ของที่เก็บไว้ — ไม่แตะคำขอไปยัง API
const CACHE = 'ght-lib-shell-v1';
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
