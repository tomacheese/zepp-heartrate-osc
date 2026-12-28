// Runs zeus with the app version taken from the latest release tag, then restores app.json
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

// "<tag>-<commits since>-g<hash>", with "-dirty" for uncommitted changes
function describe() {
  try {
    return execFileSync(
      'git',
      ['describe', '--tags', '--long', '--dirty', '--match', 'v[0-9]*'],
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
const version = /^v(\d+)\.(\d+)\.(\d+)-(\d+)-g[\da-f]+(-dirty)?$/.exec(
  describe()
)
if (version) {
  const [major, minor, tagged] = version.slice(1, 4).map(Number)
  const commits = Number(version[4])
  // Anything but the tagged release itself is a beta of the next patch version
  const beta = commits > 0 || !!version[5]
  const patch = beta ? tagged + 1 : tagged
  const app = JSON.parse(original)
  // Zepp OS wants an integer, so a beta has the code of the release it leads to
  app.app.version = {
    code: major * 1_000_000 + minor * 1000 + patch,
    name: `${major}.${minor}.${patch}${beta ? `-beta.${commits}` : ''}`,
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
