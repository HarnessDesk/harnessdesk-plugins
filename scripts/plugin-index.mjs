#!/usr/bin/env node
// HarnessDesk's own plugin index: the JSON file a desk reads in Customize ›
// Plugins › Plugin index, written from the plugins in this repository.
//
//   node scripts/plugin-index.mjs write [--commit <rev>] [--repository <url>] [--out <folder>]
//   node scripts/plugin-index.mjs check [--commit <rev>] [--base <rev>] [--fetch]
//
// A plugin is listed when it has a folder in `listings/` (docs/listing.md).
// `write` adds each listed plugin's version at the commit and keeps every
// version already listed, so nothing a person installed is taken away. It
// writes two files:
//
//   index/plugins.json  what a desk reads, in the desktop's format and nothing else
//   index/store.json    the same plugins with their listings, for the store page
//
// `check` changes nothing and prints one line for each thing wrong. `--fetch`
// also has the desktop's own installer fetch every version from the address
// the index gives and hold it to its digest, and says whether a desk reading
// the index's own address gets this index: run it before an index goes live and
// again once it is.
//
// The manifest, the index and the permission sentences are read by the
// HarnessDesk pinned in harnessdesk.json, never by a second reading of its rules.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { atPin, checkout } from './harnessdesk.mjs'
import { digestOf, git, readPackage } from './package-digest.mjs'

const MANIFEST = 'harnessdesk.plugin.json'
const INDEX = 'index/plugins.json'
const STORE = 'index/store.json'
const CONFIG = 'index/config.json'
/** The most the desktop's index keeps of each; it leaves out a longer one without saying so. */
const LIMITS = { name: 80, description: 300 }
const MOST_BYTES = 1024 * 1024

const deskModule = (name) => {
  if (!process.env.HARNESSDESK_CHECKOUT && !atPin()) throw new Error('HarnessDesk in .harnessdesk/ is not at the pin. Run `npm run harnessdesk`.')
  return import(pathToFileURL(join(process.env.HARNESSDESK_CHECKOUT || checkout, `packages/${name}/dist/src/index.js`)).href)
}
export const loadDesk = async () => ({ host: await deskModule('cordis-host'), protocol: await deskModule('protocol') })

const json = (value) => `${JSON.stringify(value, null, 2)}\n`
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const quiet = (work) => { try { return work() } catch { return null } }
const short = (commit) => commit.slice(0, 9)
const said = (value) => typeof value === 'string' && value.trim() !== ''

// --- one plugin at one commit

/** A plugin's files at `commit`: its manifest as written, its package.json and its digest. */
const readFiles = (root, commit, id) => {
  const directory = `plugins/${id}`
  const files = readPackage(root, commit, directory)
  const parse = (path) => {
    const file = files.find((one) => one.path === path && !one.link)
    if (!file) return undefined
    try { return JSON.parse(file.bytes.toString('utf8')) } catch { throw new Error(`${directory}/${path} is not JSON at ${short(commit)}.`) }
  }
  const written = parse(MANIFEST)
  if (written === undefined) throw new Error(`${directory} has no ${MANIFEST} at ${short(commit)}.`)
  return { id, directory, written, packageJson: parse('package.json') ?? {}, digest: digestOf(files) }
}

/** The same, for a plugin that is listed as it is now: the desktop accepts its manifest, and the index can show it whole. */
const readPlugin = (desk, root, commit, id) => {
  const { written, ...plugin } = readFiles(root, commit, id)
  const { directory } = plugin
  const path = `${directory}/${MANIFEST}`
  const { manifest } = desk.host.parseManifest(written, { path, directory, source: { kind: 'local', path: directory } })
  if (manifest.id !== id) throw new Error(`${path}: id is ${manifest.id}, and its folder is ${id}.`)
  if (!manifest.version || !desk.protocol.parsePluginVersion(manifest.version)) throw new Error(`${path}: version must be a version such as 1.0.0.`)
  if (!manifest.engines) throw new Error(`${path}: add "engines": { "harnessdesk": "^1.6" }, the plugin API it was made for.`)
  for (const [field, limit] of Object.entries(LIMITS)) {
    if (!said(manifest[field]) || manifest[field] !== manifest[field].trim()) throw new Error(`${path}: add a ${field}, with no space around it.`)
    if (manifest[field].length > limit) throw new Error(`${path}: ${field} is ${manifest[field].length} characters. The index shows at most ${limit}, and leaves out a longer one.`)
  }
  return { ...plugin, manifest }
}

