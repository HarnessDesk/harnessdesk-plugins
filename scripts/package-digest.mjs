// A plugin's package digest, worked out from one git commit by the rule in
// HarnessDesk's docs/extending.md ("The plugin index"): one line per file and
// link in the plugin's folder, sorted by path byte by byte, then `sha256:` and
// the SHA-256 of those lines together.
//
//   F <path> NUL <SHA-256 of the file, in hex> newline
//   L <path> NUL <the link's target> newline
//
// Left out, at the folder's root only: `.git` and the two records an install
// writes. It reads git objects, not the working tree, so uncommitted edits and
// ignored files never count. test/plugin-index.test.js holds it to the
// desktop's own `packageDigest` on what the desktop itself fetched.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const LEFT_OUT = new Set(['.git', '.harnessdesk-source.json', '.harnessdesk-install.json'])
const MAX_BUFFER = 512 * 1024 * 1024

export const git = (root, args, options = {}) =>
  execFileSync('git', ['-C', root, ...args], { maxBuffer: MAX_BUFFER, stdio: ['pipe', 'pipe', 'pipe'], ...options })

/** Every file and link under `directory` at `commit`: its path from there, whether it is a link, and its bytes. */
export const readPackage = (root, commit, directory) => {
  const listing = git(root, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', `${directory}/`]).toString('utf8')
  const files = []
  for (const record of listing.split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t')
    const [mode, type, oid] = record.slice(0, tab).split(' ')
    const path = record.slice(tab + 1).slice(directory.length + 1)
    if (type === 'commit') throw new Error(`${directory}/${path} is a submodule, which HarnessDesk does not fetch.`)
    if (LEFT_OUT.has(path.split('/')[0])) continue
    files.push({ path, link: mode === '120000', oid })
  }
  if (files.length === 0) throw new Error(`${directory} is not a folder at ${commit.slice(0, 9)}.`)
  const output = git(root, ['cat-file', '--batch'], { input: `${files.map((file) => file.oid).join('\n')}\n` })
  let at = 0
  return files.map(({ path, link }) => {
    const end = output.indexOf(0x0a, at)
    const size = Number(output.subarray(at, end).toString('utf8').split(' ')[2])
    const bytes = output.subarray(end + 1, end + 1 + size)
    at = end + 1 + size + 1
    return { path, link, bytes }
  })
}

export const digestOf = (files) => {
  const lines = files.map(({ path, link, bytes }) => ({
    path: Buffer.from(path),
    line: link
      // HarnessDesk reads a link's target as text before it writes the link, so a target that is not UTF-8 is changed.
      ? Buffer.from(`L ${path}\0${bytes.toString('utf8')}\n`)
      : Buffer.from(`F ${path}\0${createHash('sha256').update(bytes).digest('hex')}\n`),
  }))
  lines.sort((a, b) => Buffer.compare(a.path, b.path))
  const hash = createHash('sha256')
  for (const { line } of lines) hash.update(line)
  return `sha256:${hash.digest('hex')}`
}
