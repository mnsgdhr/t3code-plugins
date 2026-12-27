# v0.1.8 · Codex session import

- Reproduced both failures on an unmodified T3 Code v0.1.16 checkout at `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff` with generated Codex transcripts. A rewind inflated the thread count to 101 and left 99 unique threads in a 100-thread import. Matching file times could select the original transcript.
- All 50 scanner and importer tests passed in each of three configurations on that checkout. We tested Sidebar alone, Session Sync alone and all 15 plugins together. The combined desktop bundle built successfully. Removal left a clean checkout.
- The installer tests covered each plugin, composition, conflicts, full removal and rejection of an unrelated Git history. An installation plan on a separate v0.1.18 checkout at `54edf6af83e72fefa86c2977afdd762b9075101c` showed bilingual v0.1.16 instructions and left the tree clean.
- This release does not install on v0.1.18. The import tests use local fixture data without provider accounts.

在原版 v0.1.16 上复现了重复计数和相同时间戳下选错记录的问题。分别单装侧边栏、单装会话同步和合装全部 15 个插件，每组 50 项扫描与导入测试均通过。合装后桌面构建通过，卸载后工作区干净。v0.1.18 仅验证了安装前拦截和中英文提示。

# v0.1.7 · Cleanup Hub

Tested against a separate T3 Code v0.1.16 checkout at `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff` with disposable files.

- Verified individual installation and removal of all 15 plugins, combined installation, conflict handling and full removal. Removed Cleanup Hub and Memory in both orders.
- Eight tests passed across six files. The server tests covered preview, quarantine, restore with and without a name conflict, rejection of an unscanned cache, direct deletion of a scanned cache, safety checks, cache classification, session parsing and migrations. Two browser tests covered the model picker, including navigation to a remote provider instance.
- The standalone Cleanup Hub Web build passed. Web type checks passed with Cleanup Hub alone and with all 15 plugins. The server type check reported four errors in WorkflowStore and TanStack Source. The unmodified host produced identical diagnostics.
- In separate English and Chinese Chromium sessions with only Cleanup Hub installed, scanned two disposable logs, expanded the review queue and quarantined the 860 KB log. Confirmed it disappeared from its original path, restored it through the UI and verified its bytes on disk. See the [English](gallery.md) and [Chinese](gallery.zh-CN.md) captures.
- These walkthroughs did not test live model analysis, timed expiry, remote file operations or native clients.

# v0.1.6 · T3 Code v0.1.16

Used a clean checkout at `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff`.

- Installed each plugin independently and ran Web and server type checks for every selection. Repeated with the five featured plugins together.
- With all 14 installed, checked the Web, server and desktop TypeScript projects, built the Web client and ran 159 server tests and 65 Web tests.
- On the five-plugin Web build, a browser scenario sent a message with Replay, opened and synced Project Timeline, checked the English Markdown index on disk and opened the Group Chat panel. The live model tests below and the gallery captures belong to the previous host version.
- These checks cover source compatibility. They do not exercise every external integration, native client or model provider.

# v0.1.5 · Live discussions, routing and Markdown exports

Tested with group-chat, smart-router, sidebar, devlog and memory on upstream T3 Code v0.1.14 (`c0eed732`). Used an isolated server, a disposable repository and synthetic tasks. The live checks used the T3 server RPC and CLI.

- Two Codex members (`gpt-6-luna` and `gpt-5.6-luna`) passed verification, discussed duplicate payment events and agreed on event ID deduplication. Checked both replies, the supervisor verdict and the report in English and Simplified Chinese. Deep mode used two read-only threads to inspect a sample README and reached consensus in English.
- Smart Router completed four real requests. Cheap selected `gpt-5.6-luna`, fast selected `gpt-6.3-astra`, standard selected `gpt-6-astra` and hard selected `gpt-6.2-sol`. The short hard response triggered the over-routing heuristic. Also checked manual cheap selection and feedback. Automatic selection used the built-in fallback rules. Local Qwen, cross-provider failover and quota exhaustion were outside this run.
- The Web scenario created two threads using Replay, then opened and synced the same timeline in English, Simplified Chinese and English again. Checked the files on disk including the requirement history and a user-owned NOTES.md. Language changes apply to generated labels. They leave source material in its original language.

# v0.1.4 · Five-plugin Web walkthrough

Installed only `group-chat smart-router sidebar devlog memory` in a fresh T3 Code v0.1.14 checkout. Ran T3’s Web scenarios against the development server with Replay (dev), fixture projects and local test data. The original five-plugin v0.1.3 selection hid the Smart Router editor. The installer suite now checks the runtime slot with Smart Router alone.

