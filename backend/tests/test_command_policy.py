import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from gemini_bridge.command_policy import command_prefix
from gemini_bridge.control_store import KEYS, Problem, Store


class CommandPolicyTests(unittest.TestCase):
    def test_similar_requires_one_simple_non_high_risk_command(self):
        self.assertEqual(command_prefix("npm run dev"), "npm")
        for value in ("npm run test && printf extra", "npm run test\nprintf extra",
                      "npm test | grep result", "npm test > output", "npm run $(printf test)",
                      "npm `printf test`", "env npm test", "git -C demo push", "SUDO npm test"):
            with self.subTest(value=value):
                self.assertIsNone(command_prefix(value))

    def test_similar_approval_is_atomic_and_preserves_other_settings(self):
        with TemporaryDirectory() as name:
            store = Store(Path(name) / "control.sqlite3")
            store.sync_links("test", {"link": "test connection"})
            policy = dict.fromkeys(KEYS, "deny")
            policy.update(connectionId="link", read="allow", tasks={}, plugins={})
            projects = {"demo": {"tasks": {}}}
            saved = store.save("demo", policy, 0, projects, set(), commands=True)
            self.assertEqual(saved["policy"]["command"], "ask")
            with store.tx() as db:
                ids = [store.enqueue(
                    db, "test", "link", "demo", "run_command", [name], "fixture", None,
                    {"command": cmd}, {"permissions": ["command"], "signature": []}, 1,
                ) for cmd in ("npm run test", "npm run test && printf extra")]
            items = {item["id"]: item for item in store.approvals()["items"]}
            self.assertEqual([o["decision"] for o in items[ids[0]]["allowOptions"]], ["allow_similar", "allow_all"])
            self.assertEqual([o["decision"] for o in items[ids[1]]["allowOptions"]], ["allow_all"])
            with self.assertRaisesRegex(Problem, "不能加入同类"):
                store.decide(ids[1], "allow_similar", instance="test")
            store.decide(ids[0], "allow_similar", instance="test")
            with store.tx() as db:
                version, updated = store.policy(db, "link", "demo")
                rows = dict(db.execute("SELECT id,status FROM approvals"))
                snapshot = json.loads(db.execute("SELECT snapshot FROM approvals WHERE id=?", (ids[0],)).fetchone()[0])
            self.assertEqual(version, 2)
            self.assertEqual(updated, dict(policy, command="ask", commandAllowPrefixes=["npm"]))
            self.assertEqual(rows, {ids[0]: "approved", ids[1]: "stale"})
            self.assertEqual(snapshot["decision"], "allow_similar")


if __name__ == "__main__":
    unittest.main()
