// The index script and its check, against the pinned HarnessDesk: the digest is
// compared with the desktop's own, the index is read by the desktop's reader,
// and each version is fetched by the desktop's installer from a scratch git
// repository. No network, no desk, nothing installed.
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, beforeEach, test } from 'node:test'
import { digestOf, git, readPackage } from '../scripts/package-digest.mjs'
import { asksOf, buildIndex, checkIndex, loadDesk } from '../scripts/plugin-index.mjs'

const desk = await loadDesk()
const scratch = mkdtempSync(join(tmpdir(), 'hd-plugin-index-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const ADDRESS = 'https://example.com/plugins.json'
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
let root, repository, count = 0

const put = (path, content) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === 'string' || Buffer.isBuffer(content) ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const commit = (message) => {
  git(root, ['add', '-A'])
  return commitStaged(message)
}
const commitStaged = (message = 'Change') => {
  git(root, ['-c', 'user.name=Jane Doe', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', message])
  return git(root, ['rev-parse', 'HEAD']).toString().trim()
}
const manifest = (over = {}) => ({
  id: 'word-count', name: 'Word Count', description: 'Counts the words in a file.', version: '1.0.0', engines: { harnessdesk: '^1.4' },
  main: './index.js', permissions: { workspace: { read: true } }, ...over,
})
const listing = (over = {}) => ({
  by: 'Jane Doe', harnessdesk: '0.8.0', asks: { 'workspace.read': 'To read the file it counts.' },
  screenshot: { light: 'light.png', dark: 'dark.png', alt: 'The count beside a file.' }, ...over,
})
const index = () => JSON.parse(readFileSync(join(root, 'index/plugins.json'), 'utf8')).plugins
const write = (at = git(root, ['rev-parse', 'HEAD']).toString().trim()) => {
  let listed = []
  try { listed = index() } catch { /* the first write */ }
  const built = buildIndex({ desk, root, commit: at, repository, address: ADDRESS, listed })
  put('index/plugins.json', built.index)
  put('index/store.json', built.store)
  return built
}
const check = (over = {}) => checkIndex({ desk, root, commit: git(root, ['rev-parse', 'HEAD']).toString().trim(), ...over })

beforeEach(() => {
  root = join(scratch, `repository-${count += 1}`)
  mkdirSync(root)
  repository = pathToFileURL(root).href
  git(root, ['init', '-q', '-b', 'main'])
  put('plugins/word-count/harnessdesk.plugin.json', manifest())
  put('plugins/word-count/package.json', { name: 'word-count', version: '1.0.0', type: 'module', license: 'MIT' })
  put('plugins/word-count/index.js', 'export const apply = () => {}\n')
  put('listings/word-count/listing.json', listing())
  put('listings/word-count/light.png', PIXEL)
  put('listings/word-count/dark.png', PIXEL)
  put('index/config.json', { repository, address: ADDRESS })
  commit('Start')
})

test('the digest is the one HarnessDesk computes for the package it fetched', async () => {
  // Names whose order differs between bytes, UTF-16 and folder-by-folder walks, and everything the rule names.
  for (const path of ['a-b', 'a/b', 'a.txt', 'a0', 'B', 'é.txt', 'z/ﬀ.txt', 'z/😀.txt', 'with space.txt', 'nested/.git-notes', 'nested/.harnessdesk-source.json']) put(`plugins/word-count/${path}`, `${path}\n`)
  put('plugins/word-count/empty', '')
  put('plugins/word-count/bytes.bin', Buffer.from([0, 255, 10, 13, 10, 0]))
  put('plugins/word-count/run.sh', '#!/bin/sh\r\n')
  chmodSync(join(root, 'plugins/word-count/run.sh'), 0o755)
  put('.gitattributes', '* text=auto eol=crlf\n')
  symlinkSync('a/b', join(root, 'plugins/word-count/link'))
  // A link whose target is not UTF-8, which this disk cannot hold but git can.
  const target = git(root, ['hash-object', '-w', '--stdin'], { input: Buffer.from([0x78, 0xff]) }).toString().trim()
  // The two records an install writes, which a package's own copy of never counts.
  put('plugins/word-count/.harnessdesk-source.json', '{"kind":"npm"}')
  put('plugins/word-count/.harnessdesk-install.json', '{}')
  git(root, ['add', '-A'])
  git(root, ['update-index', '--add', '--cacheinfo', `120000,${target},plugins/word-count/odd-link`])
  const at = commitStaged()
  const ours = digestOf(readPackage(root, at, 'plugins/word-count'))

  const held = process.env.HARNESSDESK_PLUGINS
  process.env.HARNESSDESK_PLUGINS = join(scratch, 'plugins')
  try {
    const fetched = await desk.host.inspect(desk.protocol.gitSpecifier({ url: repository, ref: at, directory: 'plugins/word-count' }))
    assert.equal(ours, fetched.packageDigest)
    assert.equal(ours, await desk.host.packageDigest(fetched.directory))
  } finally {
    if (held === undefined) delete process.env.HARNESSDESK_PLUGINS
    else process.env.HARNESSDESK_PLUGINS = held
  }
})

test('the index is what HarnessDesk reads, and it fetches what is listed', async () => {
  const { index: text, store, entries } = write()
  const [entry] = desk.host.parsePluginIndex(text)
  const at = git(root, ['rev-parse', 'HEAD']).toString().trim()
  assert.deepEqual(entry, {
    id: 'word-count', name: 'Word Count', description: 'Counts the words in a file.', version: '1.0.0', engines: { harnessdesk: '^1.4' },
    source: { kind: 'git', url: repository, commit: at, directory: 'plugins/word-count' }, digest: entries[0].digest,
  })
  assert.deepEqual(JSON.parse(store).plugins[0].asks, [{ line: 'Read files in the open project', why: 'To read the file it counts.' }])
  assert.equal(JSON.parse(store).plugins[0].licence, 'MIT')
  assert.deepEqual(await check({ fetch: true }), { problems: [], notes: [] })
})

test('a listed plugin that changed needs a new version', async () => {
  const before = write().index
  put('plugins/word-count/index.js', 'export const apply = () => { /* changed */ }\n')
  commit()
  assert.deepEqual((await check()).problems, ['plugins/word-count: changed since 1.0.0 was listed, and still says 1.0.0. Give it a new version.'])
  assert.throws(() => write(), /changed since 1\.0\.0 was listed/)
  assert.equal(readFileSync(join(root, 'index/plugins.json'), 'utf8'), before)

  put('plugins/word-count/harnessdesk.plugin.json', manifest({ version: '0.9.0' }))
  commit()
  assert.match((await check()).problems.join('\n'), /0\.9\.0, is older than 1\.0\.0/)
})

test('a new version is listed above the one before it, which stays', async () => {
  const [first] = write().entries
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ version: '1.10.0' }))
  commit()
  assert.deepEqual(await check(), { problems: [], notes: ['word-count 1.10.0 is not listed yet. `npm run index` lists it.'] })
  const { entries } = write()
  assert.deepEqual(entries.map((entry) => entry.version), ['1.10.0', '1.0.0'])
  assert.deepEqual(entries[1], first)
  assert.deepEqual(await check({ fetch: true }), { problems: [], notes: [] })
})

test('a digest that does not match is named', async () => {
  write()
  const [entry] = index()
  put('index/plugins.json', { plugins: [{ ...entry, digest: `sha256:${'0'.repeat(64)}` }] })
  const { problems } = await check()
  assert.ok(problems.some((problem) => problem.includes('its digest is not the one of its commit')), problems.join('\n'))
})

test('what HarnessDesk would refuse, or leave out in silence, is a problem', async () => {
  write()
  const [entry] = index()
  put('index/plugins.json', { plugins: [entry, entry] })
  assert.match((await check()).problems.join('\n'), /HarnessDesk refuses it\. .*listed twice/)
  put('index/plugins.json', { plugins: [{ ...entry, description: 'x'.repeat(301) }] })
  assert.match((await check()).problems.join('\n'), /HarnessDesk leaves its description out/)
  put('index/plugins.json', '{')
  assert.match((await check()).problems.join('\n'), /HarnessDesk refuses it\. .*not JSON/)
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ description: 'x'.repeat(301) }))
  assert.throws(() => write(commit()), /description is 301 characters/)
})

