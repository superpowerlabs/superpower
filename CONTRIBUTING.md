# Contributing to Superpower

Thank you for helping. Small, focused changes are the easiest to review.

## Getting set up

```sh
git clone https://github.com/superpowerlabs/superpower superpower && cd superpower
npm install
npm test
```

`npm test` runs every check and guard and the type check. It must pass before a change is merged. There is no build step: Node runs the TypeScript directly (Node 22.18 or newer).

## How the code is laid out

Each folder has a README saying what it is for and what it may use. A few rules the guards enforce:

- **One home for everything.** Each shared helper lives in one place (`common/`, `core/contracts/`). Reuse it instead of writing a second version.
- **Imports go one way.** The parts talk through `core/contracts/`; a part never reaches into another part's files.
- **Nothing hard-wired.** No person's name, account, channel or path in code; those come from the install file (`config/`).
- **Plain words.** Anything a person reads (cards, errors, the app's screens) is short, plain English with no jargon.

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the shape.
2. Keep the change to one thing, with a check in `proof/checks/` that fails without it.
3. If you change behaviour that a planted fault covers, run `npm run faults` too.
4. Open a pull request saying what changed and how you checked it.

## Reporting a security problem

Please don't open a public issue. See [SECURITY.md](SECURITY.md).

By contributing, you agree that your contribution is licensed under the MIT licence (see LICENSE).
