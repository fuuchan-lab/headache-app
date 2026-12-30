import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// 版番号はビルドした日時（日本時間）。版番号・クレジットの表示と、新しい版への切り替えは public/appver.js
const appVersion = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace(/-/g, '.').replace('T', '.').replace(':', '')
const appver = {
  name: 'appver',
  transformIndexHtml: () => [
    { tag: 'script', attrs: { src: './appver.js', 'data-version': appVersion, defer: true }, injectTo: 'head' as const },
  ],
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  // iPhone 7（iOS 15 までしか上がらない）でも動くよう、Safari 15 で読める書き方に変換する
  build: { target: ['es2021', 'safari15', 'chrome100'] },
  // 端末の中の OCR を動かす Worker（src/scan/ocrWorker.ts）。中で import() を使うので、ES モジュールで出力する
  worker: { format: 'es' },
  plugins: [
    appver,
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeManifestIcons: false,
      includeAssets: ['favicon.svg', 'favicon.ico', 'favicon-16.png', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: '頭痛ログ',
        short_name: '頭痛ログ',
        description: '頭痛の度合い・服薬・気圧を記録します',
        lang: 'ja',
        id: './',
        display: 'standalone',
        orientation: 'portrait',
        categories: ['health', 'medical', 'lifestyle'],
        start_url: './',
        scope: './',
        background_color: '#f4f7f6',
        theme_color: '#0f766e',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          // Android が丸や角丸に切り抜いても絵柄が欠けないよう、全面の背景で絵柄を中央に寄せた専用のアイコン
          { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 電波がない時に開いても、画面・ヘルプまで表示できるよう、端末に保存しておく。
        // ホーム画面に追加する時だけ使う大きいアイコンは、OS が別に保存するので入れない（includeManifestIcons も切る）
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest}'],
        // 端末の中の OCR（AI のキーが無い時の写真の読み取り）の部品は大きい（モデル約 21MB・wasm 約 10MB・ONNX Runtime の
        // JS 約 200KB）。使わない人にまで最初に保存させないよう、まとめて保存する一覧には入れない
        // （下の runtimeCaching で、初めて使う時に保存する）
        // Claude の API キーを入れた人だけが使う部品（約 190KB）も同じく、使う時に保存する
        globIgnores: ['icon-512.png', 'icon-maskable-*.png', '**/ort*.js', '**/*.wasm', '**/*.onnx', 'ocr/**', '**/aiAnthropic*.js'],
        runtimeCaching: [
          {
            // Claude で写真を読み取る時の部品。初めて使う時に読み込んで保存する（ファイル名に中身の印が付くので、古くならない）
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/aiAnthropic[^/]*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'ai-parts',
              expiration: { maxEntries: 4 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // 端末の中の OCR（PaddleOCR）のモデル（ocr/ フォルダー）と、それを動かす ONNX Runtime（wasm と JS）。
            // どちらもこのサイトから配る。一度読み込んだら端末に保存し、電波のない所でも読み取れるようにする
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              (/\/ocr\/[^/]+\.(?:onnx|txt)$/.test(url.pathname) || /\/assets\/ort[^/]*\.(?:wasm|js)$/.test(url.pathname)),
            handler: 'CacheFirst',
            options: {
              cacheName: 'paddle-ocr',
              expiration: { maxEntries: 10, maxAgeSeconds: 365 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        // 新しい版が公開されたら、次に開いた時にすぐ切り替える（古い版のキャッシュは消す）
        cleanupOutdatedCaches: true,
        // help.html・privacy.html は SPA ではない単独のページ。指定しないと、オフライン対応の仕組みが
        // これらへの移動をすべてアプリ本体（index.html）に差し替えてしまい、開けなくなる。
        // 照合はパス＋クエリ（?lang=ja など）に対して行われるので、クエリ付きも除外する
        // .well-known（Android アプリとサイトの紐づけ）も、アプリ本体に差し替えない
        // help.html は ?lang=ja / ?lang=en を付けて開く。端末に保存したページは「help.html」の名前で
        // 登録されるので、lang を無視して照合しないと、オフラインの時にヘルプが開けない
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^lang$/],
        navigateFallbackDenylist: [/\/help\.html(\?.*)?$/, /\/privacy\.html(\?.*)?$/, /\/\.well-known\//],
      },
    }),
  ],
})
