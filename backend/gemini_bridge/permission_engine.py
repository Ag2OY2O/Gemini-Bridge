"""MCP authorization and single-use execution. Owner decisions are local Native Messaging only."""

import asyncio
import contextlib
import contextvars
import json
import logging
import time
from pathlib import Path

from mcp import types
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.fastmcp import FastMCP

from .control_store import Problem, Store
from .files import before_publish, path_bindings
from .permission_scope import Resolver, Scope, file_stamp, preview

active_call = contextvars.ContextVar("bridge_authorized_call")
logger = logging.getLogger(__name__)
executing_job = contextvars.ContextVar("bridge_executing_job", default=None)
secret_url_subject = contextvars.ContextVar("bridge_secret_url_subject", default=None)


class ProtectedMCP(FastMCP):
    async def list_tools(self):
        tools = await super().list_tools()
        receipt = {
            "type": "object",
            "required": ["id", "status", "next"],
            "properties": {
                "id": {"type": "string"},
                "status": {"const": "pending"},
                "next": {"type": "string"},
            },
        }
        for tool in tools:
            if tool.outputSchema and tool.name not in ("approval_status", "cancel_approval"):
                tool.outputSchema = {"type": "object", "anyOf": [tool.outputSchema, receipt]}
        return tools

    async def call_tool(self, name, arguments):
        token = get_access_token()
        subject = token.subject if token else secret_url_subject.get()
        if not subject:
            raise PermissionError("An authenticated connection is required.")
        if name == "run_command" and (cancellation := getattr(self, "command_cancellation", None)):
            request_id = self._mcp_server.request_context.request_id
            return await cancellation.track(
                subject, request_id, lambda: self.permissions.call(subject, name, arguments)
            )
        return await self.permissions.call(subject, name, arguments)


