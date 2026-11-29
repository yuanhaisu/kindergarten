# Vendored source

- Repo: https://github.com/anthropics/skills
- Path: `skills/webapp-testing`
- Commit: `e4bb5d960d87126ff3b3a8af1a104b7db67560ba` (2026-11-29)
- License: see `LICENSE.txt` in this directory
- Installed: 2026-11-29

Vendored for PRD evidence capture. The skill itself is instructions + helper
scripts; the runtime dependency is Python Playwright. The pilot uses system
Chrome via `channel="chrome"` and does not download a Playwright browser.
