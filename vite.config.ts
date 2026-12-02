import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
    ...(command === 'build'
      ? [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
            manifest: {
              id: '/',
              name: '智能日历与待办 · 离线英语研习室',
              short_name: '智能日历',
              description:
                '高颜值智能日历与全功能待办应用，内置全本地离线英语词库、新概念精讲与雅思听说读写备考实验室。',
              theme_color: '#FAFBF8',
              background_color: '#FAFBF8',
              display: 'standalone',
              start_url: '/',
              scope: '/',
              icons: [
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
            workbox: {
              globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
              maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
              navigateFallback: '/index.html',
              navigateFallbackDenylist: [/^\/api\//],
              cleanupOutdatedCaches: true,
              clientsClaim: true,
              skipWaiting: true,
              runtimeCaching: [
                {
                  urlPattern: /^\/data\/cn-math-taxonomy\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'cn-math-taxonomy-v1',
                    expiration: {
                      maxEntries: 30,
                      maxAgeSeconds: 60 * 60 * 24 * 90,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
              ],
            },
            devOptions: {
              enabled: false,
            },
          }),
        ]
      : []),
  ],
  server: {
    port: 3000,
    host: '0.0.0.0',
    hmr: false,
    ws: false,
    forwardConsole: false,
    watch: {
      ignored: [
        '**/public/data/**',
        '**/app/**',
        '**/gradle/**',
        '**/.gradle/**',
        '**/dist/**',
        '**/services/**',
      ],
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons';
          }
          if (id.includes('src/data/lawsData')) {
            return 'laws-data';
          }
          if (id.includes('src/data/ieltsData') || id.includes('src/data/englishVaultData') || id.includes('src/data/openIeltsData')) {
            return 'explore-english-data';
          }
          if (id.includes('src/data/lifeGuide')) {
            return 'life-guide-data';
          }
          if (id.includes('src/utils/lunarCalendar') || id.includes('src/utils/weatherService')) {
            return 'lunar-weather';
          }
          return undefined;
        },
      },
    },
  },
}));
