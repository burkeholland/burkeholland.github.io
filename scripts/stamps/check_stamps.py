"""Fail if a published post is missing its postage stamp.

Every post in _posts that is not `published: false` needs a `stamp:` field
pointing at an image in assets/images/stamps/ that exists. Run from anywhere:

  python scripts/stamps/check_stamps.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STAMP_DIR = "/assets/images/stamps/"


def front_matter(text):
    match = re.match(r"---\r?\n(.*?)\r?\n---", text, re.S)
    return match.group(1) if match else ""


def field(fm, name):
    match = re.search(rf"^{name}:\s*(.*?)\s*$", fm, re.M)
    return match.group(1).strip("'\"") if match else None


def main():
    problems, used = [], set()
    for post in sorted((ROOT / "_posts").glob("*.md")):
        fm = front_matter(post.read_text(encoding="utf-8"))
        if field(fm, "published") == "false":
            continue
        stamp = field(fm, "stamp")
        if not stamp:
            problems.append(f"{post.name}: no `stamp:` in front matter")
        elif not stamp.startswith(STAMP_DIR):
            problems.append(f"{post.name}: stamp must live in {STAMP_DIR} ({stamp})")
        elif not (ROOT / stamp.lstrip("/")).is_file():
            problems.append(f"{post.name}: stamp file not found ({stamp})")
        else:
            used.add(stamp)

    for image in sorted((ROOT / STAMP_DIR.strip("/")).glob("*")):
        if f"{STAMP_DIR}{image.name}" not in used:
            print(f"warning: {STAMP_DIR}{image.name} is not used by any published post")

    if problems:
        print("Every published post needs a postage stamp. See .github/skills/post-stamp/SKILL.md.")
        print("\n".join(f"  - {p}" for p in problems))
        sys.exit(1)
    print(f"All {len(used)} published posts have a stamp.")


if __name__ == "__main__":
    main()
