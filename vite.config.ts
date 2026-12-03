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
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(BUILD) }) },
  }
}

// base './' lets the built app run from GitHub Pages (amrjacob.github.io/archMGMT/)
// or any static host without changes.
export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __ARCHMGMT_BUILD__: JSON.stringify(BUILD) },
  base: './',
})
