import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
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
