# Listing a plugin

The plugin index is the list a desk shows in **Customize › Plugins › Plugin
index**. For now it lists HarnessDesk's own plugins. This page is what a plugin
must have before it goes on it, and how to put it there. How to write a plugin
is HarnessDesk's
[`docs/extending.md`](https://github.com/HarnessDesk/HarnessDesk/blob/development/docs/extending.md),
and where it can appear is the
[Plugin UI guide](https://github.com/HarnessDesk/HarnessDesk/blob/development/docs/plugin-ui.md).

## What a listing must have

| | Where it is written | What it must be |
|---|---|---|
| What it does | `description` in `harnessdesk.plugin.json` | One line, at most 300 characters, saying what a person gets. HarnessDesk leaves out a longer one |
| What it asks for, and why | `asks` in the listing | One reason for each permission in the manifest, and none for anything else |
| Licence | `license` in the plugin's `package.json` | An SPDX name, such as `MIT`. `harnessdesk plugin new` does not write one |
| Who made it | `by` in the listing | A name to show |
| A screenshot | `screenshot` in the listing | The plugin at work in HarnessDesk, in light and in dark, as PNG, with words for someone who cannot see it. Placeholder names and data only |
| Which HarnessDesk runs it | `engines.harnessdesk` in the manifest, and `harnessdesk` in the listing | The plugin API it was made for, such as `^1.6`, and the oldest HarnessDesk version you ran it on |
| What else it needs | `needs` in the listing, when there is anything | What must be on the computer already: a program, an account, a file in the project |

Ask only for what the plugin uses. A reason that does not explain the
permission, a description of something it does not do, or a picture of anything
but the plugin is a reason to say no.

## The listing

`listings/<id>/listing.json`, with its pictures beside it. It is not part of the
package, so correcting it needs no new version.

```json
{
  "by": "Jane Doe",
  "harnessdesk": "0.8.0-beta.1",
  "needs": ["git"],
  "asks": {
    "workspace.read": "To read the file it counts.",
    "shell": "To run git in the project."
  },
  "screenshot": { "light": "light.png", "dark": "dark.png", "alt": "The word count beside a file." }
}
```

When a reason or the picture's words name a place in the desktop, use the
[guide's names](https://github.com/HarnessDesk/HarnessDesk/blob/development/docs/plugin-ui.md):
Sidebar, Composer, Conversation, Plugins, Right panel, Apps, and Details for an
app's result.

The keys of `asks` are the manifest's permissions: `workspace.read`,
`workspace.write`, `shell`, `network`, `browser`, `computer`, `ios`, `android`,
`editor`, `team`, `forge.publish`, `forge.write`, `agents.invoke`,
`ui.contribute`, `ui.phone`, `app`, and `secrets.<name>` for each secret. The
check names any that is missing, with the sentence HarnessDesk shows for it.

## Putting it on the index

1. Put the plugin in `plugins/<id>/` and its listing in `listings/<id>/`, and
   commit them. The index names the commit that last changed the plugin, so it
   reads what is committed.
2. `npm run index` writes `index/plugins.json`, which a desk reads, and
   `index/store.json`, which the store page is drawn from. It says everything
   that is missing, and writes nothing until nothing is.
   The first run also fetches the HarnessDesk that `harnessdesk.json` pins into
   `.harnessdesk/` and builds it, because HarnessDesk's own code reads the
   index: it needs git, pnpm and the network, and can take a few minutes. Later
   runs use that copy.
3. `npm run index:check`, then commit `index/` and open a pull request. Merge
   it with a merge commit: a squash drops the commit the index names.

## A new version

Change the plugin, raise `version` in its manifest, commit, and run `npm run
index` again. Versions already listed stay as they are, because people have
installed them. The check fails when a listed plugin changed and its version did
not, when a listed version is gone or has another digest than before, and when
HarnessDesk would refuse the index or leave part of it out.

To take a plugin off, delete its folder in `listings/` and run `npm run index`.
A copy someone installed keeps working.

## Where the index is read

`index/config.json` says where the plugins are fetched from (`repository`) and
where the index is read (`address`). HarnessDesk follows no redirect, so the
address must answer over `https://` by itself, and the repository must be
readable without signing in.

After `index/` changes on `main`:

1. Run `npm run index:check -- --fetch`. HarnessDesk's own installer fetches
   every version from the repository and holds it to its digest.
2. Put `index/plugins.json` at the address, byte for byte.
3. Run the check again. It says nothing about the address once a desk that reads
   it gets this index.
