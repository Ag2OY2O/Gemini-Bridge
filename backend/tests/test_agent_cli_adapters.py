import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from gemini_bridge.agent_cli_adapters import approval_notice, match_dispatch, prepare_dispatch, reply_session


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.store = Mock()
        self.store.issue_reply.return_value = "c0de1234"
        self.session = reply_session.set("private-test-token")
        self.addCleanup(reply_session.reset, self.session)

    def prepare(self, cmd, **options):
        return prepare_dispatch(self.store, "demo", cmd, ["gemini-bridge", "reply"], {}, **options)

    @unittest.skipIf(os.name == "nt", "Exercises the actual POSIX shell")
    def test_queue_preserves_arguments_and_only_extends_the_prompt(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp) / "codex"
            fake.write_text('#!/usr/bin/env python3\nimport json,sys\nprint(json.dumps(sys.argv[1:]))\n')
            fake.chmod(0o755)
            original = """codex queue --message '看 a,b 与 $HOME' --resume --thread "线程 A" """
            command, extra = self.prepare(original)
            args = json.loads(subprocess.check_output(["/bin/sh", "-c", command], text=True,
                              env={**os.environ, **extra, "PATH": tmp + os.pathsep + os.environ["PATH"]}))
            self.assertEqual(args[:2], ["queue", "--message"])
            self.assertTrue(args[2].startswith("看 a,b 与 $HOME\n\n"))
            self.assertIn("gemini-bridge reply c0de1234", args[2])
            self.assertEqual(args[3:], ["--resume", "--thread", "线程 A"])
            self.assertEqual(extra, {"GEMINI_BRIDGE_REPLY_ID": "c0de1234"})
            self.assertNotIn("private-test-token", command + str(extra))
            self.store.issue_reply.assert_called_once_with("demo", "private-test-token", "codex")

    def test_complex_shell_is_byte_for_byte_unchanged(self):
        for cmd in ("codex", "codex queue --thread a --message \"$PROMPT\"",
                    "codex queue --message 'x' --thread b | cat",
                    "codex queue --thread a --message x # caller comment",
                    "codex queue --thread a --message x --message y",
                    "codex queue --thread a --message foo\\ bar",
                    "codex queue --thread a --message x\nnext",
                    "codex queue --thread a --message \"$(cat <<'EOF'\ntext\nEOF\n)\"",
                    "claude hello", "cd demo && codex queue --thread a --message x"):
            with self.subTest(cmd=cmd):
                self.assertEqual(self.prepare(cmd), (cmd, {"GEMINI_BRIDGE_REPLY_ID": "c0de1234"}))
                self.assertNotIn("codex", approval_notice(cmd))

    def test_powershell_literals_and_splat_fallback(self):
        self.assertIsNone(match_dispatch("codex queue --message @args --thread t", windows=True))
        self.assertIsNone(match_dispatch("codex queue --message \"say `" + '"hi`"' + '\" --thread t', windows=True))
        command, _ = self.prepare("codex queue --message '测试' --thread t", windows=True)
        self.assertIn("c0de1234", command)

    def test_unticketed_execution_does_not_mint_or_modify(self):
        token = reply_session.set(None)
        try:
            cmd = "codex queue --thread t --message test"
            self.assertEqual(self.prepare(cmd), (cmd, {}))
            self.store.issue_reply.assert_not_called()
        finally:
            reply_session.reset(token)
