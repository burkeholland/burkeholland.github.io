---
name: post-stamp
description: Make the illustrated postage stamp that every blog post needs. Use whenever you add a new post to _posts, publish a draft, or when the stamp check fails.
---

# Post stamps

Every published post has its own postage stamp. It shows on the post's card on the home page and next to the title on the post page. The **Check post stamps** workflow (`scripts/stamps/check_stamps.py`) fails if a published post has no stamp, its image is missing, or another published post uses the same stamp file. It checks date-named posts with any extension, including nested and category `_posts` folders.

Posts published from the editor at `/admin/` get their stamp there. These steps are for posts added any other way.

## Steps

1. Read the post and pick **one simple scene** that sums it up, set in a calm countryside world. Use a visual idea, not a literal screenshot or logo. Examples already on the site: a storm cloud shaped like a rising chart (a scary AI graph), a signpost at a crossroads (custom instructions), one pug on a doorstep (picking the first item from an array).
2. Generate the image with the image tool. Pass `.github/skills/post-stamp/style-reference.jpg` as the reference image, use size `1536x1024`, and use this prompt (fill in the scene). To make several stamps at once, describe up to six scenes by grid position instead.

   ```text
   A flat sheet with one vintage postage stamp centered on a plain flat solid cream background (#f5f3e7), with wide empty margins. The stamp is portrait orientation, with classic perforated scalloped white edges and a thin inner navy frame, exactly like the reference sheet. No text, no numbers, no letters, no denominations anywhere. Illustration style must match the reference stamps exactly: soft storybook landscape illustration, muted greens, teal, warm ochre, dusty navy, gentle gradients, restrained, not cartoonish, painterly flat vector. The stamp illustrates this blog post subject inside a calm countryside world: <SCENE> - "<POST TITLE>". Clean, high detail.
   ```

3. Check the result: no text, scalloped white edge, navy frame, the stamp doesn't touch the edge of the image. Regenerate if not.
4. Cut it out. The slug is the post file name without the date (`2026-03-06-my-post.md` is `my-post`). This writes `assets/images/stamps/<slug>.webp` with a transparent background, 280px wide:

   ```bash
   pip install pillow numpy
   python scripts/stamps/cut_sheet.py --single path/to/generated.png <slug>
   # or, for a sheet of several stamps (left to right, top to bottom, "-" skips one):
   python scripts/stamps/cut_sheet.py path/to/sheet.png slug-one slug-two slug-three
   ```

5. Add the stamp to the post's front matter:

   ```yaml
   stamp: /assets/images/stamps/<slug>.webp
   ```

6. Run `python scripts/stamps/check_stamps.py` and build the site to confirm it shows on the home card and the post page.

Don't use a stamp as a banner or hero image, and don't reuse another post's stamp.
