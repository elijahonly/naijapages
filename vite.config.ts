import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import firebaseConfig from './firebase-applet-config.json' with {type: 'json'};
import {buildCsp, securityHeaders} from './config/security-headers.ts';
import {buildRobots, buildSitemap} from './config/seo-routes.ts';
import {osmSnapshotPlugin} from './config/osm-snapshot.ts';

/**
 * Production-only hardening: a Content-Security-Policy <meta> tag in index.html and a
 * ready-made `_headers` file (Netlify / Cloudflare Pages). Skipped in dev so Vite's HMR keeps working.
 * Set VITE_DISABLE_CSP=true when building to switch this off.
 */
function securityPlugin(): Plugin {
  const disabled = process.env.VITE_DISABLE_CSP === 'true';
  return {
    name: 'naijapages-security',
    apply: 'build',
    transformIndexHtml(html) {
      if (disabled) return html;
      const tag = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(firebaseConfig.authDomain)}" />`;
      return html.replace('<head>', `<head>\n    ${tag}`);
    },
    generateBundle(_options, bundle) {
      if (disabled) return;
      const lines = ['/*', ...Object.entries(securityHeaders(firebaseConfig.authDomain)).map(([k, v]) => `  ${k}: ${v}`)];
      // During a rollout, an older Worker can serve the SPA fallback for an
      // unknown bundle. Never mark that HTML immutable under a future JS URL.
      for (const file of Object.keys(bundle).sort()) {
        if (/^assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|woff2)$/.test(file)) {
          lines.push('/' + file, '  Cache-Control: public, max-age=31536000, immutable');
        }
      }
      lines.push(
        '/data/verified-businesses/*',
        '  Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
        '/',
        '  Cache-Control: no-cache',
        '/marketplace',
        '  Cache-Control: no-cache',
        '/entry-recovery.js',
        '  Cache-Control: no-cache',
        '/index.html',
        '  Cache-Control: no-cache',
      );
      this.emitFile({type: 'asset', fileName: '_headers', source: lines.join('\n') + '\n'});
    },
  };
}

const SITE_URL = (process.env.VITE_SITE_URL || 'https://naijapages.com.ng').replace(/\/+$/, '');

/**
 * Search and sharing plumbing:
 *  - substitutes __SITE_URL__ in index.html (canonical and social tags),
 *  - preloads the two critical self-hosted font files so headings do not flash in a fallback face (build only),
 *  - emits sitemap.xml and robots.txt from the same state and category data the app uses.
 * Set VITE_SITE_URL when building for a domain other than naijapages.com.ng.
 */
function seoPlugin(): Plugin {
  return {
    name: 'naijapages-seo',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const tags = Object.keys(ctx.bundle ?? {})
          .filter((file) => /(?:fraunces|plus-jakarta-sans)-latin-(?:opsz|wght)-normal-[\w-]+\.woff2$/.test(file))
          .map((file) => ({
            tag: 'link',
            attrs: {rel: 'preload', as: 'font', type: 'font/woff2', href: `/${file}`, crossorigin: ''},
            injectTo: 'head' as const,
          }));
        return {html: html.replaceAll('__SITE_URL__', SITE_URL), tags};
      },
    },
    generateBundle() {
      this.emitFile({type: 'asset', fileName: 'sitemap.xml', source: buildSitemap(SITE_URL)});
      this.emitFile({type: 'asset', fileName: 'robots.txt', source: buildRobots(SITE_URL)});
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), securityPlugin(), seoPlugin(), osmSnapshotPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      // The Firebase SDK alone is ~590 kB; it is split out and cached separately, so this limit just silences the size warning.
      chunkSizeWarningLimit: 700,
      // Split big, rarely-changing code into its own files so returning visitors re-download less.
      rolldownOptions: {
        output: {
          // Move existing visitors off entry URLs that may already cache HTML.
          entryFileNames: 'assets/[name]-[hash:12].js',
          codeSplitting: {
            groups: [
              {name: 'firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/, priority: 20},
              {name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 15},
            ],
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/api': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787',
          changeOrigin: false,
          xfwd: true,
        },
        '/sitemap.xml': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787',
          changeOrigin: false,
          xfwd: true,
        },
        '/sitemaps': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787',
          changeOrigin: false,
          xfwd: true,
        },
        '/robots.txt': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787',
          changeOrigin: false,
          xfwd: true,
        },
      },
    },
  };
});
