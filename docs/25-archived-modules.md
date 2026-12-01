# Archived modules

The **External presentations** and **USB clicker** modules were removed from the active codebase
because they are not currently being developed. Their complete implementation is preserved in the
Git tag:

```text
archive/presentations-clicker
```

That tag points at the last commit before removal and includes:

- control pages and client helpers
- server routes
- shared types and schemas
- tests
- the former `docs/17-clicker.md` and `docs/18-external-presentations.md` guides

## Restore

From the repository root:

```sh
git checkout archive/presentations-clicker -- \
  packages/control/src/pages/ClickerPage.tsx \
  packages/control/src/pages/PresentationsPage.tsx \
  packages/control/src/clicker.ts \
  packages/control/src/presentations.ts \
  packages/server/src/routes/clicker.ts \
  packages/server/src/routes/presentations.ts \
  packages/server/test/clicker.test.mjs \
  packages/server/test/presentations.test.mjs \
  docs/17-clicker.md \
  docs/18-external-presentations.md
```

Then restore their menu entries, route registration, API methods and shared types from the same tag.
Run typecheck and tests after restoring.
