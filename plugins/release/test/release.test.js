import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { resultText, startKit } from '../../../test-support/kit.js'
import { ARCHIVE_MS, CONFIG_PATH, plugin } from '../index.js'
import { agreedVersion, latestLoggedBuild, logRow, nextBuild, pullRequests } from '../lib/xcode.js'

// Every tool test loads the plugin into the real HarnessDesk plugin host, in a
// process of its own behind the permission gate, on a scratch git checkout:
// git is the real one, and xcodebuild and plutil are scripted.

const PLUGIN = fileURLToPath(new URL('..', import.meta.url))
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const OLDER = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567'

const pbxproj = (version, build, { otherBuild = build } = {}) => `
  buildSettings = { MARKETING_VERSION = ${version}; CURRENT_PROJECT_VERSION = ${build}; };
  buildSettings = { MARKETING_VERSION = ${version}; CURRENT_PROJECT_VERSION = ${otherBuild}; };
`

const log = (sha) => `# Builds

| Build | Date | From | Where |
|---|---|---|---|
| 1.4.0 (41)      | 2026-12-01 | \`main\` at ${sha.slice(0, 8)} (#10) | TestFlight |
| 1.3.9 (40)      | 2026-11-20 | \`main\` at 99999999 | TestFlight |
`

const SETTINGS = JSON.stringify({ ios: { project: 'App.xcodeproj', scheme: 'App', buildsLog: 'docs/builds.md' } })

/**
 * A project whose last logged build (41) is its first commit, followed by two
 * merged pull requests. origin/main is at HEAD, or at the first commit when `behind`.
 */
const releaseProject = async ({ build = 42, otherBuild, programs = {}, behind = false } = {}) => {
  const kit = await startKit({
    checkout: {
      files: { [CONFIG_PATH]: SETTINGS, 'App.xcodeproj/project.pbxproj': pbxproj('1.4.0', 41) },
      message: 'Ship 1.4.0 (41) (#10)',
      remote: ['main'],
    },
    programs,
  })
  try {
    const logged = await kit.checkout.head()
    await kit.checkout.write('docs/builds.md', log(logged))
    await kit.checkout.commit('Add a thing (#12)')
    await kit.checkout.write('App.xcodeproj/project.pbxproj', pbxproj('1.4.0', build, { otherBuild }))
    await kit.checkout.commit('Fix a thing (#13)', { allowEmpty: true })
    if (!behind) await kit.checkout.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    await kit.load(PLUGIN)
    return { kit, head: await kit.checkout.head() }
  } catch (error) {
    await kit.dispose()
    throw error
  }
}

const plist = (build) => (call) =>
  call.args[1] === 'ApplicationProperties.CFBundleShortVersionString' ? { stdout: '1.4.0\n' } : { stdout: `${build}\n` }

// ------------------------------------------------------------ the numbers

test('a project agrees on one version and build, or says where it does not', () => {
  assert.deepEqual(agreedVersion(pbxproj('1.4.0', 42)), { version: '1.4.0', build: 42 })
  assert.match(agreedVersion(pbxproj('1.4.0', 42, { otherBuild: 41 })).problem, /differs between targets: 42, 41/)
  assert.match(agreedVersion('nothing here').problem, /no MARKETING_VERSION/)
})

test('the builds log is read newest first, and the next build passes both sources', () => {
  const logged = latestLoggedBuild(log(OLDER))
  assert.deepEqual(logged, { version: '1.4.0', build: 41, date: '2026-12-01', sha: OLDER.slice(0, 8) })
  assert.equal(latestLoggedBuild('# empty'), null)
  assert.equal(nextBuild(42, logged), 43)
  assert.equal(nextBuild(40, logged), 42)
  assert.equal(nextBuild(7, null), 8)
})

test('a row names the commit and each pull request once', () => {
  assert.deepEqual(pullRequests(['A (#3)', 'B (#4) (#3)', 'no number']), [3, 4])
  assert.equal(
    logRow({ version: '1.4.0', build: 42, date: '2026-12-18', branch: 'main', sha: HEAD, prs: [12, 13], notes: 'TestFlight' }),
    `| 1.4.0 (42)      | 2026-12-18 | \`main\` at ${HEAD.slice(0, 8)} (#12, #13) | TestFlight |`,
  )
})

// --------------------------------------------------------------- the tools

test('status reads where a release stands and changes nothing', async (t) => {
  const { kit, head } = await releaseProject()
  t.after(() => kit.dispose())
  const loaded = await kit.plugin('release')
  assert.equal(loaded.state.type, 'active')
  if (Number(process.versions.node.split('.')[0]) >= 26) assert.equal(loaded.confined, true, 'its process runs confined')
  const text = resultText(await kit.callTool('ios_release_status'))
  assert.match(text, /Project: 1\.4\.0 \(42\)/)
  assert.match(text, /Last logged: 1\.4\.0 \(41\)/)
  assert.match(text, /Next free build: 43/)
  assert.match(text, new RegExp(`Checkout: main at ${head.slice(0, 8)}\n`))
  assert.match(text, /Releasable: yes/)
  assert.deepEqual(kit.ran, [], 'only git ran')
  assert.equal(await kit.checkout.head(), head)
  assert.equal(await kit.checkout.git('status', '--porcelain'), '')
})

test('a project without release settings is told which file to add', async (t) => {
  const kit = await startKit()
  t.after(() => kit.dispose())
  await kit.load(PLUGIN)
  const result = await kit.callTool('ios_release_status')
  assert.equal(result.ok, false)
  assert.match(resultText(result), /\.harnessdesk\/release\.json is missing/)
})

