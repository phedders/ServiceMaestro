# Media libraries

Images and videos live in host-managed libraries, not in Git. The application
can browse, upload and delete files, but the files are intentionally outside the
repository and the shared settings/set-list repos.

| Library | Environment variable | Default path | Container path |
| --- | --- | --- | --- |
| Images | `SM_IMAGES_DIR` | `library/images` | `/library/images` |
| Videos | `SM_VIDEOS_DIR` | `library/videos` | `/library/videos` |

Both directories are git-ignored. Docker Compose mounts them read-write:

```yaml
volumes:
  - ./library/images:/library/images
  - ./library/videos:/library/videos
```

## Keeping libraries in sync with Syncthing

Syncthing is a good fit for both libraries because videos can be large and are
usually prepared on a different machine.

1. Install Syncthing on the Service Maestro host and on the machine that
   prepares media.
2. Share the host library folder(s), for example:
   - `/srv/service-maestro/library/images`
   - `/srv/service-maestro/library/videos`
3. If the app runs in Docker, point Compose at those host folders:

   ```yaml
   volumes:
     - /srv/service-maestro/library/images:/library/images
     - /srv/service-maestro/library/videos:/library/videos
   ```

4. Keep the same folder names on the other devices. The app stores
   library-relative paths, so a file shown as `backgrounds/blue.jpg` must remain
   at that path on every device.
5. Do **not** add these folders to the Service Maestro Git data repository. The
   `library/` directory is intentionally ignored, and Git is not suitable for
   large media files.

### Recommended Syncthing settings

- Use **Send & Receive** on the machine where media is edited and **Receive Only**
  on playback-only hosts.
- Enable **File Versioning** (Simple or Staggered) on at least the main copy.
- Exclude temporary/partial files if your editing tools create them.
- Use **Ignore Patterns** for thumbnails or caches that the app does not need.
- Make sure the container user can read and write the bind-mounted folders.
  The container runs as UID/GID `10001`; adjust ownership or permissions on the
  host if uploads/deletes fail.
- Avoid editing a file while it is playing. Syncthing replaces files atomically,
  but a player can still hold the old file handle until the page is reloaded.

### Video formats

The browser outputs play MP4 (H.264) most reliably. M4V, WebM, OGG/OGV and MKV
are also accepted; MOV support depends on the browser's codecs. Outputs play
videos muted by default so browser autoplay rules do not block them.

The Videos page also lists MPEG/MPG, WMV, AVI and transport-stream files so they
can be managed in the library, but Chromium cannot decode those codecs directly.
They are marked **Not browser-playable** and are excluded from the video pickers
until converted to MP4/H.264.

Use **Convert to MP4** on an unplayable video card. Conversion runs in the
background with a placeholder card showing progress; the converted MP4 appears
alongside the original in the same folder. The server container includes
`ffmpeg`; native/source installs need `ffmpeg` and `ffprobe` on `PATH` (or set
`SM_FFMPEG_PATH` and `SM_FFPROBE_PATH`).

### Rotating images and videos

Image, image-list and video set-list items have a **Rotation** field. It accepts
any whole number of degrees; the common `0`, `90`, `180` and `270` values are
offered as suggestions. Rotation is clockwise, and the rotated item is scaled to
fit the available output area rather than being cropped.

## Video backgrounds

Videos can be used as backgrounds in two places:

- **Live → Global background → Video library** — choose a video for every output.
- **Backgrounds → Add video background** — add a video to the background library so it can be selected as a set-list or item background.

Video backgrounds:

- loop continuously
- play muted
- cover the output without changing aspect ratio
- use the global **Background opacity** setting from Live → Background; lower
  values dim the background behind the page without affecting item or set-list
  backgrounds
- use the normal output blanking/offline behaviour, unless
  **Keep this background when pages are blank** is enabled in Live → Background,
  in which case the background stays visible while the set-list pages are blanked

Because they loop, keep them short and avoid very large files on low-powered
playback machines. Syncthing can distribute them in the same way as ordinary
videos; the files remain outside Git.

## Output video switches

Each output has its own **Videos** section:

- **Show videos** — render video set-list items on this output.
- **Show video title** — overlay the video item title.
- **Play video audio** — unmute video-item audio. Off by default, except for the
  lower-third/main output.

Video items are started by the display script so audio can be enabled before
playback begins. If a browser blocks unmuted autoplay, the display falls back to
muted playback rather than freezing. Blanking, hiding videos or switching to an
alternate song file fades the video picture and audio over half a second, then
pauses playback; unblanking resumes it. Switching to another page also fades a
playing video out before the new page replaces it. Video backgrounds remain
muted and loop independently of these switches.

## Transport video position

When the current live page is a video item, the Transport shows a position
slider. Displays report their current video position once a second, so the
slider tracks playback while it is running. Dragging and releasing sends a seek
command to every display playing the video; the slider briefly holds the chosen
position until the next playback report arrives.
