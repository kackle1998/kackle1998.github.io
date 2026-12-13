# Photo frame project: handoff notes

Raspberry Pi 5 + 7" HDMI monitor (800x480, landscape, non-touch) used as a photo frame,
kept at the owner's workplace. While travelling with only a phone, the owner uploads photos
and captions from an admin page on their GitHub Pages site (kyle.fish, repo
kackle1998/kackle1998.github.io).

## Decisions made
- No Telegram or email. Upload and maintenance happen on a page on the website.
- Architecture:
  - Admin page lives in the public site repo (e.g. /frame-admin/). It contains no secrets.
  - Photos and `captions.json` live in a separate PRIVATE repo (e.g. `frame-photos`).
  - The admin page writes to that repo through the GitHub API, using a fine-grained token
    (only that repo, Contents read/write, with an expiry date) pasted once on the phone
    and kept in localStorage.
  - The Pi runs `git pull` every minute with a read-only deploy key and shows a full-screen
    Chromium kiosk slideshow. The Pi sits in a secure location; tampering is not a concern.
- Security: no third-party scripts on the admin page, a strict CSP, captions always rendered
  as text (textContent / escaped), noindex.
- Photos: shrunk on the phone to 1600px JPEG (about 300 KB) before upload, which also strips
  GPS/EXIF. 100–200 photos expected.
- Captions: the date and time taken are ALWAYS shown, in Israel local time, read from EXIF
  DateTimeOriginal. If a photo has no EXIF date, use the upload time in Asia/Jerusalem and
  flag "Check date"; the date can be edited. Location and description are optional and
  typed by hand.
- Frame layout (800x480): photo full-bleed; portrait photos centred, with a blurred copy
  filling the sides. Bottom-left caption over a dark gradient: description (italic serif,
  about 30px) above a line of [pin icon] location · date (about 15px). The date is always
  in the same place and style, whatever else is shown. Margins 36px left/right, 28px bottom.
- Order: default is chronological, oldest to newest, then loop. `captions.json` is an ordered
  array and the frame plays it in that order. New uploads are inserted by date (before the
  first later photo). Manual reorder uses up/down arrows in the list; "Sort by date" resets.
  The Position control was removed from the editor at the owner's request.
- Settings: seconds per photo (default 20), and "show new photos next" (default on).

## Files
- `index.html`: the admin page, styled like kyle.fish (Segoe UI, mint #f0f7f4, teal #2d5a5e,
  ink #142223, white cards with radius 15 and border #d4e8e0, drifting dots drawn in-page).
  Strict CSP: scripts only from this site; connects only to api.github.com and
  tiles.openfreemap.org (the editor map).
- `admin.js`: all the page's code. Talks to `kackle1998/frame-photos` (branch `main`) with the
  token from localStorage (`frame.admin.token`). Each change is ONE commit made with the Git
  Data API (blobs, tree, commit, then a fast-forward ref update); on a 422 (the branch moved)
  the change is re-applied to the latest captions/settings and retried. Photos are fetched
  through the API and shown from blob URLs.
- `vendor/`: MapLibre GL JS 4.7.1 (same files as on the Pi), loaded with SRI when the editor
  first opens.

## Pi side (built 2026-12-07)
- Lives in `pi-frame/` (not in this repo): kept in the owner's OneDrive "Photo Frame" folder and
  on the Pi's SD card at `/boot/firmware/photo-frame/pi-frame/`. Its README has the full
  `captions.json` / `settings.json` format; the admin page must write exactly that.
- Key points of the format: `captions.json` is an ordered array of
  `{id, file, date, loc, desc, hidden, noExif, lat, lon}`; `id` is unique and never reused (the frame uses it to
  detect new photos); `file` is `photos/<new name>.jpg` (never overwrite in place); `date` is
  `YYYY-MM-DDTHH:MM` Israel time. `lat`/`lon` are optional numbers in decimal degrees, rounded to
  4 decimals (about 11 m); `null` or missing means no location (the map screen then shows all of
  Israel with no pin). They come from the photo's EXIF GPS on upload, or are picked on the editor's
  map; the uploaded JPEG itself carries no GPS or other metadata. `settings.json` is `{"seconds":20,"showNewNext":true}`.
- The Pi syncs with `git fetch` + `reset --hard` every minute (read-only deploy key `~/.ssh/frame_photos`),
  serves `~/frame` on 127.0.0.1:8088, and runs Chromium in kiosk mode. Setup: `sudo bash setup.sh`.
- Tested in a desktop browser at 800x480; not yet run on the real Pi.
- The owner has NO keyboard/mouse for the Pi, so setup is hands-free: `cmdline.txt` on the card runs
  `pi-frame/firstboot/firstrun.sh` once (the Raspberry Pi Imager mechanism). That script sets up Wi-Fi from
  `photo-frame/wifi.txt`, the keys, SSH (key only) and hostname `photo-frame`, then `frame-setup.service` runs
  `setup.sh --unattended` on the next boot. First boot happens at home; check with
  `ssh -i ~/.ssh/photo_frame_admin <user>@photo-frame.local` from the owner's PC. No Tailscale (owner's choice).
- Deploy public key: `pi-frame/keys/frame_photos.pub` (the private key exists only on the card/Pi).

## Status (2026-12-12)
- `frame-photos` exists (private, branch `main`) with the Pi's read-only deploy key; the Pi syncs from it.
- Tested end to end from a local copy of the page: upload (EXIF date + GPS read, shrunk, one commit),
  the Pi pulled it, the slideshow showed it and the map flew to the pin; delete removed it again.
- The Pi now drives two 1920x1080 monitors (slideshow + map) instead of the 7" screen; see
  `pi-frame/README.md`. Updates go over SSH with `deploy.ps1` in the OneDrive "Photo Frame"
  folder, never by moving the SD card.

## Next steps
1. Push this repo so kyle.fish/frame-admin/ is live, then paste the token once on the phone.
2. Put the real Wi-Fi details on the Pi before it moves to work (over SSH, not the card).
