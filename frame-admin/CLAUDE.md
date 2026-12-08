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
- `index.html`: working DEMO of the admin page, styled like kyle.fish (Segoe UI, mint
  #f0f7f4, teal #2d5a5e, ink #142223, white cards with radius 15 and border #d4e8e0, and
  drifting dots drawn in-page, with no particles.js CDN). Everything is in memory; nothing
  is uploaded yet.

## Next steps
1. Connect the admin page to GitHub: create the private `frame-photos` repo, add a token
   box, and commit each change through the Contents API (handle sha / conflicts).
2. Pi side: a slideshow page that reads `captions.json`, a git pull timer (systemd),
   Chromium kiosk autostart, Tailscale for remote fixes, and power-loss resilience.
3. Buy a micro-HDMI to HDMI cable (the monitor's included cable only fits a Pi 3).
