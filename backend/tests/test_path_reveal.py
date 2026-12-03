"""Owner-only reveal protocol, containment, and desktop dispatch."""
import asyncio
import io
import json
import os
from pathlib import Path, PureWindowsPath
import struct
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from gemini_bridge import native_host, path_reveal
from gemini_bridge.control_store import Store
from gemini_bridge.project_registry import Projects
from gemini_bridge.settings import write_json
from gemini_bridge.workspace_admin import WorkspaceAdmin


class RevealTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.workspace = self.root / "demo"
        self.workspace.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        self.file = self.workspace / "图 1,2.sh"
        self.file.write_text("content")
        self.outside = self.root / "outside.txt"
        self.outside.touch()
        config = {"projects":{"demo":{"root":str(self.workspace),"tasks":{},"instructions":[]}}, "default":"demo"}
        registry = self.state / "projects.json"
        write_json(registry, config)
        projects = Projects(registry, self.root, self.state)
        store = Store(self.state / "control.sqlite3")
        store.register_catalog("fixture", config, {})
        self.admin = WorkspaceAdmin(projects, store, "fixture", registry, write_json)
        await self.enterAsyncContext(self.admin.listen())

    async def frame(self, op, **kwargs):
        msg = json.dumps(dict(v=1, op=op, **kwargs)).encode()
        out = io.BytesIO()
        with patch.object(native_host, "health", return_value=("fixture", {})), patch.object(
                native_host, "state_dir", return_value=self.state):
            await asyncio.to_thread(native_host.serve_frames, io.BytesIO(struct.pack("=I",len(msg))+msg), out)
        packet = out.getvalue()
        self.assertEqual(struct.unpack("=I",packet[:4])[0], len(packet)-4)
        return json.loads(packet[4:])

    async def test_native_frames(self):
        with patch.object(native_host, "desktop_available", return_value=True), patch.object(
                native_host, "show_target", side_effect=lambda d: dict(d, revealed=True)) as show:
            self.assertTrue((await self.frame("dashboard.get"))["data"]["capabilities"]["pathReveal"])
            for value, params, kind, target in [
                (self.file.name, {}, "file", self.file), (str(self.file), {}, "file", self.file),
                (".", {"projectId":"demo"}, "directory", self.workspace),
            ]:
                result = await self.frame("path.reveal", path=value, **params)
                self.assertEqual(result["data"], {"path":str(target), "kind":kind, "revealed":True})
            show.reset_mock()
            for value, code in [("", "invalid_path"), ("a\x00b", "invalid_path"), ("http://x", "invalid_path"),
                                ("file:///etc", "invalid_path"), ("missing", "not_found"),
                                (str(self.outside), "outside_workspace"), (str(self.state), "invalid_path")]:
                self.assertEqual((await self.frame("path.reveal", path=value))["error"]["code"], code)
            if os.name != "nt":
                (self.workspace / "link").symlink_to(self.outside)
                os.mkfifo(self.workspace / "pipe")
                for value, code in [("link","outside_workspace"), ("pipe","invalid_path")]:
                    self.assertEqual((await self.frame("path.reveal", path=value))["error"]["code"], code)
            show.assert_not_called()
            self.admin.account_access = lambda: True
            self.assertTrue((await self.frame("path.reveal",path=str(self.outside)))["ok"])
            self.assertEqual((await self.frame("path.reveal",path=str(self.state)))["error"]["code"], "invalid_path")

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux desktop launcher")
    async def test_linux_fallback_opens_parent_only(self):
        with patch.dict(os.environ, DISPLAY=":fixture"), patch.object(path_reveal.shutil, "which",
                side_effect=lambda n: "/usr/bin/"+n), patch.object(path_reveal.subprocess, "run") as bus, patch.object(
                path_reveal.subprocess,"Popen") as launch:
            bus.return_value.returncode = 0
            self.assertTrue(path_reveal.show_target({"path":str(self.file),"kind":"file"})["revealed"])
            args = bus.call_args.args[0]
            self.assertIn("org.freedesktop.FileManager1.ShowItems",args)
            self.assertIn(self.file.as_uri(),args[-2])
            launch.assert_not_called()
            bus.return_value.returncode = 1
            path_reveal.show_target({"path":str(self.file),"kind":"file"})
            self.assertEqual(launch.call_args.args[0], ["/usr/bin/xdg-open", str(self.workspace)+"/."])
            path_reveal.show_target({"path":str(self.workspace),"kind":"directory"})
            self.assertIn("org.freedesktop.FileManager1.ShowFolders",bus.call_args.args[0])

    def test_windows_shell_handles_comma_paths_and_errors(self):
        class ComError(Exception):
            pass

        com = Mock()
        shell = Mock()
        dispatch = Mock()
        modules = {
            "pythoncom": com,
            "pywintypes": Mock(com_error=ComError, error=OSError),
            "win32com.client": Mock(Dispatch=dispatch),
            "win32com.shell": Mock(shell=shell),
        }
        with patch.dict(sys.modules, modules):
            for value in (r"D:\项目\只有,逗号.txt", r"D:\项目\成片 中文,第 3 版.txt"):
                target = PureWindowsPath(value)
                item = object()
                shell.SHILCreateFromPath.return_value = (item, 0)
                path_reveal.reveal_windows(target, "file")
                shell.SHILCreateFromPath.assert_called_with(value, 0)
                shell.SHOpenFolderAndSelectItems.assert_called_with(item, ())
            dispatch.assert_not_called()

            folder = r"D:\项目\目录,无空格"
            path_reveal.reveal_windows(PureWindowsPath(folder), "directory")
            dispatch.assert_called_once_with("Shell.Application")
            dispatch.return_value.Explore.assert_called_once_with(folder)

            shell.SHOpenFolderAndSelectItems.side_effect = ComError()
            with self.assertRaises(path_reveal.RevealError) as failure:
                path_reveal.reveal_windows(target, "file")
            self.assertEqual(failure.exception.code, "unavailable")
            self.assertEqual(com.CoInitializeEx.call_count, 4)
            self.assertEqual(com.CoUninitialize.call_count, 4)
