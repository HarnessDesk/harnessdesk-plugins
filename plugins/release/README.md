# Release

Check, number and archive an app build for release, and write its
builds-log row. Stops before anything leaves the machine.

## Tools

| Tool | Does | Changes |
|---|---|---|
| `ios_release_status` | The project's version and build, the last logged build, the next free build number, and whether this checkout can be released | nothing |
| `ios_release_archive` | Archives the committed version and build in Release, then checks the archive carries those numbers | writes the archive under `build/harnessdesk-release/` |
| `ios_release_row` | The builds-log row: date, branch and commit, and the pull requests since the last logged build | nothing; the agent adds the row |

`ios_release_archive` refuses, before running anything:

- uncommitted changes (a release archives committed numbers only);
- a HEAD that is not `origin/<releaseBranch>`, unless `allowBranch` is set;
- a build number the builds log already used;
- a project whose targets disagree on version or build.

## Project settings

`.harnessdesk/release.json` in the project's repository:

```json
{
  "ios": {
    "project": "App.xcodeproj",
    "scheme": "App",
    "buildsLog": "docs/release/builds.md",
    "releaseBranch": "main"
  }
}
```

`buildsLog` is a Markdown table, newest row first, whose first column reads
`1.2.3 (45)`. Add `build/harnessdesk-release/` to the project's `.gitignore`.

## Permissions

- **Read files in the open project**: the settings, the Xcode project and the builds log.
- **Run programs on this machine**: `git`, `xcodebuild` and `plutil`, in the conversation's checkout.

## Not yet

- **Upload.** It needs HarnessDesk to ask the person before the call, itself,
  rather than relying on the agent to ask. Until then this plugin has no
  upload tool.
- **Store version pages.** Attaching a build, What's New and media are done
  in HarnessDesk's browser; this plugin will supply the checklist and stop the
  final submit.
- **Android and other stores.**
