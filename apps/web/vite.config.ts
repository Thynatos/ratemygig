import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

// Release identifier shared by the runtime SDK (env.ts) and the sourcemap
// upload, so stack traces resolve against the exact deployed build. CI and
// Vercel both provide a commit SHA; local builds fall back to null.
const sentryRelease =
    process.env.SENTRY_RELEASE ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    null

// https://vite.dev/config/
const sentryPluginEnabled =
  Boolean(sentryRelease && process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT)

export default defineConfig({
  plugins: [
    react(),
    // injectManifest, not generateSW: the worker needs hand-written push and
    // notificationclick handlers plus a navigation denylist, and a generated
    // worker cannot hold them without an importScripts side file that would
    // sit outside the precache and the type-checker. src/sw.ts is that worker.
    // registerType 'autoUpdate' (with skipWaiting/clientsClaim in the worker)
    // swaps the shell as soon as a new build activates, so a bad deploy cannot
    // strand a user on a stale shell. injectRegister is off: the production CSP
    // forbids inline scripts, so src/app/registerServiceWorker.ts registers it.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      devOptions: { enabled: false },
      manifest: {
        id: '/',
        name: 'ratemygig',
        short_name: 'ratemygig',
        description:
          "Keep a permanent record of every gig you've been to. Log the night, rate the room, and get your history back as numbers.",
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // The Board palette: groove (#0C0A08) behind the board, as in index.html's theme-color.
        theme_color: '#0C0A08',
        background_color: '#0C0A08',
        categories: ['music', 'entertainment'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // Explicit extensions: hidden sourcemaps sit in dist/assets and must not be precached.
        globPatterns: ['**/*.{js,css,html,woff2,svg,png,webmanifest}'],
        globIgnores: ['**/*.map', 'og-fallback.png', 'og-shell.html', 'icons/apple-touch-icon.png'],
      },
    }),
    // Uploads hidden sourcemaps to Sentry at build time. Skips itself when
    // SENTRY_AUTH_TOKEN is absent (local dev, PR builds without secrets).
    ...(sentryPluginEnabled
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            release: { name: sentryRelease! },
            sourcemaps: { assets: './dist/assets' },
            telemetry: false,
          }),
        ]
      : []),
  ],
  define: {
    'import.meta.env.VITE_SENTRY_RELEASE': JSON.stringify(sentryRelease),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './src/shared'),
      '@features': path.resolve(__dirname, './src/features'),
      '@core': path.resolve(__dirname, '../../packages/core/src'),
      '@jobs': path.resolve(__dirname, '../../packages/jobs/src'),
    },
  },
  server: {
    port: 3000,
    open: true,
    fs: {
      allow: [path.resolve(__dirname, '..'), path.resolve(__dirname, '../..')],
    },
  },
  build: {
    // 'hidden': maps are emitted for the Sentry upload but no sourceMappingURL
    // comment is published — full source stays private while production stack
    // traces remain readable in Sentry.
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'supabase-vendor': ['@supabase/supabase-js'],
          'query-vendor': ['@tanstack/react-query'],
        },
      },
    },
  },
})
