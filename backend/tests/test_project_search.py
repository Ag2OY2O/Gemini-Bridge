import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from gemini_bridge.project_registry import Projects
from gemini_bridge.project_tree import search


class ProjectSearchTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.project = root / "测试 项目"
        self.project.mkdir()
        state = root / "state"
        state.mkdir()
        config = state / "projects.json"
        config.write_text(json.dumps({"default": "demo", "projects": {
            "demo": {"root": str(self.project), "instructions": [], "tasks": {}}}}))
        self.projects = Projects(config, root, state)
        sub = self.project / "资料"
        sub.mkdir()
        (self.project / ".gitignore").write_text("*.txt\nprivate/\n", encoding="utf-8")
        (sub / ".gitignore").write_text("!你好.txt\n", encoding="utf-8")
        (sub / "你好.txt").write_text("Windows 中文\n", encoding="utf-8")
        (sub / "ignore.txt").write_text("Windows hidden\n")
        (sub / "private").mkdir()
        (sub / "private" / "你好.txt").write_text("Windows hidden\n")

    def hits(self, mode, query, under=".", include=False):
        return search(self.projects, None, None, mode, query, under, "*.txt", False, include, 0, 40)["matches"]

    def test_plain_directory_and_missing_git(self):
        for absent in (False, True):
            with self.subTest(absent=absent), patch.dict("os.environ", {
                    "GEMINI_GIT_BIN": str(self.project / "missing-git")} if absent else {}):
                self.assertEqual(self.hits("name", "*"), [{"path": "资料/你好.txt"}])
                self.assertEqual(self.hits("text", "windows", "资料"), [
                    {"path": "资料/你好.txt", "line": 1, "column": 1, "excerpt": "Windows 中文"}])
                self.assertEqual(len(self.hits("text", "windows", include=True)), 3)

    def test_utf8_bom_on_first_ignore_rule(self):
        (self.project / ".gitignore").write_text("*.txt\nprivate/\n", encoding="utf-8-sig")
        with patch.dict("os.environ", {"GEMINI_GIT_BIN": str(self.project / "missing-git")}):
            self.assertEqual(self.hits("name", "*"), [{"path": "资料/你好.txt"}])

    def test_missing_git_in_checkout(self):
        (self.project / ".git").mkdir()
        (self.project / ".git" / "private.txt").write_text("Windows")
        with patch.dict("os.environ", {"GEMINI_GIT_BIN": str(self.project / "missing-git")}):
            self.assertEqual(self.projects.checkouts(self.project), {})
            self.assertEqual(self.projects.describe()["checkout"], str(self.project))
            self.assertEqual(self.hits("name", "*"), [{"path": "资料/你好.txt"}])
            self.assertNotIn(".git/private.txt", [r["path"] for r in self.hits("name", "*", include=True)])
