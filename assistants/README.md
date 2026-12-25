# HarnessDesk for the assistant you already use

Two packages, one for Claude Code and one for Codex. With one installed, you can
say "open HarnessDesk" where you already work, and your assistant can give work
to the agents on your desk, follow it and read the result.

You need a Mac with HarnessDesk
[0.8.0-beta.4 or later](https://github.com/HarnessDesk/HarnessDesk/releases) in
Applications.

## Install

Claude Code:

```bash
claude plugin marketplace add HarnessDesk/harnessdesk-plugins
claude plugin install harnessdesk@harnessdesk
```

Codex:

```bash
codex plugin marketplace add HarnessDesk/harnessdesk-plugins
codex plugin add harnessdesk@harnessdesk
```

Start a new session and say "open HarnessDesk".

If you added HarnessDesk before with `claude mcp add` or `codex mcp add`, take
that entry out first (`claude mcp remove harnessdesk`,
`codex mcp remove harnessdesk`), or the same tools are there twice.

## What it may do

Nothing until you say so. The first time, HarnessDesk shows **Allow this
assistant?** with three permissions: **Read**, **Start work** and **Change
settings**. Only Read is ticked. Take it back at any time in Settings ›
Permissions › Assistants.

It works only in the projects open in HarnessDesk. It never answers a question
an agent asks you, gives an agent more access or merges, and an install or a
sign-in only opens the page for you. Your assistant may also ask you itself
before a tool that changes something.

## What is in a package

A manifest, a short skill, and `server/harnessdesk-mcp`: a small script that
finds the HarnessDesk app on this Mac and starts the server inside it. A package
holds no key, collects nothing and downloads nothing.
