---
name: GitHub push rules
description: Which GitHub branch this project may push to and how pushes are done.
---

Push code only to the `replit` branch of Jvnbell/Spacepower-Hackathon. Never push to `main`.
**Why:** The user (2026-12-07) explicitly asked that all Replit changes go only to the `replit` branch; teammates own `main`.
**How to apply:** Any "push to GitHub" request targets `refs/heads/replit`, non-force. Pushes go through the GitHub connector's Git Data API (blobs/trees/commits/refs) because the git CLI has no GitHub credentials; the connector proxy is rate-limited to ~10 requests/second, so inline text files in the tree request and retry on 429.
