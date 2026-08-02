# Contributing

## Setup

```bash
npm install
```

## The gate

`npm run check` is the definition of done: Prettier `--check`, ESLint, and
the Vitest suite. It runs every step even after an earlier one fails, so a
single run reports everything that needs fixing. Run it before opening a
pull request.

Individual tools:

```bash
npm run format        # auto-format
npm run format:check  # format check only
npm run lint          # lint
npm run test          # tests
```

## Conventions

- **No backward compatibility.** Break the API and update every caller in the same change — no shims, no deprecated-but-kept paths.
- Keep changes focused: a bug fix doesn't need an accompanying refactor.
- `src/*.js` stays DOM-free except where `eslint.config.js` explicitly
  scopes browser globals to a file (currently `grid.js`, `app.js`,
  `overmap-view.js`, `file-io.js`, `draft-store.js`) — everything else is
  pure and Node-testable.
