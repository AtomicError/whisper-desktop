import { defineConfig, searchForWorkspaceRoot, type Plugin, type ViteDevServer } from 'vite';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface PackageManifest {
  version: string;
}

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8')
) as PackageManifest;

const WHISPER_CPP_VERSION = process.env.WHISPER_CPP_VERSION || 'v1.7.4';
const srcDir = fileURLToPath(new URL('./src', import.meta.url));

function expandHtmlIncludes(html: string, baseDir: string): string {
  let content = html;
  const regex = /<!--\s*@include\s+['"]([^'"]+)['"]\s*-->/g;
  let depth = 0;
  const MAX_DEPTH = 10;
  while (regex.test(content) && depth++ < MAX_DEPTH) {
    content = content.replace(regex, (_, relPath: string) => {
      const target = resolve(baseDir, relPath);
      if (existsSync(target)) {
        return readFileSync(target, 'utf-8');
      }
      console.warn(`[html-include] File not found: ${target}`);
      return '';
    });
  }
  if (depth >= MAX_DEPTH && regex.test(content)) {
    console.warn('[html-include] Maximum include depth exceeded, possible circular include detected.');
  }
  return content;
}

function htmlModularBundlePlugin(): Plugin {
  return {
    name: 'html-modular-bundle',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        const expanded = expandHtmlIncludes(html, srcDir);
        return expanded
          .replaceAll('__APP_VERSION__', pkg.version)
          .replaceAll('__WHISPER_CPP_VERSION__', WHISPER_CPP_VERSION);
      }
    },
    configureServer(server: ViteDevServer): void {
      server.watcher.add([
        resolve(srcDir, 'views'),
        resolve(srcDir, 'components')
      ]);
      let reloadTimer: ReturnType<typeof setTimeout> | null = null;
      const triggerReload = (): void => {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          server.ws.send({ type: 'full-reload', path: '*' });
        }, 50);
      };
      server.watcher.on('all', (event: string, file: string) => {
        if (
          (event === 'add' || event === 'change' || event === 'unlink') &&
          file.endsWith('.html') &&
          !file.endsWith('index.html')
        ) {
          triggerReload();
        }
      });
    }
  };
}

export default defineConfig({
  root: 'src',
  plugins: [htmlModularBundlePlugin()],
  define: {
    '__APP_VERSION__': JSON.stringify(pkg.version),
    '__WHISPER_CPP_VERSION__': JSON.stringify(WHISPER_CPP_VERSION)
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'esnext'
  },
  server: {
    port: 1420,
    strictPort: true,
    host: true,
    fs: {
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        '..'
      ]
    }
  }
});
