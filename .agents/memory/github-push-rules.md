---
name: GitHub push rules
description: Which GitHub branch this project may push to and how pushes are done.
---

Push code to the `replit` branch of Jvnbell/Spacepower-Hackathon. Merge into `main` only when the user explicitly asks (they first did on 2026-12-07), as a non-force merge commit with parents [main, replit].
**Why:** The user asked that Replit work go to `replit`; teammates also push to `main`.
**How to apply:** Any "push to GitHub" request targets `refs/heads/replit`, non-force. Pushes go through the GitHub connector's Git Data API (blobs/trees/commits/refs) because the git CLI has no GitHub credentials; the connector proxy is rate-limited to ~10 requests/second, so inline text files in the tree request and retry on 429.

**Others also push to `replit`** (a Devin agent pushed doc edits on 2026-12-07). Before pushing, compare the remote head with the last known commit, merge any remote edits into local files, and build the new tree on the current remote tree (`base_tree`) without deleting remote-only files such as `Use Case # 1`.
