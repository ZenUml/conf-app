# PR 1830 evidence

Candidate c2df5f5a5 (CI build ci-a1c108680, merged with a5bb39889). Internal and test sites only; synthetic diagrams and test accounts.

- before-full-converted.png: a copy made by the real Full conversion (production build before this PR). The author line names the app.
- before-lite-stg.png: Lite staging (build without this change), a hand-made copy whose liteSource names another original author. The line ignores it.
- after-lite-dev.png: PR build on lite-dev, the same kind of fixture. The line names the recorded original author and dates. "Chat Notifications" is a stand-in account.

The fixtures on lite-stg and lite-dev were written through the REST API as a test user; they are not output of the conversion.
