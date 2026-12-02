"""Owner command line for local project registration and service startup."""
import argparse
import contextlib
import json
import os
import re
import secrets
import queue
import shutil
import signal
import socket
import subprocess
import sys
import threading
from pathlib import Path

from . import __version__
from .settings import port_number, read_json, state_dir, state_lock, validate_origin, write_json

EMPTY = {"default": None, "projects": {}}
NAME = re.compile(r"[a-zA-Z0-9_-]{1,64}")
TUNNEL_URL = re.compile(rb"https://[a-z0-9-]+\.trycloudflare\.com")


def config(directory):
    return read_json(directory / "projects.json", EMPTY)


def init(directory):
    path = directory / "projects.json"
    if not path.exists():
        write_json(path, EMPTY)
    print(directory)


def registered_tasks(path):
    entries = json.loads(path.read_text(encoding="utf-8")) if path else {}
    if not isinstance(entries, dict):
        raise ValueError("The task file must contain an object keyed by task name.")
    for name, task in entries.items():
        if not NAME.fullmatch(name) or not isinstance(task, dict) or set(task) - {"argv", "timeout", "artifacts"}:
            raise ValueError(f"Invalid task configuration for {name!r}.")
        argv = task.get("argv")
        if not isinstance(argv, list) or not argv or any(not isinstance(arg, str) or "\0" in arg for arg in argv):
            raise ValueError(f"{name!r} requires a non-empty argv string array.")
        timeout = task.setdefault("timeout", 120)
        artifact_name = task.setdefault("artifacts", "outputs/{tag}")
        if not isinstance(artifact_name, str):
            raise ValueError(f"{name!r} requires a project-relative artifact path.")
        artifacts = Path(artifact_name)
        if type(timeout) is not int or not 1 <= timeout <= 3600 or artifacts.is_absolute() or ".." in artifacts.parts:
            raise ValueError(f"{name!r} requires a 1–3600 second timeout and a project-relative artifact path.")
    return entries


def edit_projects(directory, args):
    from .files import build_path_guard

    registry = config(directory)
    projects = registry["projects"]
    if args.command == "add":
        guard, protected = build_path_guard(None if os.name == "nt" else Path("/"), directory)
        if os.name == "nt":
            from .platform_files import validate_windows_path
            validate_windows_path(args.path)
        root = guard(str(args.path.expanduser().absolute()))
        if (root == Path(root.anchor) or not root.is_dir() or Path.home().is_relative_to(root)
            or any(path.is_relative_to(root) for path in protected)):
            raise ValueError("Register a specific project directory outside protected paths.")
        name = args.name or re.sub(r"[^a-zA-Z0-9_-]+", "-", root.name).strip("-") or "project"
        if not NAME.fullmatch(name):
            raise ValueError("Project IDs use 1–64 letters, digits, hyphens, or underscores.")
        if name in projects and not args.replace:
            raise ValueError(f"{name!r} is already registered. Pass --replace to update it.")
        for other, spec in projects.items():
            other_root = Path(spec["root"])
            if other != name and (root.is_relative_to(other_root) or other_root.is_relative_to(root)):
                raise ValueError(f"Project would overlap with {other!r}.")
        projects[name] = {
            "root": str(root), "instructions": [], "tasks": registered_tasks(args.tasks_file),
        }
        if args.default or registry["default"] is None:
            registry["default"] = name
    else:
        name = args.name
        if name not in projects:
            raise ValueError(f"Unknown project {name!r}.")
        del projects[name]
        if registry["default"] == name:
            registry["default"] = next(iter(projects), None)
    write_json(directory / "projects.json", registry)
    print(name)


