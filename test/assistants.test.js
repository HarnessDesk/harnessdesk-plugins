import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '..')
const text = path => readFileSync(join(root, path), 'utf8')
const json = path => JSON.parse(text(path))
const claude = json('.claude-plugin/marketplace.json')
const codex = json('.agents/plugins/marketplace.json')

test('both marketplaces have the name the install commands use, and point at a package that is there', () => {
  assert.equal(`${claude.plugins[0].name}@${claude.name}`, 'harnessdesk@harnessdesk')
  assert.equal(`${codex.plugins[0].name}@${codex.name}`, 'harnessdesk@harnessdesk')
  assert.ok(existsSync(join(root, claude.plugins[0].source, '.claude-plugin/plugin.json')))
  assert.ok(existsSync(join(root, codex.plugins[0].source.path, '.codex-plugin/plugin.json')))
})

test('the two packages say the same: one version, one script, one skill', () => {
  assert.equal(json('assistants/claude-code/.claude-plugin/plugin.json').version, json('assistants/codex/.codex-plugin/plugin.json').version)
  assert.equal(text('assistants/claude-code/server/harnessdesk-mcp'), text('assistants/codex/server/harnessdesk-mcp'))
  const body = path => text(path).split('\n---\n')[1]
  assert.equal(body('assistants/claude-code/skills/harnessdesk/SKILL.md'), body('assistants/codex/skills/harnessdesk/SKILL.md'))
  for (const one of ['claude-code', 'codex']) assert.ok(statSync(join(root, 'assistants', one, 'server/harnessdesk-mcp')).mode & 0o100)
})

const script = join(root, 'assistants/codex/server/harnessdesk-mcp')
const entry = 'Contents/Resources/app.asar.unpacked/node_modules/@harnessdesk/cli/dist/src/bin.js'
/** A stand-in app whose program says which copy it is and what it was given. */
const app = (at, version, program = 'HarnessDesk') => {
  for (const one of ['Contents/MacOS', dirname(entry)]) mkdirSync(join(at, one), { recursive: true })
  writeFileSync(join(at, entry), '')
  writeFileSync(join(at, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>${program}</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`)
  writeFileSync(join(at, 'Contents/MacOS', program), `#!/bin/sh\necho "${version} $2 $ELECTRON_RUN_AS_NODE"\n`, { mode: 0o755 })
  return at
}
/** Runs the script as if this Mac had only these copies; /Applications is the machine's own, so it is taken out of the script. */
const start = (home, { named, spotlight = [], cwd = home } = {}) => {
  const bin = join(home, 'bin'); mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'mdfind'), `#!/bin/sh\ncat <<'LIST'\n${spotlight.join('\n')}\nLIST\n`, { mode: 0o755 })
  const copy = join(home, 'harnessdesk-mcp'); writeFileSync(copy, readFileSync(script, 'utf8').replace('recent /Applications/', `recent "${home}/System Applications"/`))
  const ran = spawnSync('/bin/sh', [copy], { cwd, encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...(named ? { HARNESSDESK_APP: named } : {}) } })
  return { code: ran.status, out: ran.stdout.trim(), said: ran.stderr }
}
const mac = { skip: process.platform !== 'darwin' && 'the script is for a Mac' }
const scratch = () => mkdtempSync(join(tmpdir(), 'hd assistants '))

test('an older copy in Applications does not hide a newer one elsewhere', mac, () => {
  const home = scratch(); app(join(home, 'System Applications/HarnessDesk.app'), '0.8.0-beta.3')
  assert.match(start(home).said, /HarnessDesk 0\.8\.0-beta\.3 on this Mac is too old/)
  const far = app(join(home, 'far away/HarnessDesk.app'), '0.8.0-beta.4')
  assert.equal(start(home, { spotlight: [join(home, 'gone.app'), far] }).out, '0.8.0-beta.4 mcp 1')
  app(join(home, 'Applications/HarnessDesk.app'), '0.8.0')
  assert.equal(start(home, { spotlight: [far] }).out, '0.8.0 mcp 1')
})

test('which versions are recent enough', mac, () => {
  for (const [version, fine] of [['0.7.3', false], ['0.8.0-beta.1', false], ['0.8.0-beta.4', true], ['0.8.0-beta.10', true], ['0.8.0', true], ['0.10.0', true], ['1.0.0', true]]) {
    const home = scratch(); app(join(home, 'Applications/HarnessDesk.app'), version)
    assert.equal(start(home).code, fine ? 0 : 127, version)
  }
})

test('a named copy is used whatever its version, name or spelling, and nothing else when it is not there', mac, () => {
  const home = scratch(); app(join(home, 'Applications/HarnessDesk.app'), '0.9.0')
  const one = app(join(home, '-build/Mine.app'), '0.1.0', 'Another Name')
  for (const named of [one, `${one}/`, `${one}/.`]) assert.equal(start(home, { named }).out, '0.1.0 mcp 1', named)
  assert.equal(start(home, { named: '-build/Mine.app' }).out, '0.1.0 mcp 1')
  assert.equal(start(home, { named: join(home, 'gone.app') }).code, 127)
})
