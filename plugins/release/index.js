// Release: the steps from a commit to a build the store has, for an Xcode
// project, with the checks that keep two sessions from shipping one number.
//
// Thin by design. Every step is a program HarnessDesk already lets a plugin
// run (git, xcodebuild, plutil) through `ctx.shell`, in the calling
// conversation's checkout. Nothing here uploads, submits or signs in: the
// upload waits for the host to ask the person itself, and submitting for
// review stays with the person.
import {
  agreedVersion,
  latestLoggedBuild,
  logRow,
  nextBuild,
  pullRequests,
} from './lib/xcode.js'

export const CONFIG_PATH = '.harnessdesk/release.json'
export const ARCHIVE_MS = 20 * 60 * 1000
const GIT_MS = 30 * 1000

const failure = (error) => ({ ok: false, content: [], error })

/** The project's own release settings, kept in its repository. */
const readConfig = async (ctx) => {
  if (!(await ctx.fs.exists(CONFIG_PATH))) {
    throw new Error(
      `${CONFIG_PATH} is missing. Add it to the project with at least { "ios": { "project": "App.xcodeproj", "scheme": "App" } }.`,
    )
  }
  let parsed
  try {
    parsed = JSON.parse(await ctx.fs.read(CONFIG_PATH))
  } catch {
    throw new Error(`${CONFIG_PATH} is not valid JSON.`)
  }
  const ios = parsed && typeof parsed === 'object' ? parsed.ios : undefined
  if (!ios || typeof ios.project !== 'string' || typeof ios.scheme !== 'string') {
    throw new Error(`${CONFIG_PATH} needs ios.project and ios.scheme.`)
  }
  if (ios.project.includes('..') || (ios.buildsLog ?? '').includes('..')) {
    throw new Error(`${CONFIG_PATH} paths stay inside the checkout.`)
  }
  return {
    project: ios.project,
    scheme: ios.scheme,
    buildsLog: typeof ios.buildsLog === 'string' ? ios.buildsLog : null,
    releaseBranch: typeof ios.releaseBranch === 'string' ? ios.releaseBranch : 'main',
  }
}

