import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_CLIENT_DIR = path.join(ROOT_DIR, 'dist', 'client')
const WORKER_ENTRY = path.join(ROOT_DIR, 'worker', 'index.ts')

const FORBIDDEN_BUNDLE_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: 'Google AdSense', regex: /googlesyndication|adsbygoogle|adsense/i },
  { label: 'AdMaven', regex: /admaven|clksite/i },
  { label: 'Google Analytics', regex: /googletagmanager|google-analytics|\bgtag\s*\(/i },
  { label: 'NEXT_PUBLIC env leak', regex: /NEXT_PUBLIC_/ },
]

const FORBIDDEN_WORKER_IMPORTS = [
  /^node:/,
  /^pg$/,
  /^@hono\/node-server/,
  /^fs$/,
  /^path$/,
  /^http$/,
  /^https$/,
  /^net$/,
  /^tls$/,
  /^child_process$/,
  /^better-sqlite3$/,
]

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = []
  const staticImportExport =
    /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g
  let match: RegExpExecArray | null
  while ((match = staticImportExport.exec(source)) !== null) {
    specifiers.push(match[1])
  }
  const dynamicImport = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  while ((match = dynamicImport.exec(source)) !== null) {
    specifiers.push(match[1])
  }
  return specifiers
}

function resolveLocalTsFile(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

function walkStaticImportGraph(entryFile: string): {
  files: string[]
  externalSpecifiers: { file: string; specifier: string }[]
} {
  const visited = new Set<string>()
  const queue = [entryFile]
  const externalSpecifiers: { file: string; specifier: string }[] = []

  while (queue.length > 0) {
    const current = queue.shift()!
    if (visited.has(current)) continue
    visited.add(current)

    const source = fs.readFileSync(current, 'utf8')
    for (const specifier of extractImportSpecifiers(source)) {
      if (specifier.startsWith('.')) {
        const resolved = resolveLocalTsFile(current, specifier)
        if (resolved && !visited.has(resolved)) {
          queue.push(resolved)
        }
      } else {
        externalSpecifiers.push({
          file: path.relative(ROOT_DIR, current),
          specifier,
        })
      }
    }
  }

  return { files: [...visited], externalSpecifiers }
}

describe('Built-Artifact & Cloudflare Worker Compatibility Audit', () => {
  it('verifies dist/client/index.html, hashed JS/CSS bundles, and bundled fonts exist', () => {
    const indexPath = path.join(DIST_CLIENT_DIR, 'index.html')
    expect(fs.existsSync(indexPath)).toBe(true)

    const html = fs.readFileSync(indexPath, 'utf8')
    expect(html).toContain('<div id="root"')

    const jsMatches = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1])
    const cssMatches = [...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1])

    expect(jsMatches.length).toBeGreaterThanOrEqual(1)
    expect(cssMatches.length).toBeGreaterThanOrEqual(1)

    for (const assetUrl of [...jsMatches, ...cssMatches]) {
      // Content-hashed Vite output (e.g. index-AbC12345.js)
      expect(assetUrl).toMatch(/^\/assets\/.+-[A-Za-z0-9_-]{6,}\.(js|css)$/)
      const assetPath = path.join(DIST_CLIENT_DIR, assetUrl.replace(/^\//, ''))
      expect(fs.existsSync(assetPath)).toBe(true)
      expect(fs.statSync(assetPath).size).toBeGreaterThan(0)
    }

    const fontsDir = path.join(DIST_CLIENT_DIR, 'fonts')
    expect(fs.existsSync(fontsDir)).toBe(true)
    const fontFiles = fs.readdirSync(fontsDir)
    expect(fontFiles).toContain('GeistVF.woff')
    expect(fontFiles).toContain('GeistMonoVF.woff')
  })

  it('asserts zero AdSense, AdMaven, Google Analytics, or NEXT_PUBLIC leaks in dist/client/', () => {
    const assetsDir = path.join(DIST_CLIENT_DIR, 'assets')
    const filesToScan = [
      path.join(DIST_CLIENT_DIR, 'index.html'),
      ...fs
        .readdirSync(assetsDir)
        .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
        .map((f) => path.join(assetsDir, f)),
    ]

    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, 'utf8')
      for (const { label, regex } of FORBIDDEN_BUNDLE_PATTERNS) {
        expect(content, `${label} leaked in ${path.basename(filePath)}`).not.toMatch(regex)
      }
    }
  })

  it('verifies Tailwind custom theme tokens and utilities (bg-canvas, --canvas) are compiled in CSS', () => {
    const assetsDir = path.join(DIST_CLIENT_DIR, 'assets')
    const cssFiles = fs
      .readdirSync(assetsDir)
      .filter((f) => f.endsWith('.css'))
      .map((f) => path.join(assetsDir, f))

    expect(cssFiles.length).toBeGreaterThanOrEqual(1)
    const combinedCss = cssFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

    expect(combinedCss).toContain('.bg-canvas')
    expect(combinedCss).toContain('--canvas')
    expect(combinedCss).toContain('--surface')
    expect(combinedCss).toContain('--accent')
  })

  it('guarantees worker/index.ts transitive import graph has zero Node-only imports', () => {
    expect(fs.existsSync(WORKER_ENTRY)).toBe(true)
    const { files, externalSpecifiers } = walkStaticImportGraph(WORKER_ENTRY)

    // Sanity check: walker actually traversed worker -> app -> services -> d1
    const relFiles = files.map((f) => path.relative(ROOT_DIR, f).replace(/\\/g, '/'))
    expect(relFiles).toContain('worker/index.ts')
    expect(relFiles).toContain('server/app.ts')
    expect(relFiles).toContain('server/services/kanban.ts')
    expect(relFiles).toContain('server/services/auth.ts')
    expect(relFiles).toContain('server/db/adapters/d1.ts')

    // Ensure Node-only adapters are NEVER pulled into worker graph
    expect(relFiles).not.toContain('server/db/adapters/node-sqlite.ts')
    expect(relFiles).not.toContain('server/db/adapters/pg.ts')
    expect(relFiles).not.toContain('server/node.ts')

    for (const { file, specifier } of externalSpecifiers) {
      for (const forbidden of FORBIDDEN_WORKER_IMPORTS) {
        expect(
          specifier,
          `Forbidden Node-only import "${specifier}" found in ${file}`
        ).not.toMatch(forbidden)
      }
    }
  })
})
