// Pure helpers for an Xcode project's release numbers and its builds log.
// Nothing here runs a program or touches the disk, so all of it is tested
// directly.

/**
 * Every MARKETING_VERSION and CURRENT_PROJECT_VERSION a project.pbxproj sets.
 * A project has one per build configuration and target; a release is only
 * safe when they all agree.
 */
export const readVersions = (pbxproj) => {
  const marketing = [...pbxproj.matchAll(/MARKETING_VERSION = "?([0-9][0-9.]*)"?;/g)].map((m) => m[1])
  const build = [...pbxproj.matchAll(/CURRENT_PROJECT_VERSION = "?([0-9]+)"?;/g)].map((m) => m[1])
  return {
    marketing: [...new Set(marketing)],
    build: [...new Set(build)].map(Number),
  }
}

/**
 * The one version and build the project says, or the reason it does not say
 * one: missing, or different between configurations or targets.
 */
export const agreedVersion = (pbxproj) => {
  const { marketing, build } = readVersions(pbxproj)
  if (marketing.length === 0) return { problem: 'the project sets no MARKETING_VERSION' }
  if (build.length === 0) return { problem: 'the project sets no CURRENT_PROJECT_VERSION' }
  if (marketing.length > 1) return { problem: `MARKETING_VERSION differs between targets: ${marketing.join(', ')}` }
  if (build.length > 1) return { problem: `CURRENT_PROJECT_VERSION differs between targets: ${build.join(', ')}` }
  return { version: marketing[0], build: build[0] }
}

/**
 * The newest row of a builds log: a Markdown table whose first column reads
 * `1.2.3 (45)`, newest first. Returns null for a log with no such row.
 */
export const latestLoggedBuild = (log) => {
  for (const line of log.split('\n')) {
    const match = /^\|\s*([0-9][0-9.]*)\s*\((\d+)\)\s*\|([^|]*)\|([^|]*)\|/.exec(line)
    if (!match) continue
    const sha = /\b([0-9a-f]{7,40})\b/.exec(match[4])
    return { version: match[1], build: Number(match[2]), date: match[3].trim(), sha: sha ? sha[1] : null }
  }
  return null
}

/**
 * The next free build number: one past the higher of what the project says
 * and what the log last recorded. Two sessions shipping at once is how one
 * upload gets refused, so both sources count.
 */
export const nextBuild = (projectBuild, logged) => Math.max(projectBuild, logged ? logged.build : 0) + 1

/** Pull request numbers named in commit subjects, oldest first, each once. */
export const pullRequests = (subjects) => {
  const seen = new Set()
  for (const subject of subjects) for (const m of subject.matchAll(/\(#(\d+)\)/g)) seen.add(Number(m[1]))
  return [...seen]
}

/** One builds-log row, in the log's own column order. */
export const logRow = ({ version, build, date, branch, sha, prs, notes }) => {
  const label = `${version} (${build})`.padEnd(15)
  const from = `\`${branch}\` at ${sha.slice(0, 8)}${prs.length ? ` (${prs.map((n) => `#${n}`).join(', ')})` : ''}`
  return `| ${label} | ${date} | ${from} | ${notes} |`
}
