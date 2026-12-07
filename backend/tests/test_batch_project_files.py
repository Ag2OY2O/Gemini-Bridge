import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from mcp.server.fastmcp.exceptions import ToolError

from gemini_bridge import project_edit
from gemini_bridge.control_store import KEYS
from gemini_bridge.permission_engine import Permissions, ProtectedMCP
from gemini_bridge.permission_scope import preview
from gemini_bridge.plugins import PluginContext
from gemini_bridge.project_registry import Projects


class Owner:
    issuer = "https://batch.example.invalid"

    def connections(self):
        return {"batch-test": "Batch tests"}


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def edit(path, before, after, *, expected=None):
    return {"path": path, "expected_sha256": expected or sha(before),
            "edits": [{"old_text": before, "new_text": after}]}


class BatchProjectFileTests(unittest.IsolatedAsyncioTestCase):
    cid = "batch-test"

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.checkout = root / "demo"
        self.checkout.mkdir()
        state = root / "state"
        state.mkdir()
        config = state / "projects.json"
        config.write_text(json.dumps({"default": "demo", "projects": {
            "demo": {"root": str(self.checkout), "tasks": {}, "instructions": []},
        }}), encoding="utf-8")
        self.projects = Projects(config, root, state)
        mcp = ProtectedMCP("Batch fixture")
        project_edit.add_edit_tools(mcp, self.projects)
        auth = Owner()
        self.engine = Permissions(mcp, self.projects, auth, state / "control.sqlite3",
                                  PluginContext(mcp, self.projects, state, auth))
        self.revision = 0
        self.a, self.b = self.checkout / "a.txt", self.checkout / "b.txt"
        self.a.write_bytes(b"old a\n")
        self.b.write_bytes(b"old b\n")
        self.edits = [edit("a.txt", "old a", "new a", expected=sha("old a\n")),
                      edit("b.txt", "old b", "new b", expected=sha("old b\n"))]

    def policy(self, *, read="allow", write="allow"):
        policy = dict.fromkeys(KEYS, "deny")
        policy.update(connectionId=self.cid, read=read, write=write, tasks={}, plugins={})
        self.engine.store.save("demo", policy, self.revision, self.projects.config["projects"], set())
        self.revision += 1

    async def call(self, tool, **args):
        result = await self.engine.call(self.cid, tool, args)
        if isinstance(result, dict):
            return result
        return result.structuredContent or json.loads(result.content[0].text)

    async def approve(self, aid):
        self.engine.store.decide(aid, "allow_once", instance=Owner.issuer)
        with self.engine.store.tx() as db:
            row = db.execute("SELECT * FROM approvals WHERE id=?", (aid,)).fetchone()
        await self.engine.run_approved(row)
        return await self.call("approval_status", id=aid)

    async def test_patch_previews_read_only_and_applies_without_approval(self):
        self.policy(write="deny")
        result = await self.call("patch_project_files", files=self.edits, dry_run=True)
        self.assertFalse(result["written"])
        self.assertFalse(result["diff_truncated"])
        self.assertIn("+new a\n", result["diff"])
        self.assertIn("+new b\n", result["diff"])
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes()), (b"old a\n", b"old b\n"))
        with self.assertRaises(PermissionError):
            await self.call("patch_project_files", files=self.edits)
        self.policy()
        result = await self.call("patch_project_files", files=self.edits)
        self.assertTrue(result["written"])
        self.assertEqual(result["checkout"], str(self.checkout))
        self.assertEqual([item["after_sha256"] for item in result["files"]], [sha("new a\n"), sha("new b\n")])
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes()), (b"new a\n", b"new b\n"))
        self.assertEqual(self.engine.store.approvals()["items"], [])

    async def test_patch_reports_all_bad_files_without_writing_any(self):
        self.policy()
        bad = self.checkout / "bad-match.txt"
        bad.write_bytes(b"existing")
        files = [self.edits[0], dict(self.edits[1], expected_sha256=sha("outdated")),
                 edit(bad.name, "missing", "new", expected=sha("existing"))]
        with self.assertRaisesRegex(ToolError, r"(?s)b\.txt.*bad-match\.txt"):
            await self.call("patch_project_files", files=files)
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes(), bad.read_bytes()),
                         (b"old a\n", b"old b\n", b"existing"))

    async def test_patch_publish_failure_restores_prior_file_and_cleans_staged_files(self):
        self.policy()
        commit = project_edit.commit_temp_file

        def fail_second(temp, target, *args, **kwargs):
            if target == self.b:
                self.assertEqual(self.a.read_bytes(), b"new a\n")
                raise OSError("fixture publish failure")
            return commit(temp, target, *args, **kwargs)

        with patch.object(project_edit, "commit_temp_file", side_effect=fail_second):
            with self.assertRaisesRegex(ToolError, "fixture publish failure"):
                await self.call("patch_project_files", files=self.edits)
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes()), (b"old a\n", b"old b\n"))
        self.assertCountEqual(self.checkout.iterdir(), [self.a, self.b])

    async def test_patch_rollback_does_not_overwrite_a_subsequent_edit(self):
        self.policy()
        commit = project_edit.commit_temp_file

        def fail_second(temp, target, *args, **kwargs):
            if target == self.b:
                self.a.write_bytes(b"external edit\n")
                raise OSError("fixture publish failure")
            return commit(temp, target, *args, **kwargs)

        with patch.object(project_edit, "commit_temp_file", side_effect=fail_second):
            with self.assertRaisesRegex(ToolError, r"(?s)Could not restore:.*a\.txt"):
                await self.call("patch_project_files", files=self.edits)
        self.assertEqual(self.a.read_bytes(), b"external edit\n")
        self.assertEqual(self.b.read_bytes(), b"old b\n")
        self.assertCountEqual(self.checkout.iterdir(), [self.a, self.b])

    async def test_write_approval_reports_partial_success_without_read_permission(self):
        self.policy(read="deny", write="ask")
        receipt = await self.call("write_project_files", files=[
            {"path": "first.txt", "content": "先"},
            {"path": "a.txt", "content": "blocked"},
            {"path": "missing/child.txt", "content": "blocked"},
            {"path": "too-large.txt", "content": "中" * 33_000},
            {"path": "b.txt", "content": "replaced", "overwrite": True},
        ])
        approval, = self.engine.store.approvals()["items"]
        self.assertEqual(receipt["id"], approval["id"])
        self.assertIn("+先", approval["diff"])
        self.assertIn("+replaced", approval["diff"])
        self.assertFalse((self.checkout / "first.txt").exists())
        status = await self.approve(receipt["id"])
        self.assertEqual(status["status"], "succeeded")
        first, existing, missing_parent, too_large, replaced = status["result"]["results"]
        self.assertEqual([item["ok"] for item in (first, existing, missing_parent, too_large, replaced)],
                         [True, False, False, False, True])
        self.assertTrue(first["created"])
        self.assertEqual(first["bytes"], 3)
        self.assertTrue(replaced["overwritten"])
        self.assertIn("error", existing)
        self.assertIn("error", missing_parent)
        self.assertIn("96 KiB", too_large["error"])
        self.assertEqual((self.checkout / "first.txt").read_text(encoding="utf-8"), "先")
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes()), (b"old a\n", b"replaced"))

    async def test_write_rejects_entire_batch_for_outside_duplicate_or_total_size(self):
        self.policy()
        first = {"path": "first.txt", "content": "first"}
        cases = [
            [first, {"path": str(self.checkout.parent / "outside.txt"), "content": ""}],
            [first, {"path": str(self.checkout / "first.txt"), "content": ""}],
            [{"path": f"large-{i}.txt", "content": "中" * 30_000} for i in range(3)],
        ]
        for files in cases:
            with self.subTest(paths=[item["path"] for item in files]):
                with self.assertRaises((PermissionError, ValueError)):
                    await self.call("write_project_files", files=files)
                self.assertCountEqual(self.checkout.iterdir(), [self.a, self.b])

    async def test_patch_approval_scopes_all_targets_and_goes_stale_on_second_file_change(self):
        self.policy(write="ask")
        args = {"files": self.edits, "dry_run": False}
        scope = self.engine.resolver.resolve(self.cid, "patch_project_files", args)
        self.assertEqual(scope.permissions, ("read", "write"))
        self.assertEqual(scope.targets, [str(self.a), str(self.b)])
        signature, diff = preview("patch_project_files", args, scope)
        self.assertEqual([entry[0] for entry in signature], scope.targets)
        self.assertIn("a.txt", diff.splitlines()[0])
        self.assertIn("b.txt", diff.splitlines()[0])
        self.assertIn("+new a\n", diff)
        self.assertIn("+new b\n", diff)
        receipt = await self.call("patch_project_files", **args)
        approval, = self.engine.store.approvals()["items"]
        self.assertEqual(approval["diff"], diff)
        # Write has no expected_sha256 to mask a missing stamp for the second target.
        write = await self.call("write_project_files", files=[
            {"path": "a.txt", "content": "write a", "overwrite": True},
            {"path": "b.txt", "content": "write b", "overwrite": True},
        ])
        self.b.write_bytes(b"changed after approval was queued\n")
        self.assertEqual((await self.approve(receipt["id"]))["status"], "stale")
        self.assertEqual((await self.approve(write["id"]))["status"], "stale")
        self.assertEqual((self.a.read_bytes(), self.b.read_bytes()),
                         (b"old a\n", b"changed after approval was queued\n"))
