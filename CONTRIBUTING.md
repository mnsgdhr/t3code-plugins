# Contributing

Open one small fix at a time. Include the affected IDs, release, host revision, expected behavior and a sanitized reproduction. Please discuss new behavior, data access, permissions, storage or defaults before implementing. The owner decides on product changes.

Each plugin has a page under `plugins/`. Shared sources live in `plugins/_shared`. The manifest maps target paths to a source file or ordered edits against the pinned Git tree. Each `.kit` block starts with `@@ offset removeCount order condition`. Offsets count original lines before the edit. Conditions use `|` for alternatives, `&` for conjunction and `!` for exclusion. Within a block or source, `// @kit condition` selects lines until the next marker. `// @kit *` resumes unconditional output. Review the rendered diff. Never edit the user's working copy to develop the installer.

Run `node test.mjs` with Git and Node 22+. It uses a disposable clone. For a behavior change install the affected selection in a separate host, use the host's test instructions, and repeat with related plugins. Check the reverse operation too. Run browser component tests with synthetic data for UI changes. Preserve the original authorization and database locking checks. Never include tokens, private paths, personal transcripts or real customer data.
