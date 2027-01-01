async function getShareKeys() {
  let scope = new URL('./', window.location.href).href;
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.scope) scope = reg.scope;
    } catch (_) {}
  }
  return {
    imageKey: new URL('./shared-image', scope).href,
    errorKey: new URL('./shared-error', scope).href
  };
}

async function checkAndLoadSharedImage() {
  if (!('caches' in window)) return 'empty';
  try {
    const { imageKey, errorKey } = await getShareKeys();
    const shareCache = await caches.open('screenshot-share-temp');
    const cachedResp =
      (await shareCache.match(imageKey)) ||
      (await shareCache.match('./shared-image'));

    if (cachedResp) {
      const blob = await cachedResp.blob();
      await Promise.all([
        shareCache.delete(imageKey),
        shareCache.delete('./shared-image'),
        shareCache.delete(errorKey)
      ]);
      if (window.location.search.includes('shared=')) {
        window.history.replaceState({}, '', './');
      }
      const ok = await loadImageFile(blob, true);
      return ok ? 'loaded' : 'error';
    }

    const errResp = await shareCache.match(errorKey);
    if (errResp) {
      const data = await errResp.json().catch(() => ({}));
      await shareCache.delete(errorKey);
      showToast(data.message || 'Could not read shared image');
      return 'error';
    }
  } catch (err) {
    showToast('Error reading shared image');
    return 'error';
  }
  return 'empty';
}

async function initApp() {
  const isSharedLaunch = window.location.search.includes('shared=');
  const attempts = isSharedLaunch ? 4 : 1;

  for (let i = 0; i < attempts; i++) {
    const status = await checkAndLoadSharedImage();
    if (status === 'loaded') return;
    if (status === 'error') {
      // Do NOT silently replace a failed share with the example screenshot
      return;
    }
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  if (isSharedLaunch) {
    window.history.replaceState({}, '', './');
    showToast('No shared image found — tap Load to pick one');
    return;
  }

  loadSampleScreenshot();
}

window.addEventListener('load', initApp);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SHARED_IMAGE_READY') {
      checkAndLoadSharedImage();
    } else if (event.data && event.data.type === 'SHARED_IMAGE_ERROR') {
      showToast(event.data.message || 'Could not read shared image');
    }
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkAndLoadSharedImage();
  }
});