# Waiting list

Items deliberately parked while other implementation continues.

| Item | Status | What is needed |
| --- | --- | --- |
| **ChurchSuite planning sync** | Designed, not implemented | Working ChurchSuite credentials. The supplied identifier/secret returned `400 unauthorized_client` for client credentials; need an API-enabled user secret or an authorization-code OAuth App with redirect/consent. See [10-churchsuite-sync.md](10-churchsuite-sync.md). |
| **Additional song-site adapters** | SongSelect adapter implemented and verified | The SongSelect search and lyrics/ChordPro/lead/vocal download flow works with a signed-in session cookie. Other sites need their own authorised account and adapter. See [06-songselect-and-scores.md](06-songselect-and-scores.md). |
| **Real guitar-tab samples** | Waiting | The current `songselect-tabs` sample is a lead sheet, not tablature. Need text/ASCII, PDF or image tab examples to validate the tab viewer. |
| **Git-backed shared data** | Local foundation implemented | Local-only repos, auto-save/commit default on, optional remote pull/push, startup import/export. Song assets in Git and conflict UI remain. See [11-git-data-sync.md](11-git-data-sync.md). |
| **Immutable song versions/arrangements** | Version history, set-list pinning and sync implemented | Richer arrangement metadata remains. Named arrangements use saved verse orders. |
| **Dynamic text themes** | Theme presets implemented | Named presets for global and lower-third text, applied globally or per output. Richer token/CSS policy remains open. |
| **Dashboard palette + Yjs co-editing** | Palette implemented; Yjs pending | The hidden dashboard editor can add/remove registered widget instances. Role limits and simultaneous editing remain. |

## Notes

- The ChurchSuite secret shared in chat should be rotated. It was never written to the repository.
- Real copyrighted samples and `library/` bind-mount data are git-ignored.
- Items move off this list only when sample data/credentials or a decision is available.