test('archive refuses a checkout that is not a release, before running anything', async () => {
  const cases = [
    [{}, (kit) => kit.checkout.write('App/View.swift', 'edited\n'), /uncommitted changes/],
    [{ behind: true }, async () => {}, /HEAD is not origin\/main/],
    [{ build: 41 }, async () => {}, /build 41 is not past the last logged build 41; bump to 42/],
    [{ otherBuild: 40 }, async () => {}, /differs between targets/],
  ]
  for (const [options, prepare, reason] of cases) {
    const { kit } = await releaseProject({ ...options, programs: { xcodebuild: () => undefined } })
    try {
      await prepare(kit)
      const result = await kit.callTool('ios_release_archive')
      assert.equal(result.ok, false)
      assert.match(resultText(result), reason)
      assert.deepEqual(kit.unexpected, [], 'ran xcodebuild on a checkout it refused')
    } finally {
      await kit.dispose()
    }
  }
})

test('a branch build is allowed only when asked for', async (t) => {
  const { kit } = await releaseProject({ behind: true, programs: { xcodebuild: () => undefined } })
  t.after(() => kit.dispose())
  const refused = await kit.callTool('ios_release_archive')
  assert.equal(refused.ok, false)
  assert.match(resultText(refused), /HEAD is not origin\/main/)
  // allowBranch lifts only the branch check: it then archives, and xcodebuild
  // answers that nothing was scripted for it, which shows it got that far.
  const allowed = await kit.callTool('ios_release_archive', { allowBranch: true })
  assert.equal(allowed.ok, false)
  assert.match(resultText(allowed), /Archive failed \(exit 127\)/)
  assert.deepEqual(kit.unexpected.map((call) => call.program), ['xcodebuild'])
})

test('archive builds the committed numbers, checks the archive, and never uploads', async (t) => {
  const { kit, head } = await releaseProject({
    programs: {
      xcodebuild: (call) => (call.args.at(-1) === 'archive' ? { stdout: 'lots of output\n** ARCHIVE SUCCEEDED **\n' } : undefined),
      plutil: plist(42),
    },
  })
  t.after(() => kit.dispose())
  const text = resultText(await kit.callTool('ios_release_archive'))
  const archive = 'build/harnessdesk-release/1.4.0-42/App.xcarchive'
  assert.ok(text.startsWith(`Archived 1.4.0 (42) from ${head.slice(0, 8)} at ${archive}.`), text)
  const xcodebuild = kit.ran.filter((call) => call.program === 'xcodebuild')
  assert.equal(xcodebuild.length, 1)
  assert.deepEqual(xcodebuild[0].args.slice(0, 4), ['-project', 'App.xcodeproj', '-scheme', 'App'])
  assert.equal(xcodebuild[0].cwd, kit.checkout.root, 'in the conversation’s checkout')
  assert.deepEqual(
    kit.ran.filter((call) => call.program === 'plutil').map((call) => call.args.at(-1)),
    [`${archive}/Info.plist`, `${archive}/Info.plist`],
  )
  assert.ok(!kit.ran.some((call) => call.args.some((arg) => /exportArchive|upload|altool|notarytool/i.test(arg))))
  assert.deepEqual(kit.unexpected, [])
  assert.ok(ARCHIVE_MS >= 10 * 60 * 1000, 'an archive needs minutes, not the default 30 s')
})

test('an archive that carries other numbers than the project is not a release', async (t) => {
  const { kit } = await releaseProject({
    programs: { xcodebuild: () => ({ stdout: '** ARCHIVE SUCCEEDED **\n' }), plutil: plist(1) },
  })
  t.after(() => kit.dispose())
  const result = await kit.callTool('ios_release_archive')
  assert.equal(result.ok, false)
  assert.match(resultText(result), /archive says 1\.4\.0 \(1\) but the project says 1\.4\.0 \(42\)/)
})

test('a failed archive returns its last lines', async (t) => {
  const { kit } = await releaseProject({
    programs: { xcodebuild: () => ({ stdout: 'step\nerror: No signing certificate\n** ARCHIVE FAILED **\n', exitCode: 65 }) },
  })
  t.after(() => kit.dispose())
  const result = await kit.callTool('ios_release_archive')
  assert.equal(result.ok, false)
  assert.match(resultText(result), /exit 65/)
  assert.match(resultText(result), /No signing certificate/)
})

test('the row lists the pull requests since the last logged build, and is left for the agent to add', async (t) => {
  const { kit, head } = await releaseProject()
  t.after(() => kit.dispose())
  const before = await kit.checkout.read('docs/builds.md')
  const text = resultText(await kit.callTool('ios_release_row', { notes: 'TestFlight | new lessons', date: '2026-12-18' }))
  // #10 is the logged build's own commit, so it is not listed again.
  assert.ok(text.startsWith(`| 1.4.0 (42)      | 2026-12-18 | \`main\` at ${head.slice(0, 8)} (#12, #13) | TestFlight / new lessons |`), text)
  assert.match(text, /first row of docs\/builds\.md/)
  assert.equal(await kit.checkout.read('docs/builds.md'), before, 'the plugin cannot write, and did not')
})

// ------------------------------------------------------------- the manifest

test('the manifest names the plugin API and asks for no more than it uses', async () => {
  const manifest = JSON.parse(await readFile(new URL('../harnessdesk.plugin.json', import.meta.url), 'utf8'))
  assert.match(manifest.engines.harnessdesk, /^\^1\./)
  assert.deepEqual(manifest.permissions, { workspace: { read: true }, shell: true })
  assert.deepEqual([...new Set(plugin.inject)].sort(), ['fs', 'shell', 'tools'])
})