/** The manifest as HarnessDesk reads it, or tidied the same way when this HarnessDesk no longer takes a plugin that old. */
const asRead = (desk, { id, directory, written }) =>
  quiet(() => desk.host.parseManifest(written, { path: `${directory}/${MANIFEST}`, directory, source: { kind: 'local', path: directory } }).manifest)
  ?? { ...written, name: said(written.name) ? written.name : id, engines: { harnessdesk: String(written.engines?.harnessdesk).trim() } }

/** Git's id for the plugin's folder at a commit: its files, their bytes and whether each can be run. Null for a commit that is not here. */
const treeOf = (root, commit, directory) => quiet(() => git(root, ['rev-parse', '--verify', `${commit}:${directory}`]).toString().trim())

/** The commit that last changed the plugin, so later work on anything else does not decide what the index names. */
const changedAt = (root, commit, { directory }) => git(root, ['log', '-1', '--format=%H', commit, '--', directory]).toString().trim() || commit

const entryOf = (plugin, commit, repository) => ({
  id: plugin.id,
  name: plugin.manifest.name,
  description: plugin.manifest.description,
  version: plugin.manifest.version,
  engines: { harnessdesk: plugin.manifest.engines?.harnessdesk },
  source: { kind: 'git', url: repository, commit, directory: plugin.directory },
  digest: plugin.digest,
})

// --- what a plugin asks for, in the desktop's words

/** Each permission a listing gives a reason for: its key there, and the part of the manifest it is. */
const grants = (permissions) => {
  const forge = permissions.forge === true ? { publish: true } : permissions.forge || {}
  return [
    ['browser', permissions.browser, { browser: true }],
    ['computer', permissions.computer, { computer: true }],
    ['ios', permissions.ios, { ios: true }],
    ['android', permissions.android, { android: true }],
    ['editor', permissions.editor, { editor: true }],
    ['team', permissions.team, { team: true }],
    ['forge.publish', forge.publish, { forge: { publish: true, write: false } }],
    ['forge.write', forge.write, { forge: { publish: false, write: true } }],
    ['workspace.read', permissions.workspace.read, { workspace: { read: true } }],
    ['workspace.write', permissions.workspace.write, { workspace: { write: true } }],
    ['shell', permissions.shell, { shell: true }],
    ['network', permissions.network.hosts.length > 0, { network: permissions.network }],
    ['agents.invoke', permissions.agents.invoke, { agents: { invoke: true } }],
    ['ui.contribute', permissions.ui.contribute, { ui: { contribute: true } }],
    ['ui.phone', permissions.ui.phone, { ui: { contribute: false, phone: true } }],
    ['app', permissions.app, { app: true }],
    ...permissions.secrets.map((secret) => [`secrets.${secret.name}`, true, { secrets: [secret] }]),
  ].filter(([, asked]) => asked).map(([key, , part]) => ({ key, part }))
}

/** What the install dialog says the plugin will be able to do, each line with its key in the listing. */
export const asksOf = (desk, manifest) => {
  const all = desk.host.mergePermissions(manifest.permissions)
  const found = grants(all)
  const asks = found.flatMap(({ key, part }) =>
    desk.protocol.describePermissions(desk.host.mergePermissions(part)).map((line) => ({ key, line })))
  const lines = found.length === 0 ? [] : desk.protocol.describePermissions(all)
  const unknown = lines.filter((line) => !asks.some((ask) => ask.line === line))
  if (unknown.length > 0) throw new Error(`HarnessDesk says "${unknown[0]}", and scripts/plugin-index.mjs has no key for that permission. Add it to \`grants\`.`)
  // Two secrets can read the same, and each still has its own key.
  return lines.map((line) => asks.splice(asks.findIndex((ask) => ask.line === line), 1)[0])
}

