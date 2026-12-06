// Renders the PWA icons from public/board.svg (the Board mark: groove rails,
// bone lettering, one amber strip on #16130F). Run once and commit the PNGs:
//   node scripts/generate-pwa-icons.mjs
// Provenance: every PNG in public/icons/ comes from this script and board.svg,
// rendered by the Playwright Chromium already installed for the e2e suite. No
// stock imagery, no third-party artwork. board.svg's 32-unit grid scales to 192
// and 512 px by whole multiples (6x, 16x), so the rails stay on pixel edges.
//   icon-192.png / icon-512.png    purpose "any": the mark filling the square
//   icon-maskable-512.png          purpose "maskable": full-bleed board colour with the
//                                  mark inside the central safe zone (the platform
//                                  crops to a circle or squircle)
//   apple-touch-icon.png (180)     iOS home screen: opaque, no rounding (iOS adds it)
import { readFileSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'public/icons')
const board = readFileSync(resolve(root, 'public/board.svg'), 'utf8')
const BOARD_COLOUR = '#16130F'
const MAX_BYTES = 50 * 1024

const markInner = board
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>[\s\S]*$/, '')
    .replace(/<rect width="32" height="32"[^>]*\/>/, '')

// scale 1 reproduces board.svg exactly; the maskable mark is shrunk so its
// corners stay inside the 40% radius safe zone.
function iconSvg(size, scale) {
    const offset = (32 - 32 * scale) / 2
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
  <rect width="32" height="32" fill="${BOARD_COLOUR}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">${markInner}</g>
</svg>`
}

const icons = [
    { file: 'icon-192.png', size: 192, scale: 1 },
    { file: 'icon-512.png', size: 512, scale: 1 },
    { file: 'icon-maskable-512.png', size: 512, scale: 0.64 },
    { file: 'apple-touch-icon.png', size: 180, scale: 1 },
]

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch()
try {
    const page = await browser.newPage({ deviceScaleFactor: 1 })
    for (const { file, size, scale } of icons) {
        await page.setViewportSize({ width: size, height: size })
        await page.setContent(
            `<!doctype html><style>html,body{margin:0;background:${BOARD_COLOUR}}svg{display:block}</style>${iconSvg(size, scale)}`
        )
        const png = await page.screenshot({
            type: 'png',
            clip: { x: 0, y: 0, width: size, height: size },
        })
        const target = resolve(outDir, file)
        writeFileSync(target, png)
        const bytes = statSync(target).size
        console.log(`${file}  ${size}x${size}  ${bytes} bytes`)
        if (bytes > MAX_BYTES) throw new Error(`${file} is ${bytes} bytes, over the ${MAX_BYTES} byte budget`)
    }
} finally {
    await browser.close()
}
