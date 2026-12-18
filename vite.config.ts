import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv } from 'vite';
import { validateFrontendBuildEnv } from './src/shared/frontendEnv.ts';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command, mode }) => {
  const isDev = command === 'serve';
  const isTest = mode === 'test';
  const loadedViteEnv = loadEnv(mode, ROOT_DIR, 'VITE_');
  const requireExplicitAppEnv = process.env.REQUIRE_EXPLICIT_APP_ENV === '1';
  const hasViteAppEnv =
    process.env.VITE_APP_ENV !== undefined || loadedViteEnv.VITE_APP_ENV !== undefined;
  const buildEnv: Record<string, string | undefined> = {
    ...loadedViteEnv,
    ...process.env,
    MAZE_APP_ENV: undefined,
    ...(command === 'build' && !isTest && !hasViteAppEnv && !requireExplicitAppEnv
      ? { VITE_APP_ENV: 'local' }
      : {}),
  };
  const buildCheck = validateFrontendBuildEnv(buildEnv, {
    requireAppEnv: command === 'build' && !isTest,
    isDev,
    isTest,
  });
  if (!buildCheck.ok) {
    throw new Error(`Invalid frontend build configuration:\n${buildCheck.errors.join('\n')}`);
  }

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
      // Copies only explicitly referenced unbundled /src/assets/... files into dist/
      // without bloating Cloudflare static assets with already-bundled or unused images.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'maze-flavor.json'),
              JSON.stringify(
                { flavor: appFlavor, appEnv: buildCheck.config.appEnv },
                null,
                2
              ),
              'utf8'
            );
          }

          const referencedMedia = new Set<string>();
          const referencedSrcAssets = new Set<string>();
          const collectRefsFromFile = (filePath: string) => {
            if (!fs.existsSync(filePath)) return;
            const content = fs.readFileSync(filePath, 'utf8');
            for (const match of content.matchAll(/\/assets\/media\/([A-Za-z0-9_.-]+)/g)) {
              referencedMedia.add(match[1]);
            }
            for (const match of content.matchAll(/\/src\/assets\/([A-Za-z0-9_./-]+)/g)) {
              referencedSrcAssets.add(match[1]);
            }
          };
          const walkDir = (dir: string) => {
            if (!fs.existsSync(dir)) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                walkDir(full);
              } else if (/\.(ts|tsx|js|jsx|html|css|json)$/i.test(entry.name)) {
                collectRefsFromFile(full);
              }
            }
          };
          walkDir(path.resolve(ROOT_DIR, 'src'));
          collectRefsFromFile(path.resolve(ROOT_DIR, 'index.html'));

          if (fs.existsSync(distDir) && fs.existsSync(srcAssets) && referencedSrcAssets.size > 0) {
            for (const rel of referencedSrcAssets) {
              const srcFile = path.resolve(srcAssets, rel);
              const destFile = path.resolve(distAssets, rel);
              if (
                srcFile.startsWith(srcAssets + path.sep) &&
                destFile.startsWith(distAssets + path.sep) &&
                fs.existsSync(srcFile) &&
                fs.statSync(srcFile).isFile()
              ) {
                fs.mkdirSync(path.dirname(destFile), { recursive: true });
                fs.copyFileSync(srcFile, destFile);
              }
            }
          }

          const distMediaAssets = path.resolve(distDir, 'assets/media');
          if (fs.existsSync(distMediaAssets)) {
            for (const entry of fs.readdirSync(distMediaAssets, { withFileTypes: true })) {
              const target = path.join(distMediaAssets, entry.name);
              if (entry.isDirectory()) {
                fs.rmSync(target, { recursive: true, force: true });
              } else if (!referencedMedia.has(entry.name)) {
                fs.rmSync(target, { force: true });
              }
            }
          }

          const referencedAistudio = new Set<string>();
          for (const filePath of [path.resolve(ROOT_DIR, 'index.html')]) {
            if (!fs.existsSync(filePath)) continue;
            const c = fs.readFileSync(filePath, 'utf8');
            for (const m of c.matchAll(/\/assets\/aistudio\/([A-Za-z0-9_.-]+)/g)) {
              referencedAistudio.add(m[1]);
            }
          }
          const scanAistudioRefs = (dir: string) => {
            if (!fs.existsSync(dir)) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) scanAistudioRefs(full);
              else if (/\.(ts|tsx|js|jsx|html|css|json)$/i.test(entry.name)) {
                const c = fs.readFileSync(full, 'utf8');
                for (const m of c.matchAll(/\/assets\/aistudio\/([A-Za-z0-9_.-]+)/g)) {
                  referencedAistudio.add(m[1]);
                }
              }
            }
          };
          scanAistudioRefs(path.resolve(ROOT_DIR, 'src'));
          const distAistudioAssets = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(distAistudioAssets)) {
            for (const entry of fs.readdirSync(distAistudioAssets, { withFileTypes: true })) {
              const target = path.join(distAistudioAssets, entry.name);
              if (entry.isDirectory()) {
                fs.rmSync(target, { recursive: true, force: true });
              } else if (!referencedAistudio.has(entry.name)) {
                fs.rmSync(target, { force: true });
              }
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': ROOT_DIR,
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
