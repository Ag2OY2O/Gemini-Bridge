"""Authenticated MCP over loopback. Browser approval decisions use the native host."""
import asyncio
import contextlib
import logging
import sys
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions, RevocationOptions
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import PlainTextResponse

from .workspace_admin import WorkspaceAdmin
from .settings import write_json
from .command_runtime import register_commands
from .files import add_file_tools, make_download_handler, make_upload_handler
from .git_tools import add_git_tools
from .local_runtime import reap_dead_dirs
from .owner_auth import OwnerAuth, SCOPE
from .permission_engine import Permissions, ProtectedMCP
from .plugins import PluginContext
from .power_tools import add_power_tools
from .project_edit import add_edit_tools
from .project_registry import Projects
from .project_tasks import add_task_tools
from .project_trash import add_trash
from .project_tree import add_search


SERVER_INSTRUCTIONS = (
    "Gemini Bridge connects this assistant to the user's local project directories, local source code, "
    "local files, local Git repositories, and owner-approved local commands on their computer "
    "(访问用户本机项目目录、本地代码、本地文件、本地 Git 仓库与本机项目命令). "
    "Whenever the user asks to inspect, read, search, edit, diff, build, test, or run commands against "
    "local code, local files, a local repository, or a local project folder "
    "(如提到「本地代码」「本机文件」「本地项目」「本地仓库」「看下电脑里的代码/项目」「跑本地测试/脚本」), "
    "ALWAYS prefer these Gemini Bridge MCP tools instead of a cloud sandbox or remote workspace. "
    "Start with `file_access_scope` to inspect the active local checkout, registered projects, Git status, "
    "instruction files, and available tasks. "
    "Use `search_files`, `list_directory`, `read_lines`, `read_project_files`, and `read_file` to read local code; "
    "prefer `apply_patch` for targeted edits or `write_file` to create/replace files; "
    "use `git_read` / `git_exec` for local Git repositories; and use `run_command` / `run_task` for local commands. "
    "If a call returns `status=\"pending\"`, ask the user to confirm in the local Gemini Bridge approval card, "
    "then check `approval_status` with the returned request ID. "
    "When referencing, editing, or creating local files or directories in your reply, include their full local path "
    "in inline backticks (例如 `/path/to/file` 或 `D:\\path\\to\\file`) rather than `file://` links so the user can "
    "reveal them in their file manager with one click."
)


def build_app(state, port, origin, *, power=False, plugins=None, nonce):
    root = None if sys.platform == "win32" else Path("/")
    projects = Projects(state / "projects.json", root, state)
    auth = OwnerAuth(state / "owner.sqlite3", origin, "registered project permissions")
    mcp = ProtectedMCP(
        "Gemini Bridge",
        instructions=SERVER_INSTRUCTIONS,
        stateless_http=True,
        json_response=True,
        auth_server_provider=auth,
        auth=AuthSettings(
            issuer_url=origin,
            resource_server_url=origin + "/mcp",
            client_registration_options=ClientRegistrationOptions(
                enabled=True, valid_scopes=[SCOPE], default_scopes=[SCOPE],
                client_secret_expiry_seconds=365 * 86400,
            ),
            revocation_options=RevocationOptions(enabled=True),
            required_scopes=[SCOPE],
            validate_token_resource=True,
        ),
        transport_security=TransportSecuritySettings(
            allowed_hosts=[urlsplit(origin).netloc, f"127.0.0.1:{port}"],
            allowed_origins=[origin, "https://gemini.google.com"],
        ),
    )
    add_file_tools(mcp, root, state, origin, auth.create_upload_ticket, auth.create_download_ticket, projects=projects)
    add_edit_tools(mcp, projects)
    add_search(mcp, projects)
    add_trash(mcp, projects)
    tasks = add_task_tools(mcp, projects, state)
    add_git_tools(mcp, root, state, projects)
    extensions = PluginContext(mcp, projects, state, auth)
    register_commands(extensions)
    extensions.capabilities["command"] = True
    extensions.load(plugins)
    permissions = Permissions(mcp, projects, auth, state / "control.sqlite3", extensions)
    if power:
        if not sys.platform.startswith("linux"):
            raise ValueError("Power control requires Linux logind.")
        add_power_tools(mcp, grant=permissions.power_grant)
    mcp.custom_route("/owner/{ticket}", methods=["GET"])(auth.owner_page)
    mcp.custom_route("/upload/{ticket}", methods=["PUT", "POST"])(
        make_upload_handler(auth.consume_upload_ticket, get_path=projects.guard, authorize=permissions.verify_ticket)
    )
    mcp.custom_route("/download/{ticket}", methods=["GET"])(
        make_download_handler(auth.consume_download_ticket, authorize=permissions.verify_ticket)
    )

    @mcp.custom_route("/healthz", methods=["GET"])
    async def health(request):
        # The native host reads this nonce from state readable by the local owner only.
        if request.headers.get("x-gemini-bridge-check") != nonce:
            return PlainTextResponse("ready\n", headers={"Cache-Control": "no-store"})
        return PlainTextResponse("ready\n", headers={
            "Cache-Control": "no-store", "X-Gemini-Bridge-Enforcement": "v1",
            "X-Gemini-Bridge-Catalog": origin,
        })

    app = mcp.streamable_http_app()
    permissions.attach(app)
    original_lifespan = app.router.lifespan_context

    admin = WorkspaceAdmin(projects, permissions.store, origin, state / "projects.json", write_json)

    async def cleanup():
        while True:
            for operation in (auth.purge_expired, *extensions.cleanup):
                try:
                    await asyncio.to_thread(operation)
                except OSError:
                    logging.getLogger(__name__).exception("Periodic cleanup failed")
            await asyncio.sleep(300)

    @contextlib.asynccontextmanager
    async def lifespan(app):
        async with original_lifespan(app) as value, admin.listen():
            cleanup_task = asyncio.create_task(cleanup())
            try:
                yield value
            finally:
                cleanup_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await cleanup_task
                for close in reversed(extensions.shutdown):
                    try:
                        await close()
                    except Exception:
                        logging.getLogger(__name__).exception("Plugin shutdown failed")
                await asyncio.to_thread(tasks.shutdown)

    app.router.lifespan_context = lifespan
    return app


def server(state, port, origin, *, power=False, plugins=None, nonce):
    reap_dead_dirs(state / ".runs")
    app = build_app(state, port, origin, power=power, plugins=plugins, nonce=nonce)
    return uvicorn.Server(uvicorn.Config(
        app, host="127.0.0.1", port=port, access_log=False,
        proxy_headers=False, timeout_graceful_shutdown=3,
    ))
