# Copilot Instructions for Burke Holland's Blog

## Project Overview

Jekyll blog deployed with GitHub Pages from the `gh-pages` branch (pushing to `gh-pages` publishes the site). The look: cream dotted background, navy serif type, a grid of post cards, and a fixed illustrated landscape along the bottom of every page. Posts scroll behind the hills; on post pages the landscape is tucked down so only the treetops show.

## Architecture

- **`_layouts/default.html`** - every page: `head.html`, the Posts/About/RSS nav, the centered title, `<main id="main-content">`, and the fixed `.landscape`. Post pages get `<body class="is-post">`.
- **`_layouts/home.html`** - the post-card grid (3 columns on desktop, 2 on tablets, 1 on phones). Each card shows the post's stamp, title, and year.
- **`_layouts/post.html`** - a single post: title, date, and stamp in the header, then the body and older/newer links.
- **`about.html`, `projects.html`, `404.html`** - other pages on the default layout.
- **`_data/projects.yml`** - the projects list. Add a project here, not in the HTML. Windows apps link to their Microsoft Store entry (`https://apps.microsoft.com/detail/<productId>`, lowercase id) unless they are not published there.
- **`assets/css/site.css`** - all styles. No Tailwind, no frameworks.
- **`assets/images/fledgling/landscape.png`** - the approved landscape art. Don't replace or regenerate it.
- **`assets/images/stamps/`** - one postage stamp per post.

## Post stamps

**Every new post needs its own postage stamp.** Follow the `post-stamp` skill in `.github/skills/post-stamp/SKILL.md` to generate it, cut it out, and add `stamp:` to the front matter. The **Check post stamps** workflow rejects missing or reused stamp files, including on nested posts and non-`.md` posts. Don't add banner or hero images to posts.

## Blog Post Conventions

```yaml
---
title: "Post Title"
date: YYYY-MM-DD HH:MM:SS +0000
categories: posts
permalink: /posts/slug-name/
stamp: /assets/images/stamps/file-name-without-date.webp
---
```

- `layout: post` is applied automatically by `defaults` in `_config.yml`.
- Never change an existing post's `permalink` - old URLs must keep working.
- Optional `image:` front matter is only used for social cards; it isn't shown on the page.
- YouTube: `{% include youtubePlayer.html id="VIDEO_ID" %}`. Images live in `/assets/`.

## Development Commands

```bash
bundle install
bundle exec jekyll serve
bundle exec jekyll build
python scripts/stamps/check_stamps.py
python -m unittest discover -s scripts/stamps -p "test_*.py"
```
