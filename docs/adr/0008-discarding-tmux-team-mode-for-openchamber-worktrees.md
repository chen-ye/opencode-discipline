# 8. Discarding CLI/Tmux Team Mode for Native OpenChamber Worktree Isolation

OmO maintains an extensive 12-tool, 10-hook Team Mode subsystem (`team_create`, `team_send_message`, `team_status`, mailbox sockets) to orchestrate multi-agent coordination via tmux terminal pane splitting and background IPC. We deliberately diverged and discarded this terminal multiplexing scaffolding from `opencode-discipline`, because deploying inside OpenCode v2 and OpenChamber natively solves multi-agent coordination through isolated Git worktree sessions, branch timeline visualization, and visual diff reviews in the OpenChamber GUI.

## Status

Accepted

## Considered Options

- **Port OmO Tmux Team Mode**: Replicate tmux pane management, Unix domain socket mailboxes, and JSONL tasklists. Rejected because it introduces heavy external process dependencies (tmux binary, socket permissions, TTY allocation) that conflict with clean desktop/web agent environments like OpenChamber.
- **In-Process Virtual Teams**: Emulate team coordination in memory. Rejected because concurrent agents modifying the same workspace files create merge conflicts and cache invalidation races.
- **OpenChamber Native Git Worktrees (Selected)**: Run independent tasks across separate Git worktrees created and visualized natively by OpenChamber, relying on OpenChamber's graphical diff review to merge changes.

## Consequences

- Zero runtime dependencies on `tmux` or platform-specific Unix domain sockets.
- Complete filesystem and git branch isolation between parallel agents, eliminating concurrent file write collisions.
