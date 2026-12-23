# cinecrab ratings (browser extension)

Letterboxd refuses the update job, so this collects ratings from film pages you open yourself. It opens and fetches no
Letterboxd pages on its own. For each film cinecrab is missing, opening its page saves the slug, ids and rating, and posts
them as a comment on this repository's "Letterboxd ratings" issue (public, like the repository). The next update run
(scraper/letterboxd.py, `manual`) puts them on the site and in the email.

## Install (Chrome, Edge, Brave, Arc)
1. Get this folder onto your computer (clone the repository, or download it as a ZIP).
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick this `extension` folder.
3. Create a token at https://github.com/settings/personal-access-tokens/new: only this repository,
   **Issues: Read and write**, nothing else. Paste it into the extension's popup.

## Use
Click the extension's icon (the number is how many films are left), then **Open next film**. On each page a box in the
corner confirms the save and links to the next one. **Skip** hides a film for a week, e.g. one Letterboxd doesn't have.
