import app from './index.mjs';
import assets from './site-assets.mjs';

export default {
  fetch(request, env, context) {
    const url = new URL(request.url);
    const asset = Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : undefined;
    if (asset && (request.method === 'GET' || request.method === 'HEAD')) {
      const [contentType, encoded] = asset;
      const body = request.method === 'HEAD' ? null : Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
      return new Response(body, {
        headers: {
          'content-type': contentType,
          'cache-control': url.pathname.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600',
        },
      });
    }
    return app.fetch(request, env, context);
  },
};
