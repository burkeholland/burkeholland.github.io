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

## The editor (`/admin/`)

Burke writes and publishes posts at https://burkeholland.github.io/admin/. It is a static page on this site that commits straight to `gh-pages`.

- **`editor/`** - its source (TypeScript, ProseMirror). Not part of the published site.
- **`admin/app.js`, `admin/app.css`** - built files. Never edit them by hand: change `editor/src`, then run `npm run build` in `editor/` and commit the result.
- **`editor/api/`** - a small Azure Function (`blog-admin-bh63327` in resource group `blog-admin-rg`) that finishes GitHub sign-in and draws stamps. It only accepts the `burkeholland` GitHub account. Deploying the site does not deploy it.
- Sign-in uses the GitHub App `burke-s-blog-editor`, which can write only to this repo and to the private `burkeholland/blog-drafts`, where drafts are kept until they are published.
- The editor keeps the Markdown it didn't change exactly as it was. Keep it that way: `npm test` in `editor/` checks this against every post in `_posts`.
- Sign-in only works on the live site. To try publishing locally, set `BLOG_BRANCH` and `DRAFTS_BRANCH` to throwaway branches and put a token in session storage (see `editor/src/app/auth.ts`).
- It loads `assets/css/site.css`, so posts look the same there as on the site. Check `/admin/` after changing article styles.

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

cd editor
npm install
npm test
npm run dev    # http://localhost:4400/admin/
npm run build  # writes admin/app.js and admin/app.css
```
