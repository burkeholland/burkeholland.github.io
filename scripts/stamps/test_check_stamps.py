import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from check_stamps import main


class CheckStampsTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def post(self, path, front_matter="title: Example"):
        post = self.root / path
        post.parent.mkdir(parents=True, exist_ok=True)
        post.write_text(f"---\n{front_matter}\n---\nPost body.\n", encoding="utf-8")
        return post

    def stamp(self, name="example.webp"):
        stamp = self.root / "assets" / "images" / "stamps" / name
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.write_bytes(b"stamp fixture")
        return f"/assets/images/stamps/{name}"

    def check(self):
        output = io.StringIO()
        with redirect_stdout(output):
            status = main(self.root)
        return status, output.getvalue()

    def test_missing_stamp(self):
        self.post("_posts/2020-01-01-example.md")
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("_posts/2020-01-01-example.md: no `stamp:`", output)

    def test_empty_stamp_does_not_read_the_next_field(self):
        self.post("_posts/2020-01-01-example.md", "stamp:\ntitle: Example")
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("no `stamp:`", output)

    def test_missing_stamp_file(self):
        self.post("_posts/2020-01-01-example.md", "stamp: /assets/images/stamps/missing.webp")
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("stamp file not found (/assets/images/stamps/missing.webp)", output)

    def test_duplicate_stamp_names_both_posts(self):
        stamp = self.stamp()
        self.post("_posts/2020-01-01-first.md", f"stamp: {stamp}")
        self.post("_posts/nested/2020-01-02-second.html", f"stamp: {stamp}")
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("_posts/nested/2020-01-02-second.html: stamp already used by", output)
        self.assertIn("_posts/2020-01-01-first.md", output)

    def test_alias_of_a_stamp_is_still_a_duplicate(self):
        stamp = self.stamp()
        self.post("_posts/2020-01-01-first.md", f"stamp: {stamp}")
        self.post("_posts/2020-01-02-second.md", "stamp: /assets/images/stamps/./example.webp")
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("stamp already used by", output)

    def test_supported_extensions_and_nested_post_directories(self):
        paths = [
            f"_posts/2020-01-01-example.{ext}"
            for ext in ("md", "markdown", "mkdown", "mkdn", "mkd", "html", "htm", "txt", "liquid", "xml")
        ]
        paths += [
            "_posts/nested/deeper/2020-01-02-example.markdown",
            "category/_posts/2020-01-03-example.html",
        ]
        for path in paths:
            self.post(path)
        status, output = self.check()
        self.assertEqual(status, 1)
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f"{path}: no `stamp:`", output)
        for index, path in enumerate(paths):
            self.post(path, f"stamp: {self.stamp(f'{index}.webp')}")
        status, output = self.check()
        self.assertEqual(status, 0, output)
        self.assertIn(f"All {len(paths)} published posts", output)

    def test_unpublished_post_does_not_claim_a_stamp(self):
        stamp = self.stamp()
        self.post("_posts/2020-01-01-draft.md", f"published: false\nstamp: {stamp}")
        self.post("_posts/2020-01-02-published.md", f"stamp: {stamp}")
        self.post("_posts/2020-01-03-draft.html", "published: false")
        status, output = self.check()
        self.assertEqual(status, 0, output)
        self.assertIn("All 1 published posts", output)

    def test_non_posts_and_excluded_directories_are_ignored(self):
        for path in (
            "_posts/notes.md",
            "_posts/.hidden/2020-01-01-example.md",
            "_posts/_hidden/2020-01-01-example.md",
            "_posts/2020-01-01-backup.md~",
            ".hidden/_posts/2020-01-01-example.md",
            "vendor/_posts/2020-01-01-example.md",
            "node_modules/package/_posts/2020-01-01-example.md",
            "scripts/_posts/2020-01-01-example.md",
        ):
            self.post(path)
        status, output = self.check()
        self.assertEqual(status, 0, output)

    def test_stamp_cannot_escape_the_stamp_directory(self):
        (self.root / "elsewhere.webp").write_bytes(b"not a stamp")
        self.post(
            "_posts/2020-01-01-example.md",
            "stamp: /assets/images/stamps/../../../elsewhere.webp",
        )
        status, output = self.check()
        self.assertEqual(status, 1)
        self.assertIn("stamp must live in /assets/images/stamps/", output)


if __name__ == "__main__":
    unittest.main()
