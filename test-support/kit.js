// The plugin test kit from the pinned HarnessDesk (`harnessdesk.json`): the
// real plugin host, a process of its own for the plugin, the permission gate,
// a scratch checkout and scripted programs. `npm run harnessdesk` sets it up.
//
// HARNESSDESK_CHECKOUT points at another built HarnessDesk checkout instead,
// to try a plugin against a HarnessDesk change before the pin moves to it.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { atPin, checkout, pin } from '../scripts/harnessdesk.mjs'

export const deskCheckout = process.env.HARNESSDESK_CHECKOUT || checkout
if (!process.env.HARNESSDESK_CHECKOUT && !atPin()) {
  throw new Error(`HarnessDesk in .harnessdesk/ is not at the pin, ${pin.commit.slice(0, 9)}. Run \`npm run harnessdesk\`.`)
}
const entry = join(deskCheckout, 'packages/plugin-testkit/dist/src/index.js')
if (!existsSync(entry)) throw new Error(`${entry} is not built. Run \`npm run harnessdesk\`, or build the checkout.`)

export const { startKit, resultText, KitAgent } = await import(pathToFileURL(entry).href)