test('a plugin the pinned HarnessDesk cannot run is not listed', async () => {
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ engines: { harnessdesk: '^99.0' } }))
  commit()
  assert.throws(() => write(), /needs a newer HarnessDesk/)
})

test('an entry names the commit that last changed the plugin, not the newest one', async () => {
  const at = git(root, ['rev-parse', 'HEAD']).toString().trim()
  put('notes.md', 'Nothing a plugin holds.\n')
  const { entries } = write(commit('Notes'))
  assert.equal(entries[0].source.commit, at)
  commit('List 1.0.0')
  assert.deepEqual((await check()).problems, [])
})

test('a listed version is never replaced, and its commit stays in the history', async () => {
  write()
  const base = commit('List 1.0.0')
  const [entry] = index()
  // The same version listed again from another commit: right in itself, and not what people installed.
  put('plugins/word-count/index.js', 'export const apply = () => { /* changed */ }\n')
  const changed = commit()
  rmSync(join(root, 'index/plugins.json'))
  const [again] = write(changed).entries
  assert.notEqual(again.digest, entry.digest)
  assert.deepEqual((await check()).problems, [])
  assert.match((await check({ base })).problems.join('\n'), /was listed with another digest/)

  git(root, ['reset', '-q', '--hard', base])
  put('index/plugins.json', { plugins: [again] })
  assert.match((await check()).problems.join('\n'), /is not in this branch's history/)
})

test('a listing says everything docs/listing.md asks for', async () => {
  put('listings/word-count/listing.json', { by: '', harnessdesk: 'new', downloads: 5, asks: { shell: 'To run wc.' }, screenshot: { light: 'light.png', dark: 'missing.png' } })
  put('plugins/word-count/package.json', { name: 'word-count' })
  commit()
  assert.throws(() => write(), (error) => {
    for (const expected of [/no field is named "downloads"/, /add "by"/, /add "harnessdesk"/, /add "license"/, /asks\["workspace\.read"\] must say why it needs "Read files in the open project"/, /asks\["shell"\] is not something/, /screenshot\.alt/, /missing\.png: missing/]) assert.match(error.message, expected)
    return true
  })
})

test('a file made executable, or no longer so, is a change', async () => {
  put('plugins/word-count/run.sh', '#!/bin/sh\n')
  chmodSync(join(root, 'plugins/word-count/run.sh'), 0o755)
  commit()
  write()
  assert.deepEqual((await check()).problems, [])
  chmodSync(join(root, 'plugins/word-count/run.sh'), 0o644)
  commit()
  assert.match((await check()).problems.join('\n'), /changed since 1\.0\.0 was listed/)
  assert.throws(() => write(), /changed since 1\.0\.0 was listed/)
})

test('a listed version keeps the commit it was listed from', async () => {
  put('plugins/word-count/run.sh', '#!/bin/sh\n')
  commit()
  write()
  const base = commit()
  chmodSync(join(root, 'plugins/word-count/run.sh'), 0o755)
  const [entry] = index()
  put('index/plugins.json', { plugins: [{ ...entry, source: { ...entry.source, commit: commit() } }] })
  assert.match((await check({ base })).problems.join('\n'), /was listed from .* A listed version keeps its commit/)
})

/** A HarnessDesk that no longer takes the manifest of 1.0.0. */
const newerDesk = () => ({ ...desk, host: { ...desk.host, parseManifest: (written, at) => {
  if (written.version === '1.0.0') throw new Error('made for another plugin API')
  return desk.host.parseManifest(written, at)
} } })

for (const [said, name] of [['without a name', undefined], ['with a blank name', '  ']]) {
  test(`an old version ${said} stays good when a newer HarnessDesk no longer takes its manifest`, async () => {
    put('plugins/word-count/harnessdesk.plugin.json', manifest({ name, engines: { harnessdesk: ' ^1.4 ' } }))
    commit()
    write()
    assert.equal(index()[0].name, 'word-count')
    put('plugins/word-count/harnessdesk.plugin.json', manifest({ version: '2.0.0' }))
    commit()
    // Before the new version is listed the page cannot be drawn, and the check says what to run.
    assert.deepEqual((await check({ desk: newerDesk() })).problems, ['index/store.json: not what the index and the listings say. Run `npm run index`.'])
    write()
    assert.deepEqual((await check({ desk: newerDesk() })).problems, [])
  })
}

test('an address HarnessDesk refuses is replaced in the versions already listed', () => {
  write()
  const [entry] = index()
  put('index/plugins.json', { plugins: [{ ...entry, source: { ...entry.source, url: 'http://plugins.example.org/catalog.git' } }] })
  write()
  assert.deepEqual(index(), [entry])
})

test('what HarnessDesk leaves out of an entry is not written again', async () => {
  write()
  const [entry] = index()
  put('index/plugins.json', { plugins: [{ ...entry, by: 'Jane Doe' }] })
  write()
  assert.deepEqual(index(), [entry])
  assert.deepEqual((await check()).problems, [])
})

test('a version that was listed cannot be dropped while the plugin stays', async () => {
  write()
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ version: '1.1.0' }))
  commit()
  write()
  const base = commit()
  const dropped = index().filter((entry) => entry.version !== '1.1.0')
  put('index/plugins.json', { plugins: dropped })
  assert.match((await check({ base })).problems.join('\n'), /word-count 1\.1\.0 was listed at .* and is gone/)

  // Taking the whole plugin off is allowed.
  rmSync(join(root, 'listings/word-count'), { recursive: true })
  put('listings/.keep', '')
  write()
  assert.deepEqual((await check({ base })).problems, [])
})

