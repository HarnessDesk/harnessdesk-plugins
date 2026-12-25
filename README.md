# HarnessDesk plugins

[HarnessDesk](https://github.com/HarnessDesk/HarnessDesk)'s own plugins, and the
index a desk installs them from.

| Plugin | What it does | State |
|---|---|---|
| [release](plugins/release) | Reads where a release stands, archives the committed version and build, writes the builds-log row | iOS archive works; there is no upload yet |

## Installing one

You need HarnessDesk 0.8.0-beta.1 or later.

1. Open **Customize › Plugins**. Under **Plugin index**, paste
   `https://harnessdesk.app/plugins.json` and choose **Save**.
2. Choose **Install** beside a plugin. HarnessDesk shows everything it will be
   able to do before any of its code runs.
3. Agree. HarnessDesk checks that the package it fetched is the one the index
   names, and installs nothing if it is not.

## HarnessDesk for the assistant you already use

[`assistants/`](assistants) is the other way round: packages for Claude Code and
Codex, so that the assistant you already use can open HarnessDesk, give work to
your agents and read the result, once you allow it.
[How to install them](assistants/README.md#install).

## How these plugins are built

- **Thin.** A plugin owns the order of the steps, the checks between them and
  the record of what ran. The work itself is a program HarnessDesk already lets
  a plugin run (`ctx.shell`), the browser HarnessDesk already drives, or, where
  it is clearly more reliable, a vendor's own API.
- **Nothing leaves the machine without a person's yes.** An upload, a submit or
  a post is a separate step that HarnessDesk itself asks the person about. A
  plugin never treats a model's say-so as that yes.
- **Project settings live in the project.** A plugin reads its settings from
  the project's repository (for Release, `.harnessdesk/release.json`), so one
  plugin serves every project and holds nothing about any of them.
- **The plugin API version is declared.** Every manifest names the HarnessDesk
  plugin API it was made for in `engines.harnessdesk`; a HarnessDesk that does
  not match refuses the plugin and says which side to update.

## The plugin index

`index/plugins.json` is the list a desk reads, and
`https://harnessdesk.app/plugins.json` serves a copy of it. `npm run index`
writes it from the plugins that have a folder in `listings/`.
`npm run index:check` fails when a listed plugin changed without a new version,
when a digest is not the one of its commit, or when HarnessDesk would refuse the
file. What a listing needs, and how to add one, is
[docs/listing.md](docs/listing.md).

## Developing

```bash
npm test
```

Tests run each plugin the way HarnessDesk will: installed into the real
plugin host, in a process of its own behind the permission gate, on a scratch
git checkout. They use the plugin test kit (`@harnessdesk/plugin-testkit`)
from a HarnessDesk checkout pinned in `harnessdesk.json`. `npm test` sets that
checkout up in `.harnessdesk/` the first time and whenever the pin moves
(`npm run harnessdesk` does it alone): it fetches the pinned commit, installs
the kit's own dependencies and builds it. Set `HARNESSDESK_SOURCE` to a local
HarnessDesk clone to fetch from there instead of GitHub.

In a test, git is the real one. Every other program a plugin runs through
`ctx.shell` is scripted by the test, and a plugin runs its programs by name so
that a test can script them. Nothing reaches a real account or the network.

To try a plugin against a HarnessDesk change before the pin moves to it,
point `HARNESSDESK_CHECKOUT` at that built checkout.

The authoring guide is HarnessDesk's
[`docs/extending.md`](https://github.com/HarnessDesk/HarnessDesk/blob/development/docs/extending.md).

## Licence

MIT
