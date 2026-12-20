/* Enables cross-origin isolation on static hosts for the interactive Python
   terminal. Does not cache or proxy other sites. Unsupported browsers retain
   the IDE's pre-entered input mode. */
if (typeof window === 'undefined') {
  self.addEventListener('install', event => { event.waitUntil(self.skipWaiting()); });
  self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
  self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope) ||
        event.request.cache === 'only-if-cached' && event.request.mode !== 'same-origin') return;
    event.respondWith((async () => {
      const response = await fetch(event.request);
      if (response.type === 'opaque' || response.type === 'opaqueredirect' || response.status === 0) return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      return new Response(response.body, {status:response.status,statusText:response.statusText,headers});
    })());
  });
} else if (!window.crossOriginIsolated && 'serviceWorker' in navigator && window.isSecureContext) {
  (async () => {
    try {
      const scriptUrl = new URL(document.currentScript.src);
      const scope = new URL('./',scriptUrl).pathname;
      const key = 'pylive-coi-reload:'+scope;
      const reloadOnce = () => {
        if (!window.crossOriginIsolated && !sessionStorage.getItem(key)) {
          sessionStorage.setItem(key,'1');
          location.reload();
        }
      };
      navigator.serviceWorker.addEventListener('controllerchange',reloadOnce,{once:true});
      await navigator.serviceWorker.register(scriptUrl,{scope});
      if (navigator.serviceWorker.controller) reloadOnce();
    } catch (err) {
      console.warn('Interactive input isolation could not be enabled; use input compatibility mode.',err);
    }
  })();
}
