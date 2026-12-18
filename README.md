# dsh-quark-backup

A DeepSeek Harness backup plugin modelled on Baidu Netdisk's backup logic, connecting directly to Quark Cloud Drive via the **official Quark Skill CLI**. Chinese docs are in `locale/zh.json` and `docs/DETAIL.md`.

## What it does

- Uploads fixed DSH user data (`.dsh`, username auto-detected), selectable DSH workspaces, and arbitrary local folders directly to cloud folders, incrementally. No local sync-folder relay.
- Lite / full scan modes; skip files with the same remote path and size; pause / resume / stop with live byte progress; optional scheduled backups.
- A dedicated side panel with account authorization check and instant status feedback beside every button.
- Requires the official Quark Skill CLI installed and logged in (authorization is done by the CLI, never by this plugin).

## Install

Plugins → Add plugin → this directory, or `dsh plugin --profile <name> add <this directory>`.

## Data

Runs from `~/.dsh/quark-backup/` (override with `DSH_QUARK_BACKUP_HOME`). No credentials are stored or uploaded.
