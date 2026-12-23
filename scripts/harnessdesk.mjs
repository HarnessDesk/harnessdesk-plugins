#!/usr/bin/env node
// The HarnessDesk these plugins are tested against: a checkout at the commit
// `harnessdesk.json` pins, kept in `.harnessdesk/` (ignored), with the plugin
// test kit built. Plugin tests load the kit from there (`test-support/kit.js`),
// so every run tests against the same host, gate and plugin API, and moving
// to a newer HarnessDesk is a one-line change to the pin.
//
//   node scripts/harnessdesk.mjs           check it out and build it, unless it is already at the pin
//   node scripts/harnessdesk.mjs --check   say whether it is at the pin, and change nothing
//
// HARNESSDESK_SOURCE fetches from somewhere other than the pin's `source`,
// such as a local clone, to set up without the network.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
export const pin = JSON.parse(readFileSync(join(root, 'harnessdesk.json'), 'utf8'))
export const checkout = join(root, '.harnessdesk')
const READY = join(checkout, '.kit-ready')

if (!/^[0-9a-f]{40}$/.test(pin.commit ?? '')) throw new Error('harnessdesk.json must pin a full commit id.')

/** Whether the checkout is at the pin, with the kit built from it. */
export const atPin = () => existsSync(READY) && readFileSync(READY, 'utf8').trim() === pin.commit

const run = (command, args, options = {}) => {
  console.log(`$ ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd: checkout, stdio: 'inherit', ...options })
}

const setUp = () => {
  const source = process.env.HARNESSDESK_SOURCE || pin.source
  mkdirSync(checkout, { recursive: true })
  if (!existsSync(join(checkout, '.git'))) run('git', ['init', '-q'])
  writeFileSync(READY, '')
  run('git', ['fetch', '-q', '--depth', '1', '--no-tags', source, pin.commit])
  run('git', ['checkout', '-q', '--force', '--detach', pin.commit])
  run('git', ['clean', '-q', '-d', '-x', '--force', '--exclude', 'node_modules', '--exclude', '.kit-ready'])
  // Only the kit and what it runs on: the plugin host, the gate and the protocol.
  const install = ['install', '--frozen-lockfile', '--filter', '@harnessdesk/plugin-testkit...']
  try {
    run('pnpm', [...install, '--offline'])
  } catch {
    run('pnpm', install)
  }
  run('pnpm', ['exec', 'tsc', '-b', 'packages/plugin-testkit'])
  writeFileSync(READY, `${pin.commit}\n`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (atPin()) {
    console.log(`HarnessDesk is at the pin, ${pin.commit.slice(0, 9)}.`)
  } else if (process.argv.includes('--check')) {
    console.error(`HarnessDesk in .harnessdesk/ is not at the pin, ${pin.commit.slice(0, 9)}. Run \`npm run harnessdesk\`.`)
    process.exit(1)
  } else {
    setUp()
    console.log(`HarnessDesk is at the pin, ${pin.commit.slice(0, 9)}, with the plugin test kit built.`)
  }
}