test('an entry holds what HarnessDesk reads, and the commit that changed the plugin', async () => {
  write()
  const [entry] = index()
  const rewrite = (over) => put('index/plugins.json', { plugins: [{ ...entry, ...over }] })
  rewrite({ by: 'Somebody else' })
  assert.match((await check()).problems.join('\n'), /HarnessDesk leaves its by out/)
  put('README.md', 'Later work\n')
  rewrite({ source: { ...entry.source, commit: commit() } })
  assert.match((await check()).problems.join('\n'), /its source is not what its manifest and history say/)
  put('index/plugins.json', { plugins: [entry], generated: 'today' })
  assert.match((await check()).problems.join('\n'), /HarnessDesk reads only "plugins"/)
})

test('what HarnessDesk tidies in a manifest is not a mismatch', async () => {
  const { name: _, ...unnamed } = manifest({ engines: { harnessdesk: ' ^1.4 ' } })
  put('plugins/word-count/harnessdesk.plugin.json', unnamed)
  commit()
  write()
  assert.deepEqual(await check(), { problems: [], notes: [] })
})

test('the address is one HarnessDesk takes, and a desk reading it gets this index', async () => {
  put('index/config.json', { repository, address: 'http://example.com/plugins.json' })
  assert.match((await check()).problems.join('\n'), /index\/config\.json: address/)

  const address = pathToFileURL(join(root, 'published.json')).href
  put('index/config.json', { repository, address })
  const built = buildIndex({ desk, root, commit: git(root, ['rev-parse', 'HEAD']).toString().trim(), repository, address })
  put('index/plugins.json', built.index)
  put('index/store.json', built.store)
  assert.match((await check({ fetch: true })).notes.join('\n'), /does not get this index yet/)
  put('published.json', built.index)
  assert.deepEqual(await check({ fetch: true }), { problems: [], notes: [] })
})

