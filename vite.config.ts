import { defineConfig, type Plugin } from 'vite'
import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'

/**
 * Which build this is: the commit it was built from and when. Shown at the foot of Settings, and
 * written beside the app as version.json, which the app reads to notice a newer one (the same
 * arrangement as CAzen).
 */
const BUILD = (() => {
  let sha = (process.env.GITHUB_SHA ?? '').slice(0, 7)
  if (!sha) { try { sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { sha = 'local' } }
  return { sha, at: new Date().toISOString() }
})()

function versionFile(): Plugin {
  return {
    name: 'archmgmt-version-file',
    apply: 'build',
    // Which build this is goes in the page, not the code, so the code's files keep their names when only the
    // build time or commit changes.
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'archmgmt-build', content: JSON.stringify(BUILD) }, injectTo: 'head' }]
    },
    // Also lists the app's own files (the start-up script and its styles, named by their contents): they change only
    // when the app itself changes, so a release that leaves the app alone (README, Revit add-in, build scripts)
    // doesn't ask anyone to reload.
    generateBundle(_, bundle) {
      const files: string[] = []
      for (const f of Object.values(bundle)) {
        if (f.type !== 'chunk' || !f.isEntry) continue
        files.push(f.fileName, ...((f as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata?.importedCss ?? []))
      }
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ ...BUILD, files: files.map((n) => n.split('/').pop()).sort() }) })
    },
  }
}

// base './' lets the built app run from GitHub Pages (amrjacob.github.io/archMGMT/)
// or any static host without changes.
export default defineConfig({
  plugins: [react(), versionFile()],
  base: './',
})
