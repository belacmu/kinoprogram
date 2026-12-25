# cinecrab ratings (browser extension)

Letterboxd refuses the update job, so this collects ratings from film pages you open yourself. It opens and fetches no
Letterboxd pages on its own. Every film page you open, asked for or not, saves its slug, ids and rating straight to
cinecrab's database (`lb_ratings`). For a film without a rating, the site shows it on its next load, or when the film first turns up in a cinema; a refreshed rating follows with the next update. The daily email has it after the next update.

## Install (Ardia, Chrome and other browsers that run Chrome extensions)
1. Run `supabase/schema.sql` in Supabase → SQL Editor again (it adds the ratings tables; safe to re-run).
2. Get this folder onto your computer (clone the repository, or download it as a ZIP).
3. Open the browser's extensions page (`chrome://extensions` in Chrome), turn on **Developer mode**, choose **Load unpacked** and pick this `extension` folder.
4. Click the extension's icon, open **First-time setup**, and run the line shown in the SQL Editor. It lets this
   installation save ratings.

## Automatic updates (macOS)
In your clone (not a ZIP download), run `sh extension/auto-update.sh` once. An hourly job pulls the branch you're on and the
extension reloads when its files changed (within two hours in all). Whatever is pushed to that branch then runs in your
browser without you seeing it first. Stop with `sh extension/auto-update.sh off`.

## Use
The icon's number is how many films are left. A rating is asked for again after a month, or, for a film out more than three months, after a year if it's showing again. Click it, then **Open next film**. On a film from your list, a box in the
corner confirms the save and links to the next one; other Letterboxd pages get nothing. The popup shows what was saved last, and **Open next film** reuses the tab if you're on a film page. A red **!** on the icon means an
upload failed (the popup says why). **Skip** hides a film for a week, e.g. one Letterboxd doesn't have.
