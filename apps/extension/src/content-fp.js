// Fingerprinting detector (D61). Runs in the page's own JavaScript world at document_start and wraps a few browser
// APIs that fingerprinting scripts use. It records only WHICH technique was used and the host of the script that
// called it (from the call stack), then tells the extension's content script. No values, images or page data.
// It does not block anything and does not change what the APIs return.
(() => {
  if (window.top !== window) return;
  const MARK = '__wimd_fp_v1';
  const sent = new Set();
  function caller() {
    const stack = String(new Error().stack || '').split('\n').slice(3);
    for (const line of stack) {
      const m = line.match(/\b(https?):\/\/([^/:\s)]+)/);
      if (m && !line.includes('chrome-extension://')) return m[2].toLowerCase();
    }
    return null;
  }
  function report(technique) {
    const host = caller();
    const key = `${technique}|${host}`;
    if (sent.has(key) || sent.size > 40) return;
    sent.add(key);
    window.postMessage({ [MARK]: true, technique, script_host: host }, location.origin);
  }
  const wrap = (proto, name, technique, when = () => true) => {
    const orig = proto && proto[name];
    if (typeof orig !== 'function') return;
    Object.defineProperty(proto, name, { configurable: true, writable: true, value: function wimdWrapped(...args) { try { if (when(this, args)) report(technique); } catch { /* never break the page */ } return orig.apply(this, args); } });
  };
  // Canvas: reading pixels back from a canvas that had text drawn on it is the classic canvas fingerprint.
  const drewText = new WeakSet();
  wrap(window.CanvasRenderingContext2D?.prototype, 'fillText', 'none', (ctx) => { drewText.add(ctx.canvas); return false; });
  wrap(window.CanvasRenderingContext2D?.prototype, 'strokeText', 'none', (ctx) => { drewText.add(ctx.canvas); return false; });
  wrap(window.HTMLCanvasElement?.prototype, 'toDataURL', 'canvas', (c) => drewText.has(c));
  wrap(window.HTMLCanvasElement?.prototype, 'toBlob', 'canvas', (c) => drewText.has(c));
  wrap(window.CanvasRenderingContext2D?.prototype, 'getImageData', 'canvas', (ctx) => drewText.has(ctx.canvas));
  // WebGL: asking for the unmasked GPU vendor/renderer (WEBGL_debug_renderer_info constants).
  const gpu = (_gl, [p]) => p === 0x9245 || p === 0x9246;
  wrap(window.WebGLRenderingContext?.prototype, 'getParameter', 'webgl', gpu);
  wrap(window.WebGL2RenderingContext?.prototype, 'getParameter', 'webgl', gpu);
  // Audio: rendering sound offline (never played) to measure the device's audio stack.
  wrap(window.OfflineAudioContext?.prototype, 'startRendering', 'audio');
  // Fonts: measuring the same text in many fonts in a row.
  let measured = 0; let fonts = new Set();
  wrap(window.CanvasRenderingContext2D?.prototype, 'measureText', 'fonts', (ctx) => { measured += 1; fonts.add(ctx.font); return measured > 30 && fonts.size > 20; });
})();
