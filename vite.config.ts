import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const rawFlavor = String(process.env.VITE_APP_FLAVOR || 'unified')
    .trim()
    .toLowerCase();
  const appFlavor =
    rawFlavor === 'business'
      ? 'business'
      : rawFlavor === 'consumer'
        ? 'consumer'
        : 'unified';

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'maze-flavor-html-meta',
        transformIndexHtml(html: string): string {
          if (appFlavor !== 'business') {
            return html;
          }
          return html
            .replace(
              /<title>.*?<\/title>/,
              '<title>Maze® Business — Vendor &amp; POS Portal</title>'
            )
            .replace(
              /(<meta\s+property="og:title"\s+content=")[^"]*(")/,
              '$1Maze® Business — Vendor & POS Portal$2'
            )
            .replace(
              /(<meta\s+name="theme-color"\s+content=")[^"]*(")/,
              '$1#2EAB48$2'
            )
            .replace(
              /(<meta\s+name="apple-mobile-web-app-title"\s+content=")[^"]*(")/,
              '$1Maze® Business$2'
            )
            .replace('href="/manifest.json"', 'href="/business-manifest.json"')
            .replace('href="/favicon.png"', 'href="/business-icon.png"')
            .replace('href="/apple-touch-icon.png"', 'href="/business-apple-touch-icon.png"');
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'maze-flavor.json'),
              JSON.stringify({ flavor: appFlavor }, null, 2),
              'utf8'
            );
          }
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const distMediaAssets = path.resolve(distDir, 'assets/media');
          if (fs.existsSync(distMediaAssets)) {
            const referenced = new Set<string>();
            const collectRefsFromFile = (filePath: string) => {
              if (!fs.existsSync(filePath)) return;
              const content = fs.readFileSync(filePath, 'utf8');
              for (const match of content.matchAll(/\/assets\/media\/([A-Za-z0-9_.-]+)/g)) {
                referenced.add(match[1]);
              }
            };
            const walkSrc = (dir: string) => {
              if (!fs.existsSync(dir)) return;
              for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                  walkSrc(full);
                } else if (/\.(ts|tsx|js|jsx|html|css|json)$/i.test(entry.name)) {
                  collectRefsFromFile(full);
                }
              }
            };
            walkSrc(path.resolve(import.meta.dirname, 'src'));
            collectRefsFromFile(path.resolve(import.meta.dirname, 'index.html'));
            for (const entry of fs.readdirSync(distMediaAssets, {withFileTypes: true})) {
              const target = path.join(distMediaAssets, entry.name);
              if (entry.isDirectory()) {
                fs.rmSync(target, {recursive: true, force: true});
              } else if (!referenced.has(entry.name)) {
                fs.rmSync(target, {force: true});
              }
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // In Vite 8, server.ws must also be disabled when HMR is disabled so it does not bind port 24678.
      ws: process.env.DISABLE_HMR === 'true' ? (false as const) : undefined,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