class Permissions:
    def __init__(self, mcp, projects, auth, path, plugins):
        self.mcp, self.projects, self.auth = mcp, projects, auth
        self.instance = auth.issuer
        self.store = Store(path)
        self.plugins = plugins
        self.resolver = Resolver(projects, self.store, plugins.tools)
        auth.ticket_binding = self.ticket_binding
        mcp.permissions = self
        self.local_jobs = {}
        self.background_jobs = set()
        self.links = None
        self.sync_links()
        self.store.register_catalog(self.instance, dict(projects.config, plugins=plugins.metadata, capabilities=plugins.capabilities), self.links)

        @mcp.tool(annotations=types.ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False))
        def approval_status(id: str) -> dict:
            """Query your one-time request by ID. A succeeded request includes its result."""
            raise RuntimeError("Requires an authenticated connection.")

        @mcp.tool()
        def cancel_approval(id: str) -> dict:
            """Cancel your pending request before the owner decides it."""
            raise RuntimeError("Requires an authenticated connection.")

    @staticmethod
    def current_call():
        return active_call.get()

    def sync_links(self):
        links = self.auth.connections()
        if links != self.links:
            self.store.sync_links(self.instance, links)
            self.links = links

    def identity(self, cid):
        self.sync_links()
        if cid not in self.links:
            raise PermissionError("Connection expired or revoked. Reconnect Gemini Bridge.")

    def power_grant(self):
        cid, scope, revision = active_call.get()

        def still_allowed():
            if cid not in self.auth.connections():
                return False
            with self.store.tx() as db:
                current, policy = self.store.policy(db, cid, scope.project)
            return revision == current and scope.mode(policy) != "deny"

        return (cid, scope.project), still_allowed

    def target_allowed(self, path, scope):
        return str(path) in scope.targets or self.plugins.allows_download(Path(path), scope.permissions)

    def ticket_binding(self, path):
        cid, scope, revision = active_call.get()
        if not self.target_allowed(path, scope):
            raise PermissionError("Transfer target changed.")
        return {
            "cid": cid,
            "project": scope.project,
            "rights": scope.permissions,
            "revision": revision,
            "stamp": file_stamp(Path(path)),
        }

    def verify_ticket(self, info):
        b = info.get("binding")
        if not b or b["cid"] not in self.auth.connections():
            raise PermissionError("Transfer grant expired.")
        with self.store.tx() as db:
            revision, policy = self.store.policy(db, b["cid"], b["project"])
        path = Path(info["path"])
        generated = self.plugins.allows_download(path, b["rights"])
        if not generated and self.resolver.owner(path) != b["project"]:
            raise PermissionError("Transfer project changed.")
        if (
            path.resolve() != path
            or file_stamp(path) != b["stamp"]
            or revision != b["revision"]
            or Scope(b["project"], b["rights"], [], "").mode(policy) == "deny"
        ):
            raise PermissionError("Transfer target or permission changed.")

    async def call(self, cid, name, arguments):
        with self.projects.snapshot():
            return await self._snapshot_call(cid, name, arguments)

    async def _snapshot_call(self, cid, name, arguments):
        self.identity(cid)
        tool = self.mcp._tool_manager.get_tool(name)
        if not tool:
            raise ValueError("Unknown tool.")
        metadata = tool.fn_metadata
        a = metadata.arg_model.model_validate(metadata.pre_parse_json(arguments)).model_dump(
            mode="json", by_alias=True
        )
        if name == "approval_status":
            return self.status(cid, a["id"])
        if name == "cancel_approval":
            row = self.store.decide(a["id"], "cancel", cid)
            return {"id": row["id"], "status": row["status"]}
        try:
            scope = self.resolver.resolve(cid, name, a)
        except (OSError, ValueError) as exc:
            with self.store.tx() as db:
                self.store.event(
                    db,
                    None,
                    cid,
                    a.get("project"),
                    name,
                    "denied",
                    "操作的范围或参数未通过检查。",
                    str(exc)[:800],
                )
            raise
        with self.store.tx() as db:
            revision, policy = self.store.policy(db, cid, scope.project)
            mode = scope.mode(policy)
            if mode == "deny":
                self.store.event(db, None, cid, scope.project, name, "denied", scope.summary())
        if mode == "deny":
            raise PermissionError("Connection lacks permission for this project action.")
        if mode == "ask":
            if len(json.dumps(a)) > 4 * 1024 * 1024:
                raise ValueError("Operation is too large for the approval queue; use a transfer link.")
            signature, diff = await asyncio.to_thread(preview, name, a, scope)
            with self.store.tx() as db:
                if self.store.policy(db, cid, scope.project)[0] != revision:
                    raise PermissionError("Policy changed. Submit a fresh request.")
                aid = self.store.enqueue(
                    db,
                    self.instance,
                    cid,
                    scope.project,
                    name,
                    scope.targets,
                    scope.impact,
                    diff,
                    a,
                    {"signature": signature, "permissions": scope.permissions},
                    revision,
                )
            receipt = {"id": aid, "status": "pending", "next": "Call approval_status with this id."}
            return types.CallToolResult(
                content=[types.TextContent(type="text", text=json.dumps(receipt))],
                structuredContent=receipt,
            )
        try:
            result = await self.execute(cid, name, a, scope, revision)
        except Exception as exc:
            with self.store.tx() as db:
                self.store.event(db, None, cid, scope.project, name, "failed", str(exc)[:800])
            raise
        with self.store.tx() as db:
            state, log = self.describe(result)
            self.store.event(db, None, cid, scope.project, name, state, scope.summary(), log)
        return result

    @staticmethod
    def describe(result):
        data = result.structuredContent or {}
        # Log task output on explicit status reads. Never persist bearer download URLs in the activity feed.
        state = data.get("state")
        if state in ("running", "pending", "failed", "cancelled", "timed_out", "interrupted"):
            status = state
        else:
            status = (
                "failed"
                if data.get("exit_code") not in (None, 0) or data.get("timed_out")
                else "succeeded"
            )
        log = data.get("log_tail") or data.get("stderr") or data.get("stdout")
        if not log:
            log = data.get("result") if isinstance(data.get("result"), str) else None
        return status, log[-1600:] if isinstance(log, str) else None

    def bind_job(self, stop, state):
        call_id, approval_id, cid = executing_job.get()
        self.store.bind_local_job(self.instance, call_id, approval_id, cid)
        self.local_jobs[call_id] = (stop, state)

    async def monitor_jobs(self):
        while True:
            if self.local_jobs:
                try:
                    requested = self.store.requested_stops(self.instance)
                    for call_id, (stop, state) in list(self.local_jobs.items()):
                        if call_id in requested and state() == "running":
                            await stop()
                        status = state()
                        if status != "running" and call_id in self.background_jobs:
                            self.background_jobs.remove(call_id)
                            self.store.finish_tool_call(self.instance, call_id, status, background=True)
                            self.local_jobs.pop(call_id)
                except Exception:
                    logger.exception("Could not update local job state")
            await asyncio.sleep(.12)

    async def execute(self, cid, name, args, scope, revision, signature=(), approval_id=None):
        token = path_bindings.set({})
        try:
            return await self._execute_bound(cid, name, args, scope, revision, signature, approval_id)
        finally:
            path_bindings.reset(token)

    async def _execute_bound(self, cid, name, args, scope, revision, signature, approval_id):
        tool = self.mcp._tool_manager.get_tool(name)
        current = self.resolver.resolve(cid, name, args)
        if current != scope:
            raise PermissionError("Operation target changed.")
        with self.store.tx() as db:
            rev, policy = self.store.policy(db, cid, scope.project)
            if rev != revision or scope.mode(policy) == "deny":
                raise PermissionError("Project permissions changed.")
            call_id = self.store.start_tool_call(db, self.instance, scope.project, name)

        token = executing_job.set((call_id, approval_id, cid))
        status = "failed"
        try:
            result = await self._invoke_tool(tool, cid, name, args, scope, revision, signature)
            status, _ = self.describe(result)
            if call_id in self.local_jobs:
                status = self.local_jobs[call_id][1]()
            return result
        except asyncio.CancelledError:
            status = "interrupted"
            raise
        finally:
            executing_job.reset(token)
            # A background job outlives the MCP response. Keep the same ID until exit.
            if status == "running" and call_id in self.local_jobs:
                self.background_jobs.add(call_id)
            else:
                self.local_jobs.pop(call_id, None)
                self.store.finish_tool_call(self.instance, call_id, status)

    async def _invoke_tool(self, tool, cid, name, args, scope, revision, signature):
        stamps = {path: stamp for path, stamp, *_ in signature}

        def validate_publish(path):
            if (
                not self.target_allowed(path, scope)
                or path.resolve() != path
                or (str(path) in stamps and file_stamp(path) != stamps[str(path)])
            ):
                raise PermissionError("File changed during execution.")
            if cid not in self.auth.connections():
                raise PermissionError("Connection revoked.")
            with self.store.tx() as db:
                if self.store.policy(db, cid, scope.project)[0] != revision:
                    raise PermissionError("Permission changed during execution.")

        context = active_call.set((cid, scope, revision))
        plugin_tool = self.plugins.tools.get(name)
        publishes = name in {"apply_patch", "write_file"} or (
            plugin_tool and plugin_tool.protects_publish
        )
        publish_token = before_publish.set(validate_publish if publishes else None)
        try:
            raw = await tool.run(args)
        finally:
            before_publish.reset(publish_token)
            active_call.reset(context)
        if name == "file_access_scope":
            with self.store.tx() as db:
                raw["registered_projects"] = [
                    p
                    for p in self.projects.config["projects"]
                    if self.store.policy(db, cid, p)[1].get("read", "deny") != "deny"
                ]
        if name == "run_task":
            self.remember_handle(raw["job_id"], "task", cid, scope)
        if plugin_tool and plugin_tool.on_result:
            plugin_tool.on_result(self, cid, name, scope, raw)
        converted = tool.fn_metadata.convert_result(raw)
        blocks, data = converted if isinstance(converted, tuple) else (converted, None)
        return types.CallToolResult(content=blocks, structuredContent=data)

    def remember_handle(self, key, kind, cid, scope):
        with self.store.tx() as db:
            db.execute(
                "INSERT INTO handles VALUES (?,?,?,?,?,?)",
                (key, kind, cid, scope.project, scope.permissions[0], scope.targets[0]),
            )

    def status(self, cid, aid):
        with self.store.tx() as db:
            self.store.expire(db)
            row = db.execute("SELECT * FROM approvals WHERE id=? AND cid=?", (aid, cid)).fetchone()
            if not row:
                raise Problem("not_found", "Unknown approval.")
            reply = {"id": aid, "status": "running" if row["status"] == "approved" else row["status"]}
            if row["result"] and self.store.policy(db, cid, row["project"])[0] == row["revision"]:
                original = types.CallToolResult.model_validate_json(row["result"])
                reply["result"] = original.structuredContent
                receipt = types.TextContent(type="text", text=json.dumps(reply, ensure_ascii=False))
                return types.CallToolResult(
                    content=[receipt, *original.content], structuredContent=reply
                )
            return reply

    async def run_approved(self, row):
        with self.projects.snapshot():
            return await self._snapshot_run_approved(row)

    async def _snapshot_run_approved(self, row):
        aid, cid, name = row["id"], row["cid"], row["action"]
        try:
            self.identity(cid)
            args = json.loads(row["args"])
            scope = self.resolver.resolve(cid, name, args)
            signature, _ = await asyncio.to_thread(preview, name, args, scope)
            with self.store.tx() as db:
                self.store.expire(db)
                latest = db.execute("SELECT * FROM approvals WHERE id=?", (aid,)).fetchone()
                if latest["status"] != "approved":
                    return
                rev, policy = self.store.policy(db, cid, scope.project)
                snapshot = json.loads(latest["snapshot"])
                # Legacy rows stored only the file fingerprint and support single approval.
                expected_mode = "ask"
                if isinstance(snapshot, dict):
                    if snapshot.get("decision") in ("allow_all", "allow_similar"):
                        expected_mode = "allow"
                    expected_permissions = tuple(snapshot["permissions"])
                    expected_signature = snapshot["signature"]
                else:
                    expected_permissions = scope.permissions
                    expected_signature = snapshot
                if (
                    scope.project != row["project"]
                    or scope.permissions != expected_permissions
                    or scope.mode(policy) != expected_mode
                    or rev != latest["revision"]
                    or scope.targets != json.loads(row["targets"])
                    or signature != expected_signature
                    or scope.impact != row["impact"]
                ):
                    self.store.finish(db, row, "stale", "目标或权限已变化，须重新请求。")
                    return
                db.execute("UPDATE approvals SET status='running' WHERE id=?", (aid,))
            self.identity(cid)
            result = await self.execute(cid, name, args, scope, rev, signature, aid)
        except Exception as exc:
            with self.store.tx() as db:
                state = db.execute("SELECT status FROM approvals WHERE id=?", (aid,)).fetchone()[0]
                if state in ("running", "approved"):
                    self.store.finish(
                        db, row, "failed" if state == "running" else "stale", str(exc)[:800]
                    )
            return
        state, log = self.describe(result)
        with self.store.tx() as db:
            status = state if state in ("failed", "interrupted") else "succeeded"
            self.store.finish(
                db, row, status, scope.summary() + " · " + state, result.model_dump_json(), log
            )

    async def worker(self):
        with self.store.tx() as db:
            for r in db.execute(
                "SELECT * FROM approvals WHERE instance=? AND status='running'", (self.instance,)
            ).fetchall():
                self.store.finish(db, r, "failed", "服务在执行中断开，结果未知。")
        next_cleanup = next_sync = 0
        while True:
            try:
                if time.time() >= next_sync:
                    self.sync_links()
                    next_sync = time.time() + 5
                with self.store.tx() as db:
                    self.store.expire(db)
                    if time.time() >= next_cleanup:
                        cutoff = time.time() - 86400 * 7
                        db.execute(
                            "DELETE FROM approvals WHERE created<? AND status NOT IN ('approved','pending','running')",
                            (cutoff,),
                        )
                        db.execute("DELETE FROM activity WHERE created<?", (cutoff,))
                        next_cleanup = time.time() + 3600
                    row = db.execute(
                        "SELECT * FROM approvals WHERE instance=? AND status='approved' ORDER BY created LIMIT 1",
                        (self.instance,),
                    ).fetchone()
                if row:
                    await self.run_approved(row)
                    continue
            except Exception:
                logger.exception("Local approval worker failed")
            await asyncio.sleep(0.3)

    def attach(self, app):
        if cancellation := getattr(self.mcp, "command_cancellation", None):
            cancellation.install(app, self.mcp.settings.streamable_http_path)
        original = app.router.lifespan_context

        @contextlib.asynccontextmanager
        async def lifespan(app):
            async with original(app) as state:
                monitor = asyncio.create_task(self.monitor_jobs())
                worker = asyncio.create_task(self.worker())
                try:
                    yield state
                finally:
                    monitor.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await monitor
                    worker.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await worker

        app.router.lifespan_context = lifespan