test('two secrets that read the same each need their reason', async () => {
  const secret = (name) => ({ name, label: 'API token', kind: 'bearer', hosts: ['api.example.com'] })
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ proposedApi: ['secrets'], permissions: { secrets: [secret('primary'), secret('fallback')] } }))
  put('listings/word-count/listing.json', listing({ asks: { 'secrets.primary': 'To sign in.' } }))
  commit()
  assert.throws(() => write(), /asks\["secrets\.fallback"\] must say why/)
  put('listings/word-count/listing.json', listing({ asks: { 'secrets.primary': 'To sign in.', 'secrets.fallback': 'When the first is refused.' } }))
  assert.deepEqual(JSON.parse(write().store).plugins[0].asks.map((ask) => ask.why), ['To sign in.', 'When the first is refused.'])
})

test('a picture that holds no picture is not one', () => {
  put('listings/word-count/light.png', Buffer.concat([PIXEL.subarray(0, 8), Buffer.alloc(16)]))
  assert.throws(() => write(), /light\.png: not a PNG/)
})

test('store.json follows the listing', async () => {
  write()
  put('listings/word-count/listing.json', listing({ by: 'Jane Doe and friends' }))
  assert.match((await check()).problems.join('\n'), /index\/store\.json: not what the index and the listings say/)
  write()
  assert.deepEqual((await check()).problems, [])
})

test('only a step the person is asked about by default is listed as one that waits', () => {
  const step = (id, over) => ({ id, sentence: `Post the {what} for ${id}`, undoable: true, audience: 'private', ...over })
  put('plugins/word-count/harnessdesk.plugin.json', manifest({ proposedApi: ['consent'], actions: [step('one'), step('two', { default: 'act', fromNowOn: true }), step('three', { default: 'act' })] }))
  // Three asks for Act without letting the person say yes from now on, and HarnessDesk holds that to Ask.
  assert.deepEqual(JSON.parse(write(commit()).store).plugins[0].waitsForYou, ['Post the {what} for one', 'Post the {what} for three'])
})

test('every permission HarnessDesk has a sentence for has a key here', () => {
  const permissions = {
    browser: true, computer: true, ios: true, android: true, editor: true, team: true, forge: { publish: true, write: true },
    workspace: { read: true, write: true }, shell: true, network: { hosts: ['example.com'] }, agents: { invoke: true },
    ui: { contribute: true, phone: true }, app: true, secrets: [{ name: 'key', label: 'Key', kind: 'bearer', hosts: ['example.com'], read: true }],
  }
  const asks = asksOf(desk, { permissions })
  assert.deepEqual(asks.map((ask) => ask.line), desk.protocol.describePermissions(desk.host.mergePermissions(permissions)))
  assert.equal(new Set(asks.map((ask) => ask.key)).size, 17)
})
