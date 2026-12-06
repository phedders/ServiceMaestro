# Utility pages: archives, duplicates and users

These pages sit outside the normal service-day flow and are available from the **Menu** dropdown.

## 1. Archives

**Menu → Archives** lists archived songs, set lists and Tarp presentations.

- Archived items are hidden from normal pickers, planning lists and the live-session selector.
- Existing set-list snapshots keep working: a song or Tarp presentation archived after a set list
  was built remains available to that saved set list.
- Select one or more rows and use **Restore selected** to make them selectable again.
- **Delete selected** permanently removes the archived rows and any owned assets or page data.
  This cannot be undone.
- The page is shown only to users with permission for songs, set lists or Tarp.

## 2. Duplicate songs (DeDupe)

**Menu → DeDupe** groups songs that look like the same title or alternative title.

- Groups show the candidate songs with author, CCLI, key and first lyric lines.
- **Compare** opens a line-level lyric diff before choosing a version.
- **Prefer** keeps the selected song as the reference for future imports and matching.
- Removing a duplicate archives or deletes that copy; existing set-list items are not silently
  retargeted. Review affected set lists before deleting a heavily used version.
- Re-run **Find duplicates** after bulk imports or SongSelect downloads.

## 3. Users and permissions

The **Users** icon in the menu bar is visible to administrators. **Outputs** and **Settings** open
from the display and cog icons at the far right of the menu bar.

- Each module has separate **Read access** and **Write access** toggles. Read access shows or hides
  a module and its navigation entries; write access allows changes and live operation. Write access
  is only available for modules the user can read, and turning read off also turns write off.
- Roles provide a starting point:
  - **Admin** — read and write access to all modules, user management and settings.
  - **Editor** — read access to all modules; write access to all content modules except settings
    and the read-only Reports module.
  - **Operator** — read access to all modules; write access to live control, set lists and images.
  - **Musician** and **Viewer** — read access to all modules and no write access.
- Read access defaults to every module, preserving the previous behaviour where every signed-in
  user could browse every page. Administrators can hide individual modules per user.
- Per-module permissions can override the role defaults for Songs, Set lists, Images, Tarp, Bible,
  Live, ChurchSuite, Backgrounds, Stingers, Reports and Settings. Reports is read-only.
- **Can approve songs** is a separate permission, off by default. Approvers can tick
  **Approved** on a song; the username and approval time are recorded. Administrators can always
  approve songs.
- **Settings → Song approval** controls adding or replacing songs in set lists:
  **Not required** allows them, **Warning** asks the operator to confirm, and **Required** blocks
  unapproved songs until an approver ticks them.
- Administrators manage local users from a searchable user selector: choose a user to edit only that user's role, module permissions, Mixer Maestro grants and password. **New user** opens a blank template with username, role and a visible four-word seed password that can be generated again or copied for the user. **Require password change on first use** forces the user to choose a new password before using the rest of the application. Administrators can also rename and delete users.
- **My account** is always available from the sidebar footer or **Menu → My account**, even when
  Settings read access is hidden, so users can still change their password and manage passkeys.
- A user should refresh or reconnect their control window after a permission change.
- Users can register passkeys and manage their own password from the account panel.
- Personal settings stay per user, including SongSelect credentials.
- The activity log records sign-ins and live commands for troubleshooting. Its retention period is
  configurable.

## 4. Reports

**Reports** is a read-only module with its own permission. Choose a from/to date range and run the
song-usage report. It includes active and archived set lists and shows:

- song, author and CCLI
- uses (every song-item occurrence)
- distinct services
- archived-service count
- first and last used dates
- the set-list dates

Export the current report as **CSV**, **ODS**, **PDF**, **DOC** or **ODT**.

In **Songs**, select a song and press **Show setlist history** to expand the dates and set lists
where it appears, including archived lists.

The **Delete** action on songs and set lists opens an archive-or-delete dialog. **Archive** is
highlighted as the recommended option; permanent delete is still available.

## 5. Related pages

- [Tarp presentations](14-tarp.md)
- [Display templates and text formats](13-display-templates.md)