@contextlib.contextmanager
def quick_tunnel(port):
    executable = shutil.which("cloudflared")
    if executable is None:
        raise ValueError("Install cloudflared and put it on PATH to use a Quick Tunnel.")
    with subprocess.Popen(
        [executable, "tunnel", "--no-autoupdate", "--config", os.devnull,
         "--url", f"http://127.0.0.1:{port}"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    ) as proc:
        try:
            result = queue.Queue(maxsize=1)
            def drain():
                tail = b""
                reported = False
                while chunk := proc.stdout.read1(4096):
                    if not reported:
                        tail = (tail + chunk)[-16384:]
                        match = TUNNEL_URL.search(tail)
                        if match:
                            result.put((match.group().decode(), None))
                            reported = True
                if not reported:
                    result.put((None, tail[-500:].decode(errors="replace")))

            threading.Thread(target=drain, daemon=True).start()
            try:
                url, error = result.get(timeout=45)
            except queue.Empty:
                raise ValueError("Timed out waiting for the Quick Tunnel URL.") from None
            if error is not None:
                raise ValueError("cloudflared did not provide a Quick Tunnel URL. " + error)
            yield url, proc
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def run(directory, args):
    from .service import server

    port = port_number(args.port)
    with state_lock(directory), socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        if not (directory / "projects.json").exists():
            init(directory)
        option = socket.SO_EXCLUSIVEADDRUSE if os.name == "nt" else socket.SO_REUSEADDR
        listener.setsockopt(socket.SOL_SOCKET, option, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen(128)
        tunnel = quick_tunnel(port) if args.command == "tunnel" else contextlib.nullcontext((
            validate_origin(args.origin or os.environ.get("GEMINI_BRIDGE_ORIGIN"), port), None,
        ))
        with tunnel as (origin, cloudflared):
            nonce = secrets.token_urlsafe(24)
            service = server(directory, port, origin, power=args.enable_power,
                             plugins=[] if args.no_plugins else args.plugin, nonce=nonce)
            runtime = directory / "runtime.json"
            write_json(runtime, {"port": port, "origin": origin, "nonce": nonce})
            if cloudflared:
                def watch():
                    cloudflared.wait()
                    service.should_exit = True

                threading.Thread(target=watch, daemon=True).start()
            try:
                print(f"MCP endpoint: {origin}/mcp", flush=True)
                service.run(sockets=[listener])
            finally:
                runtime.unlink(missing_ok=True)


def approve(directory, ticket):
    from .owner_auth import OwnerAuth

    runtime = read_json(directory / "runtime.json", {})
    if not runtime:
        raise ValueError("Start the service and open the connector approval page first.")
    auth = OwnerAuth(directory / "owner.sqlite3", runtime["origin"], "registered project permissions")
    if not auth.approve(ticket):
        raise ValueError("Invalid or expired owner approval code.")
    print("Approved. Return to the browser and select Continue.")


def terminate(_signal, _frame):
    # Uvicorn re-delivers handled signals after ASGI shutdown. Unwind the
    # outer lock, runtime metadata and tunnel cleanup on SIGTERM too.
    raise KeyboardInterrupt


def main(argv=None):
    parser = argparse.ArgumentParser(prog="gemini-bridge")
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="Initialize local state")
    add = commands.add_parser("add", help="Register a trusted project directory")
    add.add_argument("path", type=Path)
    add.add_argument("--name")
    add.add_argument("--default", action="store_true")
    add.add_argument("--replace", action="store_true")
    add.add_argument("--tasks-file", type=Path)
    commands.add_parser("remove", help="Unregister a project").add_argument("name")
    commands.add_parser("projects", help="List registered projects")
    commands.add_parser("approve", help="Approve the OAuth link code shown in your browser").add_argument("code")
    install = commands.add_parser("install-host", help="Register the user-level browser native host")
    install.add_argument("--chrome-id", action="append", default=[], help="Chromium extension ID; repeat for multiple IDs")
    for name in ("serve", "tunnel"):
        serve = commands.add_parser(name, help="Serve MCP locally" if name == "serve" else "Serve MCP with a temporary HTTPS URL")
        serve.add_argument("--port", type=int)
        selected = serve.add_mutually_exclusive_group()
        selected.add_argument("--no-plugins", action="store_true")
        selected.add_argument("--plugin", action="append", help="Enable only the named installed plugins")
        serve.add_argument("--enable-power", action="store_true", help="Enable the optional Linux logind tools")
        if name == "serve":
            serve.add_argument("--origin", help="Public HTTPS origin when using your own reverse proxy")
    argv = list(sys.argv[1:] if argv is None else argv)
    # Older installations issued 32-character base64url codes, including leading hyphens.
    if len(argv) == 2 and argv[0] == "approve" and re.fullmatch(r"-[A-Za-z0-9_-]{31}", argv[1]):
        argv.insert(1, "--")
    args = parser.parse_args(argv)
    directory = state_dir()
    os.umask(0o077)
    try:
        if args.command == "projects":
            print(json.dumps(config(directory), indent=2, ensure_ascii=False))
        elif args.command == "approve":
            approve(directory, args.code)
        elif args.command == "install-host":
            from .install_host import install as register

            register(directory, args.chrome_id)
        elif args.command in ("serve", "tunnel"):
            prior = signal.signal(signal.SIGTERM, terminate)
            try:
                run(directory, args)
            finally:
                signal.signal(signal.SIGTERM, prior)
        else:
            with state_lock(directory):
                if args.command == "init":
                    init(directory)
                else:
                    edit_projects(directory, args)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"gemini-bridge: {exc}\n")
    except KeyboardInterrupt:
        parser.exit(130)


if __name__ == "__main__":
    main()
