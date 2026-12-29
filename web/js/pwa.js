/* Browser/PWA helpers: SW registration, install prompt & Web Share Target support. */
export function initPwa() {
  const native = !!(window.NutriNative && typeof window.NutriNative.getApiMeta === 'function');
  const ua = navigator.userAgent || '';
  const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  let deferredPrompt = null;
  let hadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    window.dispatchEvent(new Event('shike-pwa-installchange'));
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.dispatchEvent(new Event('shike-pwa-installchange'));
  });

  window.ShikePWA = {
    isNative: native,
    isIOS,
    isStandalone: standalone(),
    canPromptInstall: () => !!deferredPrompt,
    async promptInstall() {
      if (!deferredPrompt) return false;
      deferredPrompt.prompt();
      let accepted = false;
      try { const choice = await deferredPrompt.userChoice; accepted = !!(choice && choice.outcome === 'accepted'); } catch (e) {}
      deferredPrompt = null;
      window.dispatchEvent(new Event('shike-pwa-installchange'));
      return accepted;
    }
  };

  if (native || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      window.ShikePWA.swRegistration = reg;
      if (navigator.serviceWorker.controller) hadController = true;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) {
          window.ShikePWA.isStandalone = standalone();
          window.dispatchEvent(new Event('shike-pwa-updated'));
        } else {
          hadController = true;
        }
      });
    }).catch((err) => { try { console.warn('Service worker registration failed:', err); } catch (e) {} });
  });
}
