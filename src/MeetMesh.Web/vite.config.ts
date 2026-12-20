import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const webRootDir = dirname(fileURLToPath(import.meta.url));

const PUBLIC_FONT_FILES: ReadonlyArray<readonly [pkg: string, fileName: string]> = [
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-400-normal.woff2'],
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-500-normal.woff2'],
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-700-normal.woff2'],
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-ext-400-normal.woff2'],
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-ext-500-normal.woff2'],
  ['@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-ext-700-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-400-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-500-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-700-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-ext-400-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-ext-500-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-ext-700-normal.woff2'],
];

function publicFontsPlugin(): Plugin {
  const fontMap = new Map<string, string>(
    PUBLIC_FONT_FILES.map(([pkg, fileName]) => [
      `/fonts/${fileName}`,
      resolve(webRootDir, 'node_modules', pkg, 'files', fileName),
    ]),
  );

  return {
    name: 'meet-mesh-public-fonts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0];
        if (!pathname) {
          next();
          return;
        }
        const fontPath = fontMap.get(pathname);
        if (!fontPath) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'font/woff2');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.end(readFileSync(fontPath));
      });
    },
    generateBundle() {
      for (const [, fileName] of PUBLIC_FONT_FILES) {
        const fontPath = fontMap.get(`/fonts/${fileName}`);
        if (!fontPath) continue;
        this.emitFile({
          type: 'asset',
          fileName: `fonts/${fileName}`,
          source: readFileSync(fontPath),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), publicFontsPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/hangfire': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/health': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/openapi': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/api-docs': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '^/(?:\\?.*)?$': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/privacy': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
      '/terms': {
        target: 'http://localhost:5000',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