// --- a listing (docs/listing.md)

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** A PNG from its first bytes to its last, with a size. */
const isPicture = (bytes) => bytes.length > 45 && bytes.subarray(0, 8).equals(PNG) && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0
  && bytes.subarray(-8, -4).toString('latin1') === 'IEND'
const FIELDS = ['by', 'harnessdesk', 'needs', 'asks', 'screenshot']

/** A listing and what is missing from it, against the plugin it lists. */
const readListing = (desk, root, plugin) => {
  const at = `listings/${plugin.id}/listing.json`
  const problems = []
  let listing
  try {
    listing = readJson(join(root, at))
  } catch (error) {
    return { problems: [error.code === 'ENOENT' ? `${at}: missing.` : `${at}: not valid JSON. ${error.message}`] }
  }
  for (const field of Object.keys(listing)) if (!FIELDS.includes(field)) problems.push(`${at}: no field is named "${field}". It takes ${FIELDS.join(', ')}.`)
  if (!said(listing.by)) problems.push(`${at}: add "by", the name of who made it.`)
  if (!said(listing.harnessdesk) || !desk.protocol.parsePluginVersion(listing.harnessdesk)) problems.push(`${at}: add "harnessdesk", the oldest HarnessDesk version you ran it on, such as "0.8.0".`)
  if (listing.needs !== undefined && !(Array.isArray(listing.needs) && listing.needs.every(said))) problems.push(`${at}: "needs" is a list of what must be on the computer, one short line each.`)
  if (!said(plugin.packageJson.license)) problems.push(`${plugin.directory}/package.json: add "license", such as "MIT".`)

  const asks = asksOf(desk, plugin.manifest)
  const keys = new Set(asks.map((ask) => ask.key))
  const reasons = typeof listing.asks === 'object' && listing.asks !== null ? listing.asks : {}
  for (const key of keys) {
    if (!said(reasons[key])) problems.push(`${at}: asks["${key}"] must say why it needs "${asks.find((ask) => ask.key === key).line}".`)
  }
  for (const key of Object.keys(reasons)) if (!keys.has(key)) problems.push(`${at}: asks["${key}"] is not something the plugin asks for. Take it out.`)

  const shot = typeof listing.screenshot === 'object' && listing.screenshot !== null ? listing.screenshot : {}
  if (!said(shot.alt)) problems.push(`${at}: screenshot.alt must say what the picture shows.`)
  const size = {}
  for (const theme of ['light', 'dark']) {
    const file = shot[theme]
    if (!said(file) || !/^[a-z0-9-]+\.png$/.test(file)) { problems.push(`${at}: screenshot.${theme} must name a .png beside the listing.`); continue }
    const bytes = quiet(() => readFileSync(join(root, 'listings', plugin.id, file)))
    if (!bytes) problems.push(`listings/${plugin.id}/${file}: missing. It is the listing's ${theme} screenshot.`)
    else if (!isPicture(bytes)) problems.push(`listings/${plugin.id}/${file}: not a PNG.`)
    else size[theme] = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  return { listing, asks, size, problems }
}

/** One plugin for the store page: its newest index entry, its listing, and what the install dialog will say. */
const storeEntry = (desk, entry, plugin, { listing, asks, size }) => ({
  ...entry,
  by: listing.by.trim(),
  licence: plugin.packageJson.license,
  harnessdesk: listing.harnessdesk,
  needs: listing.needs ?? [],
  asks: asks.map(({ key, line }) => ({ line, why: listing.asks[key].trim() })),
  // Only what the person is asked by default, as the manifest says it, each {blank} a value of the moment.
  waitsForYou: desk.protocol.readPluginActions(plugin.manifest.actions).actions.filter((action) => action.defaultMode === 'ask').map((action) => action.sentence),
  proposedApis: plugin.manifest.proposedApi ?? [],
  screenshot: {
    alt: listing.screenshot.alt.trim(),
    light: { file: `${plugin.id}/${listing.screenshot.light}`, ...size.light },
    dark: { file: `${plugin.id}/${listing.screenshot.dark}`, ...size.dark },
  },
})

// --- the two commands

const compare = (desk) => (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : desk.protocol.comparePluginVersionText(b.version, a.version))
const newestOf = (desk, entries, id) => entries.filter((entry) => entry.id === id).sort(compare(desk))[0]
export const listedIds = (root) => quiet(() => readdirSync(join(root, 'listings'), { withFileTypes: true }))
  ?.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort() ?? []

/** Why the plugin at a commit cannot stand beside what is listed: it changed, and its version did not go up. */
const versionProblem = (desk, root, commit, entries, plugin) => {
  const newest = newestOf(desk, entries, plugin.id)
  if (!newest) return null
  const listed = entries.find((entry) => entry.id === plugin.id && entry.version === plugin.manifest.version)
  if (listed) {
    // The digest says nothing of whether a file can be run, and the folder's own id in git does.
    const was = treeOf(root, listed.source.commit, plugin.directory)
    return listed.digest === plugin.digest && (was === null || was === treeOf(root, commit, plugin.directory)) ? null
      : `${plugin.directory}: changed since ${plugin.manifest.version} was listed, and still says ${plugin.manifest.version}. Give it a new version.`
  }
  return desk.protocol.comparePluginVersionText(plugin.manifest.version, newest.version) > 0 ? null
    : `${plugin.directory}: its version, ${plugin.manifest.version}, is older than ${newest.version}, which is listed. Give it a newer one.`
}

const settings = (desk, root) => {
  const config = readJson(join(root, CONFIG))
  if (!said(config.repository) || !said(config.address)) throw new Error(`${CONFIG} must give "repository", where the plugins are fetched from, and "address", where the index is read.`)
  try { desk.host.checkIndexUrl(config.address) } catch (error) { throw new Error(`${CONFIG}: address: ${error.message}`) }
  return config
}

/** The page's file, from entries and listings that already check out. */
const storeOf = (desk, root, entries, address) => ({
  address,
  plugins: listedIds(root).map((id) => {
    const entry = newestOf(desk, entries, id)
    const plugin = readPlugin(desk, root, entry.source.commit, id)
    return storeEntry(desk, entry, plugin, readListing(desk, root, plugin))
  }),
})

/**
 * The index for the listed plugins at `commit`, on top of the entries already
 * listed. Throws with every reason at once, and then nothing is written.
 */
export const buildIndex = ({ desk, root, commit, repository, address, listed = [] }) => {
  const problems = []
  const ids = listedIds(root)
  // A plugin whose listing was taken away leaves the index; the address is this repository's, whichever it is now,
  // and is set first because the reader refuses some. Read by the desktop's reader, so anything it would leave out
  // of an entry is left out here.
  const here = listed.map((entry) => ({ ...entry, source: { ...entry.source, url: repository } }))
  const entries = desk.host.parsePluginIndex(json({ plugins: here })).filter((entry) => ids.includes(entry.id))
    .map(({ unavailable: _, ...entry }) => entry)
  for (const id of ids) {
    try {
      const plugin = readPlugin(desk, root, commit, id)
      problems.push(...readListing(desk, root, plugin).problems)
      const problem = versionProblem(desk, root, commit, entries, plugin)
      if (problem) problems.push(problem)
      else if (!entries.some((entry) => entry.id === id && entry.version === plugin.manifest.version)) entries.push(entryOf(plugin, changedAt(root, commit, plugin), repository))
    } catch (error) {
      problems.push(error.message)
    }
  }
  if (problems.length > 0) throw new Error(problems.join('\n'))
  entries.sort(compare(desk))
  const index = json({ plugins: entries })
  desk.host.parsePluginIndex(index)
  return { index, store: json(storeOf(desk, root, entries, address)), entries }
}

/** Everything wrong with the index as it stands, and what is worth knowing that is not wrong. */
export const checkIndex = async ({ desk, root, commit, base, fetch = false }) => {
  const problems = [], notes = []
  const result = () => ({ problems, notes })
  let config, text
  try {
    config = settings(desk, root)
    text = readFileSync(join(root, INDEX), 'utf8')
  } catch (error) {
    problems.push(error.code === 'ENOENT' ? `${error.path.slice(root.length + 1)}: missing. Run \`npm run index\`.` : error.message)
    return result()
  }

  // What the desktop's own reader says, and what it would leave out without saying.
  let read
  try {
    read = desk.host.parsePluginIndex(text)
  } catch (error) {
    problems.push(`${INDEX}: HarnessDesk refuses it. ${error.message}`)
    return result()
  }
  if (Buffer.byteLength(text) > MOST_BYTES) problems.push(`${INDEX}: larger than the 1 MB HarnessDesk reads.`)
  const { plugins: entries, ...more } = JSON.parse(text)
  if (Object.keys(more).length > 0) problems.push(`${INDEX}: HarnessDesk reads only "plugins", and nothing named ${Object.keys(more).join(', ')}.`)
  for (const [at, entry] of entries.entries()) {
    for (const field of Object.keys(entry)) {
      if (!isDeepStrictEqual(entry[field], read[at][field])) problems.push(`${INDEX}: ${entry.id} ${entry.version}: HarnessDesk leaves its ${field} out, or reads it another way${LIMITS[field] ? ` (at most ${LIMITS[field]} characters)` : ''}.`)
    }
  }

  // Each version listed is what its commit holds. An old one is not held to today's
  // manifest rules: a desk that is not updated can still install it.
  for (const entry of entries) {
    const at = `${INDEX}: ${entry.id} ${entry.version}`
    if (entry.source.kind !== 'git' || entry.source.url !== config.repository) { problems.push(`${at}: its source is not ${config.repository}.`); continue }
    if (quiet(() => git(root, ['merge-base', '--is-ancestor', entry.source.commit, commit])) === null) {
      problems.push(`${at}: its commit, ${short(entry.source.commit)}, is not in this branch's history, so it could stop being fetched.`)
      continue
    }
    try {
      const plugin = readFiles(root, entry.source.commit, entry.id)
      if (plugin.digest !== entry.digest) problems.push(`${at}: its digest is not the one of its commit, ${plugin.digest}.`)
      const expected = entryOf({ ...plugin, manifest: asRead(desk, plugin) }, changedAt(root, entry.source.commit, plugin), config.repository)
      for (const field of ['name', 'description', 'version', 'engines', 'source']) {
        if (!isDeepStrictEqual(expected[field], entry[field])) problems.push(`${at}: its ${field} is not what its manifest and history say.`)
      }
    } catch (error) {
      problems.push(`${at}: ${error.message}`)
    }
  }

  // Each listed plugin as it is now.
  for (const id of listedIds(root)) {
    try {
      const plugin = readPlugin(desk, root, commit, id)
      problems.push(...readListing(desk, root, plugin).problems)
      const problem = versionProblem(desk, root, commit, entries, plugin)
      if (problem) problems.push(problem)
      else if (!entries.some((entry) => entry.id === id && entry.version === plugin.manifest.version)) notes.push(`${id} ${plugin.manifest.version} is not listed yet. \`npm run index\` lists it.`)
    } catch (error) {
      problems.push(error.message)
    }
  }
  for (const id of new Set(entries.map((entry) => entry.id))) if (!listedIds(root).includes(id)) problems.push(`${INDEX}: ${id} has no folder in listings/.`)

  // A version once listed never changes: people have installed it.
  const before = base ? quiet(() => JSON.parse(git(root, ['show', `${base}:${INDEX}`]).toString('utf8')).plugins) : null
  for (const was of before ?? []) {
    const now = entries.find((entry) => entry.id === was.id && entry.version === was.version)
    if (!now && listedIds(root).includes(was.id)) problems.push(`${INDEX}: ${was.id} ${was.version} was listed at ${base} and is gone. Put it back: people have installed it.`)
    if (now && now.digest !== was.digest) problems.push(`${INDEX}: ${was.id} ${was.version} was listed with another digest at ${base}. A listed version never changes: list a new one.`)
    else if (now && now.source.commit !== was.source.commit) problems.push(`${INDEX}: ${was.id} ${was.version} was listed from ${short(was.source.commit)} at ${base}. A listed version keeps its commit.`)
  }

  if (problems.length === 0) {
    const store = quiet(() => readFileSync(join(root, STORE), 'utf8'))
    // Null when the newest version listed is one this HarnessDesk no longer takes: the version now is to be listed.
    const expected = quiet(() => json(storeOf(desk, root, entries, config.address)))
    if (expected === null || store !== expected) problems.push(`${STORE}: not what the index and the listings say. Run \`npm run index\`.`)
  }
  if (new URL(config.repository).hostname === 'example.com') notes.push(`${CONFIG}: the repository is a placeholder, so nobody can install from this index yet.`)
  if (fetch && problems.length === 0) {
    problems.push(...await fetchAll(desk, entries))
    if (new URL(config.address).hostname !== 'example.com') {
      const served = await desk.host.fetchPluginIndex(config.address).catch((error) => error)
      if (!isDeepStrictEqual(served, read)) notes.push(`A desk that reads ${config.address} does not get this index yet${served instanceof Error ? `: ${served.message}` : ', but another one.'}`)
    }
  }
  return result()
}

/** Every version fetched by the desktop's own installer, from the address given, and held to its digest. Installs nothing. */
const fetchAll = async (desk, entries) => {
  const problems = []
  const scratch = mkdtempSync(join(tmpdir(), 'hd-index-fetch-'))
  const held = process.env.HARNESSDESK_PLUGINS
  process.env.HARNESSDESK_PLUGINS = scratch
  try {
    for (const { id, version, source, digest } of entries) {
      try {
        await desk.host.inspect(desk.protocol.gitSpecifier({ url: source.url, ref: source.commit, directory: source.directory }), { packageDigest: digest })
      } catch (error) {
        problems.push(`${id} ${version}: ${error.message}`)
      }
    }
  } finally {
    if (held === undefined) delete process.env.HARNESSDESK_PLUGINS
    else process.env.HARNESSDESK_PLUGINS = held
    rmSync(scratch, { recursive: true, force: true })
  }
  return problems
}

const USAGE = `usage: node scripts/plugin-index.mjs write [--commit <rev>] [--repository <url>] [--out <folder>]
       node scripts/plugin-index.mjs check [--commit <rev>] [--base <rev>] [--fetch]`

const readArgs = ([command, ...rest]) => {
  const takes = { write: ['commit', 'repository', 'out'], check: ['commit', 'base'] }[command]
  if (!takes) throw new Error(USAGE)
  const options = {}
  while (rest.length > 0) {
    const flag = rest.shift().replace(/^--/, '')
    if (command === 'check' && flag === 'fetch') options.fetch = true
    else if (takes.includes(flag) && rest.length > 0) options[flag] = rest.shift()
    else throw new Error(USAGE)
  }
  return { command, options }
}

const main = async () => {
  const { command, options } = readArgs(process.argv.slice(2))
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
  const commit = git(root, ['rev-parse', '--verify', `${options.commit ?? 'HEAD'}^{commit}`]).toString().trim()
  const desk = await loadDesk()
  if (command === 'write') {
    const config = settings(desk, root)
    const listed = quiet(() => readJson(join(root, INDEX)).plugins) ?? []
    const out = options.out ? resolve(options.out) : join(root, 'index')
    const built = buildIndex({ desk, root, commit, repository: options.repository ?? config.repository, address: config.address, listed })
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'plugins.json'), built.index)
    writeFileSync(join(out, 'store.json'), built.store)
    for (const entry of built.entries) console.log(`${entry.id} ${entry.version}  ${short(entry.source.commit)}  ${entry.digest}`)
    return
  }
  const base = options.base ?? (quiet(() => git(root, ['rev-parse', '--verify', 'origin/main^{commit}'])) ? 'origin/main' : undefined)
  const { problems, notes } = await checkIndex({ desk, root, commit, base, fetch: options.fetch })
  for (const note of notes) console.log(`note: ${note}`)
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exitCode = 1
  else console.log(options.fetch ? 'The index is good, and HarnessDesk fetched every version it lists.' : 'The index is good.')
}

if (process.argv[1] && existsSync(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
