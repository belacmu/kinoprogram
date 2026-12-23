# cinecrab ratings (browser extension)

Letterboxd refuses the update job, so this collects ratings from film pages you open yourself. It opens and fetches no
Letterboxd pages on its own. For each film cinecrab is missing, opening its page saves the slug and rating straight to
cinecrab's database (`lb_ratings`), and the site shows it on its next load. The daily email has it after the next update.

## Install (Chrome, Arc, Dia and other Chromium browsers)
1. Run `supabase/schema.sql` in Supabase → SQL Editor again (it adds the ratings tables; safe to re-run).
2. Get this folder onto your computer (clone the repository, or download it as a ZIP).
3. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick this `extension` folder.
4. Click the extension's icon, open **First-time setup**, and run the line shown in the SQL Editor. It lets this
   installation save ratings.

## Use
The icon's number is how many films are left. Click it, then **Open next film**. On each page a box in the corner confirms
the save and links to the next one. **Skip** hides a film for a week, e.g. one Letterboxd doesn't have.
