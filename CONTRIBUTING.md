# Contributing

The working agreement is [docs/agent/AGENTS.md](docs/agent/AGENTS.md). Humans and agents use the same loop.

1. Read the technique note for the file you will change.
2. Keep one concern in the diff.
3. Run `npm test`, `npm run typecheck`, and `npm run build`.
4. Watch a scan and walk [docs/agent/REVIEW.md](docs/agent/REVIEW.md).

Do not open a pull request that only restyles the viewer unless the request was visual. Do not add a network call, an account system, or a claim that this repo runs LiDAR.

GitHub Actions runs the same three commands on `main` and on pull requests.
