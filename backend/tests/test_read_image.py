import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from mcp.types import ImageContent

from gemini_bridge.control_store import KEYS
from gemini_bridge.files import MAX_IMAGE_BYTES, add_file_tools, image_result
from gemini_bridge.permission_engine import Permissions, ProtectedMCP
from gemini_bridge.plugins import PluginContext
from gemini_bridge.project_registry import Projects

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jDrsAAAAASUVORK5CYII=")


class Owner:
    issuer = "https://demo.example.invalid"

    def connections(self):
        return {"fixture-link": "Fixture"}


class ReadImageTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.project = root / "project"
        self.project.mkdir()
        state = root / "state"
        state.mkdir()
        outside = root / "unregistered.png"
        outside.write_bytes(PNG)
        (self.project / "escape.png").symlink_to(outside)
        (self.project / "ok.png").write_bytes(PNG)
        (self.project / "fake.png").write_text("not an image")
        registry = {"default": "demo", "projects": {
            "demo": {"root": str(self.project), "instructions": [], "tasks": {}},
        }}
        config = state / "projects.json"
        config.write_text(json.dumps(registry))
        projects = Projects(config, root, state)
        mcp = ProtectedMCP("image fixture")
        add_file_tools(mcp, root, state, projects=projects)
        auth = Owner()
        self.engine = Permissions(mcp, projects, auth, state / "control.sqlite3",
                                  PluginContext(mcp, projects, state, auth))
        policy = dict.fromkeys(KEYS, "deny")
        policy.update(connectionId="fixture-link", read="allow", tasks={}, plugins={})
        self.engine.store.save("demo", policy, 0, registry["projects"], set())

    async def test_project_png_is_a_native_image_block(self):
        result = await self.engine.call("fixture-link", "read_image", {"path": "ok.png"})
        meta, image = result.content
        self.assertEqual(json.loads(meta.text)["bytes"], len(PNG))
        self.assertIsInstance(image, ImageContent)
        self.assertEqual(image.mimeType, "image/png")
        self.assertEqual(base64.b64decode(image.data), PNG)

    async def test_outside_project_and_symlink_are_denied(self):
        for path in ("escape.png", str(self.project.parent / "unregistered.png")):
            with self.subTest(path=path), self.assertRaises(PermissionError):
                await self.engine.call("fixture-link", "read_image", {"path": path})

    async def test_extension_spoof_and_size_limits(self):
        with self.assertRaisesRegex(Exception, "Expected a PNG"):
            await self.engine.call("fixture-link", "read_image", {"path": "fake.png"})
        with self.assertRaisesRegex(Exception, "byte limit"):
            await self.engine.call("fixture-link", "read_image", {"path": "ok.png", "max_bytes": 1})
        large = self.project / "large.png"
        with large.open("wb") as stream:
            stream.write(PNG)
            stream.truncate(MAX_IMAGE_BYTES + 1)
        with self.assertRaisesRegex(ValueError, "byte limit"):
            image_result(large, MAX_IMAGE_BYTES)


if __name__ == "__main__":
    unittest.main()
