"""Fail if a published post is missing its own postage stamp.

Every post in _posts that is not `published: false` needs a `stamp:` field
pointing at a unique image in assets/images/stamps/ that exists. Run from anywhere:

  python scripts/stamps/check_stamps.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STAMP_DIR = "/assets/images/stamps/"
POST_NAME = re.compile(r"\d{2,4}-\d{1,2}-\d{1,2}-.*\.[^.]+")
# Directory exclusions in this site's _config.yml.
EXCLUDED_DIRECTORIES = {"editor", "scripts", "node_modules", "vendor"}
SPECIAL_PREFIXES = (".", "_", "#", "~")


def front_matter(text):
    match = re.match(r"---\r?\n(.*?)\r?\n---", text, re.S)
    return match.group(1) if match else ""


def field(fm, name):
    match = re.search(rf"^{name}:[ \t]*(.*?)[ \t]*$", fm, re.M)
    return match.group(1).strip("'\"") if match else None


def post_files(root):
    for posts_dir in sorted(root.rglob("_posts")):
        parents = posts_dir.relative_to(root).parts[:-1]
        if not posts_dir.is_dir() or any(p.startswith(SPECIAL_PREFIXES) for p in parents):
            continue
        if parents and parents[0] in EXCLUDED_DIRECTORIES:
            continue
        # Jekyll's post reader recurses and matches date-named files, not extensions.
        for post in sorted(posts_dir.rglob("*")):
            parts = post.relative_to(posts_dir).parts
            if any(p.startswith(".") for p in parts) or parts[0].startswith(SPECIAL_PREFIXES):
                continue
            if post.is_file() and POST_NAME.fullmatch(post.name) and not post.name.endswith("~"):
                yield post


def main(root=ROOT):
    root = Path(root)
    stamp_dir = (root / STAMP_DIR.strip("/")).resolve()
    problems, used = [], {}
    for post in post_files(root):
        name = post.relative_to(root).as_posix()
        fm = front_matter(post.read_text(encoding="utf-8"))
        if field(fm, "published") == "false":
            continue
        stamp = field(fm, "stamp")
        if not stamp:
            problems.append(f"{name}: no `stamp:` in front matter")
        elif not stamp.startswith(STAMP_DIR):
            problems.append(f"{name}: stamp must live in {STAMP_DIR} ({stamp})")
        else:
            image = (root / stamp.lstrip("/")).resolve()
            if not image.is_relative_to(stamp_dir):
                problems.append(f"{name}: stamp must live in {STAMP_DIR} ({stamp})")
            elif not image.is_file():
                problems.append(f"{name}: stamp file not found ({stamp})")
            elif image in used:
                problems.append(f"{name}: stamp already used by {used[image]} ({stamp})")
            else:
                used[image] = name

    for image in sorted(stamp_dir.rglob("*")):
        if image.is_file() and image.resolve() not in used:
            name = image.relative_to(stamp_dir).as_posix()
            print(f"warning: {STAMP_DIR}{name} is not used by any published post")

    if problems:
        print("Every published post needs its own postage stamp. See .github/skills/post-stamp/SKILL.md.")
        print("\n".join(f"  - {p}" for p in problems))
        return 1
    print(f"All {len(used)} published posts have their own stamp.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
