// Minimal service worker: makes the site installable as a desktop app. It caches nothing (attendance must be live).
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
