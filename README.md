# Schedule pane for Claude Code

A pane beside the chat that lists what Claude is working on, how far along each part is, and
roughly when it will be done. It shows a finish time only while work is really running, says
when it is waiting on you, and marks every time as an estimate.

## Install

In the Claude desktop app (Code tab): click **+** next to the prompt box, then **Plugins**, then
**Add marketplace**, and enter:

```
TravisCS/claude-schedule-pane
```

Then click **Add plugin** for **eta-schedule**. Start a new chat in the Code tab. Type `/eta` to open
the pane.

In a terminal session of Claude Code instead:

```
/plugin install eta-schedule --marketplace TravisCS/claude-schedule-pane
```

Answer `y` to add the marketplace, then press Enter for the user scope.

## Good to know

- Token counts and task-list progress use Python. Macs usually have it; on Windows, install Python
  from the Microsoft Store. Everything else works without it.
- It keeps a small token log at `Documents/Claude Build Reports/token_log.csv` and a cache of
  counts in your user cache folder.
- To remove it, turn it off or remove it under **+** > **Plugins**.