- Switched from English to Simplified Chinese and back. Opened the device tree and created a group discussion. Verified the default chat title and the model verification error in both languages.
- Opened Smart Router rules and the classifier tab. Changed a rule and saved it. Created a project memory and read it after switching languages.
- Sent two requests through the Web composer, synced the timeline and checked the exported requirement. The timeline UI follows the language setting. Generated Markdown uses Chinese headings.
- The replay provider returns fixed text. It cannot echo the random verification token, so the group correctly stopped before discussion. No live multi-model consensus or real quota failover was tested. Existing skills, generated content and some server diagnostics can retain their own language.

# v0.1.3 · Language and screenshot checks

Tested in a separate upstream v0.1.14 checkout with all 14 plugins selected.

- Web and server type checks, the Web production build, 30 targeted Web tests and 62 server tests passed.
- Chromium component tests captured nine screenshots and five interaction clips in each language. The English capture run checked visible text for Chinese characters. A separate test rendered the Smart Router model name in English, Simplified Chinese and English again.
- The installer checks each selection independently, compares the combined Chinese dictionary with the union of the individual installs, and checks the language paths and image counts in the guides.
- Captures use sample data. They cover Web components, without a live provider, an OAuth exchange, a remote device or a full desktop or mobile walkthrough. Generated content, server diagnostics and provider-supplied text can appear in other languages.

For an installation, use [INSTALL.md](../INSTALL.md). Run any catalog regeneration below only in a disposable verification checkout. It rewrites files that the installer checks for local changes.

# v0.1.2 · Installer compatibility

The installer suite now checks new lock names, legacy selection changes, refusal when both locks exist and complete removal. Plugin sources and the upstream target are unchanged. See [what each plugin adds](upstream.md).

# v0.1.1 · Repository rename

The repository URL and installation paths changed. The plugin sources, host version and lock format are unchanged from v0.1.0. [Installer verification runs](https://github.com/mnsgdhr/t3code-plugins/actions/workflows/verify.yml) cover all 14 plugins. The host checks below were run for the initial release.

# v0.1.0 verification

**Target** — upstream v0.1.14 at `c0eed7328db2609e5a535be704e90638aef1c111`. Source preview tested locally on Apple silicon, Node 26.13.1, Vite+ 1.8.0 and the host lockfile.

| Check | Result |
|---|---|
| Installer | 14 individual add, inspect and remove cycles. Combined install, repeat install, partial removal, refusal on a modified file and clean final removal passed. |
| Web and server | Isolated plugin type checks during extraction and a full-selection type check. Web production build passed. |
| Host changed tests | 891 passed in 75 files with all 14 selected. |
| Host tooling | Format, lint, unused-code analysis, GraphQL, locale catalog consistency, affected type checks and 81 React Compiler checks passed. |
| Host dependency resolution | One failing check, also reproduced with upstream manifests alone. See below. |
| UI gallery | Eight real component captures with synthetic fixtures. No full application walkthrough. |

The host's `vp run check:changed HEAD` includes a fresh dependency resolution without the lockfile. It reports a peer dependency conflict in `apps/docs`. The resolver selects `@astrojs/markdown-satteri` 0.4.10 while `@astrojs/mdx` 8.2.0 requests ^0.5.0. An unmodified copy of the upstream manifests produced the same error. `vp i --frozen-lockfile` succeeded. The kit does not change those dependencies or relax peer checks.

## Reproduction

Run `node test.mjs` in the kit checkout. It fetches a temporary upstream clone. For the full host checks use a disposable host checkout after installing all 14 IDs. Keep the app stopped. Run the following from the host root in a POSIX shell.

```sh
vp i --frozen-lockfile
(cd apps/web && vp run i18n:generate)
(cd apps/mobile && vp run i18n:generate)
vp fmt apps/web/src/i18n/translations/*.json apps/mobile/src/i18n/translations/*.json
vp run check:changed HEAD
(cd apps/web && vp run build)
```

Catalog generation is for the selected source and changes generated files outside the installer's managed set. These files are unnecessary for a normal preview with fallback strings. Regenerate after changing the selection if you maintain catalogs. The consistency check does not imply complete translations.

## Boundaries

The kit covers local source Web and matching server code. Existing provider and RPC integrations are reused. No standalone Electron installer, native mobile integration, hosted deployment or upstream-main compatibility is claimed. Remote pairing, relay, tunnel, multi-device permissions, paid providers, real connectors, local model downloads and macOS desktop actions were not validated end to end. No changes were made to the upstream release or private working copy.
