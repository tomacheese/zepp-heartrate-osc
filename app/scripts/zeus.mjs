// Runs zeus with the app version taken from the latest release tag, then restores app.json
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

function latestTag() {
  try {
    return execFileSync(
      'git',
      ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim()
  } catch {
    return '' // no tag, or not a git checkout: keep the placeholder
  }
}

const file = new URL('../app.json', import.meta.url)
const original = readFileSync(file, 'utf8')
const versionFile = new URL('../shared/version.js', import.meta.url)
const originalVersion = readFileSync(versionFile, 'utf8')
const version = /^v(\d+)\.(\d+)\.(\d+)$/.exec(latestTag())
if (version) {
  const [, major, minor, patch] = version.map(Number)
  const app = JSON.parse(original)
  // Zepp OS wants an integer that grows with every release
  app.app.version = {
    code: major * 1_000_000 + minor * 1000 + patch,
    name: `${major}.${minor}.${patch}`,
  }
  writeFileSync(file, JSON.stringify(app, null, 2))
  // getPackageInfo() in the App Service returns no version
  writeFileSync(
    versionFile,
    originalVersion.replace('0.0.0', () => app.app.version.name)
  )
  console.log(`app version ${app.app.version.name}`)
} else {
  console.log('No release tag found: building as 0.0.0')
}

// Stay alive on Ctrl+C so that app.json is restored after zeus exits
process.on('SIGINT', () => {})
try {
  const zeus = spawnSync('zeus', process.argv.slice(2), {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  process.exitCode = zeus.status ?? 1
} finally {
  writeFileSync(file, original)
  writeFileSync(versionFile, originalVersion)
}
