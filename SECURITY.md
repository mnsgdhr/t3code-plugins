# Reporting security concerns

Use [private vulnerability reporting](https://github.com/mnsgdhr/t3code-plugins/security/advisories/new) for this project. Include the kit tag, host revision, plugin IDs, impact and a minimal synthetic example. Do not file a public issue with private details.

Use a separate development profile and a trusted machine. Review all installer code and the resulting diff. Treat plugins as native code running with the host account’s privileges. A plugin is a packaging boundary, not a sandbox. A remote client can reach server features through the host’s configured permissions. Test locally before pairing devices. Never publish pairing links, tokens, provider credentials, screenshots of personal data or transcripts.
