---
name: harnessdesk
description: "Use when the person says \"open HarnessDesk\", or asks to give work to an agent in HarnessDesk, follow it, read its result, change its model, or use a HarnessDesk plugin."
allowed-tools:
  - mcp__plugin_harnessdesk_harnessdesk__connect
  - mcp__plugin_harnessdesk_harnessdesk__agents
  - mcp__plugin_harnessdesk_harnessdesk__agent_show
  - mcp__plugin_harnessdesk_harnessdesk__projects
  - mcp__plugin_harnessdesk_harnessdesk__plugins
  - mcp__plugin_harnessdesk_harnessdesk__plugin_tools
  - mcp__plugin_harnessdesk_harnessdesk__status
  - mcp__plugin_harnessdesk_harnessdesk__teams
  - mcp__plugin_harnessdesk_harnessdesk__runs
  - mcp__plugin_harnessdesk_harnessdesk__flows
  - mcp__plugin_harnessdesk_harnessdesk__flow_preview
  - mcp__plugin_harnessdesk_harnessdesk__session_show
  - mcp__plugin_harnessdesk_harnessdesk__run_show
  - mcp__plugin_harnessdesk_harnessdesk__run_changes
  - mcp__plugin_harnessdesk_harnessdesk__run_wait
  - mcp__plugin_harnessdesk_harnessdesk__library_list
  - mcp__plugin_harnessdesk_harnessdesk__library_show
  - mcp__plugin_harnessdesk_harnessdesk__card_show
  - mcp__plugin_harnessdesk_harnessdesk__card_handoff
  - mcp__plugin_harnessdesk_harnessdesk__waiting
  - mcp__plugin_harnessdesk_harnessdesk__plugin_inspect
---

# Using HarnessDesk

HarnessDesk is an app on this computer that runs coding agents for the person. Its tools let you see those agents, give them work and read what they did.

1. **Call `connect` first.** It opens HarnessDesk if it is closed. The first time, HarnessDesk shows a page asking the person to allow you: tell them it is there. Set `start` when what they asked for needs work started, a folder added or a plugin used, and `settings` when it changes an agent or a plugin, signs one in or installs one. If the answer says it is still waiting, tell the person and call `connect` again once they have answered.
2. **See what is there.** `agents` says which agents are installed, signed in and how much of their plan is left. `agent_show` gives one agent's models and options. `projects` gives the folders that are open: you can work only in those. For another folder call `open` with it; HarnessDesk asks the person to add it. Call `open` again only once they say they added it.
3. **Change a model or effort** with `agent_set`, using ids from `agent_show`. It is for new work only.
4. **Give work** with `run_start`: the whole task in `task` (the agent sees nothing of this conversation) and the folder in `cwd`. Then `run_wait` until it ends, `run_show` for its answer, `run_changes` for what it changed. Send a next message with `continue`.
5. **Use a plugin** with `plugin_use`, after `plugin_tools` gives its tools. Name the `project`.

Always give a full path for `cwd` and `project`.

**Leave these to the person.** An agent's questions and approvals, signing in, installing a plugin, giving an agent more access, and merging are answered in HarnessDesk. When `run_wait` says a run needs the person, tell them what it is waiting for, and wait again after. Never ask for a password, code or key.

**When something is refused,** read the message. If it says HarnessDesk is asking the person, tell them, and call again once they say they allowed or added it. If they said no, leave it. Otherwise say what it says and stop. If the person did not allow it, do not try the `harnessdesk` command line instead, or any other way around.

**If a call answers `message.params.ask: unexpected field`,** the HarnessDesk that is open is older than this package needs. Ask the person to quit it, open 0.8.0-beta.4 or later, and tell you when it is open.

If there are no HarnessDesk tools, or none called `connect`, the app is missing or too old: this needs HarnessDesk 0.8.0-beta.4 or later. Ask the person to install or update it from https://github.com/HarnessDesk/HarnessDesk/releases, then start a new session. Some clients wait up to 15 minutes before they try a package again that did not start.