const git = async (ctx, args) => {
  const result = await ctx.shell.run('git', args, { timeoutMs: GIT_MS })
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().split('\n').at(-1) ?? ''}`)
  return result.stdout.trim()
}

/** Everything a release decision rests on, read without changing anything. */
const survey = async (ctx) => {
  const config = await readConfig(ctx)
  const numbers = agreedVersion(await ctx.fs.read(`${config.project}/project.pbxproj`))
  const logged =
    config.buildsLog && (await ctx.fs.exists(config.buildsLog))
      ? latestLoggedBuild(await ctx.fs.read(config.buildsLog))
      : null
  const head = await git(ctx, ['rev-parse', 'HEAD'])
  const branch = await git(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const dirty = (await git(ctx, ['status', '--porcelain'])) !== ''
  let upstream = null
  try {
    upstream = await git(ctx, ['rev-parse', `origin/${config.releaseBranch}`])
  } catch {
    // No remote branch of that name: reported, not fatal.
  }
  return { config, numbers, logged, head, branch, dirty, upstream }
}

/** The reasons an archive from this checkout would not be a release. */
const blockers = (state, { allowBranch = false } = {}) => {
  const out = []
  if (state.numbers.problem) out.push(state.numbers.problem)
  if (state.dirty) out.push('the checkout has uncommitted changes; a release archives committed numbers only')
  if (!allowBranch && state.head !== state.upstream) {
    out.push(
      state.upstream
        ? `HEAD is not origin/${state.config.releaseBranch}; fetch and check out the release branch, or allow a branch build`
        : `there is no origin/${state.config.releaseBranch} to release from`,
    )
  }
  if (!state.numbers.problem && state.logged && state.numbers.build <= state.logged.build) {
    out.push(
      `build ${state.numbers.build} is not past the last logged build ${state.logged.build}; bump to ${nextBuild(state.numbers.build, state.logged)} and commit first`,
    )
  }
  return out
}

const describe = (state) => {
  const lines = []
  lines.push(
    state.numbers.problem
      ? `Numbers: ${state.numbers.problem}`
      : `Project: ${state.numbers.version} (${state.numbers.build})`,
  )
  lines.push(
    state.logged
      ? `Last logged: ${state.logged.version} (${state.logged.build}) on ${state.logged.date}`
      : 'Last logged: none',
  )
  if (!state.numbers.problem) lines.push(`Next free build: ${nextBuild(state.numbers.build, state.logged)}`)
  lines.push(`Checkout: ${state.branch} at ${state.head.slice(0, 8)}${state.dirty ? ', with uncommitted changes' : ''}`)
  lines.push(
    state.upstream
      ? `origin/${state.config.releaseBranch}: ${state.upstream.slice(0, 8)} (as of the last fetch)`
      : `origin/${state.config.releaseBranch}: not found`,
  )
  return lines.join('\n')
}

export const plugin = {
  name: 'release',
  inject: ['tools', 'fs', 'shell'],
  apply(ctx) {
    ctx.tools.register({
      name: 'ios_release_status',
      title: 'Release status',
      description:
        'Read the project’s version and build, the last build in its builds log, the next free build number and whether the checkout can be released. Changes nothing.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => {
        try {
          const state = await survey(ctx)
          const blocked = blockers(state)
          return `${describe(state)}\n${blocked.length ? `Not releasable yet:\n- ${blocked.join('\n- ')}` : 'Releasable: yes'}`
        } catch (error) {
          return failure(error.message)
        }
      },
    })

    ctx.tools.register({
      name: 'ios_release_archive',
      title: 'Archive a release',
      description:
        'Archive the committed version and build for release, then check the archive carries those numbers. Refuses a dirty checkout, a HEAD that is not the release branch (unless allowBranch), and a build number the log already used. Does not upload.',
      inputSchema: {
        type: 'object',
        properties: {
          allowBranch: {
            type: 'boolean',
            description: 'Archive a branch that is not the release branch. The builds log must then name the branch.',
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        try {
          const state = await survey(ctx)
          const blocked = blockers(state, { allowBranch: args?.allowBranch === true })
          if (blocked.length) return failure(`Not archived:\n- ${blocked.join('\n- ')}`)
          const { version, build } = state.numbers
          const archive = `build/harnessdesk-release/${version}-${build}/${state.config.scheme}.xcarchive`
          const run = await ctx.shell.run(
            'xcodebuild',
            [
              '-project', state.config.project,
              '-scheme', state.config.scheme,
              '-configuration', 'Release',
              '-destination', 'generic/platform=iOS',
              '-archivePath', archive,
              'archive',
            ],
            { timeoutMs: ARCHIVE_MS },
          )
          if (run.exitCode !== 0 || !/\*\* ARCHIVE SUCCEEDED \*\*/.test(run.stdout)) {
            const tail = `${run.stdout}\n${run.stderr}`.trim().split('\n').slice(-30).join('\n')
            return failure(`Archive failed (exit ${run.exitCode}). Last lines:\n${tail}`)
          }
          // plutil, by name: it is on every Mac's PATH, and a program run by
          // name is one a test can script.
          const read = async (key) =>
            (await ctx.shell.run('plutil', ['-extract', `ApplicationProperties.${key}`, 'raw', '-o', '-', `${archive}/Info.plist`], { timeoutMs: GIT_MS })).stdout.trim()
          const archivedVersion = await read('CFBundleShortVersionString')
          const archivedBuild = await read('CFBundleVersion')
          if (archivedVersion !== version || archivedBuild !== String(build)) {
            return failure(
              `The archive says ${archivedVersion} (${archivedBuild}) but the project says ${version} (${build}). Check the Info.plist reads $(MARKETING_VERSION) and $(CURRENT_PROJECT_VERSION).`,
            )
          }
          return `Archived ${version} (${build}) from ${state.head.slice(0, 8)} at ${archive}. Uploading it is a separate step that asks you first.`
        } catch (error) {
          return failure(error.message)
        }
      },
    })

    ctx.tools.register({
      name: 'ios_release_row',
      title: 'Builds log row',
      description:
        'Write the builds-log row for the current version and build: date, branch and commit, and the pull requests merged since the last logged build. Returns the row; add it at the top of the log yourself.',
      inputSchema: {
        type: 'object',
        properties: {
          notes: { type: 'string', description: 'Where it went and what changed, in a user’s words.' },
          date: { type: 'string', description: 'YYYY-MM-DD; today when left out.' },
        },
        required: ['notes'],
        additionalProperties: false,
      },
      execute: async (args) => {
        try {
          const state = await survey(ctx)
          if (state.numbers.problem) return failure(state.numbers.problem)
          const range = state.logged?.sha ? [`${state.logged.sha}..HEAD`] : ['-n', '30', 'HEAD']
          const subjects = (await git(ctx, ['log', '--format=%s', ...range])).split('\n').filter(Boolean).reverse()
          const today = new Date()
          const date =
            typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
              ? args.date
              : `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
          const row = logRow({
            version: state.numbers.version,
            build: state.numbers.build,
            date,
            branch: state.branch,
            sha: state.head,
            prs: pullRequests(subjects),
            notes: String(args.notes).replace(/\|/g, '/').trim(),
          })
          return state.config.buildsLog ? `${row}\n\nAdd it as the first row of ${state.config.buildsLog}.` : row
        } catch (error) {
          return failure(error.message)
        }
      },
    })
  },
}
