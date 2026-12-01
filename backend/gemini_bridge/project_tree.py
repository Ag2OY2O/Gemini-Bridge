import asyncio
import fnmatch
import os
import re
import stat
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, Literal

from mcp.types import ToolAnnotations
from pydantic import Field
from .project_registry import git


def checked_path(projects, checkout, value):
    given = checkout / value
    if ".." in given.parts or not given.is_relative_to(checkout):
        raise PermissionError("Path must be inside the selected checkout.")
    canonical = projects.path(checkout, str(given))
    if canonical != given:
        raise PermissionError("Symlinks are not allowed for this operation.")
    return canonical


@contextmanager
def regular_at(checkout, path):
    parts = path.relative_to(checkout).parts
    if not parts or any(s.casefold()==".git" for s in parts) or ".." in parts:
        raise PermissionError("Expected a project file, not a directory or Git metadata.")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open(checkout, flags)
    try:
        for component in parts[:-1]:
            nxt = os.open(component, flags, dir_fd=parent)
            os.close(parent)
            parent = nxt
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        with os.fdopen(fd, "rb") as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("Only regular files are supported.")
            yield stream, parent
    finally:
        os.close(parent)


def files_under(checkout, folder, ignored=False):
    if not folder.is_dir():
        raise ValueError("Search scope must be a directory.")
    if not ignored:
        rel = str(folder.relative_to(checkout))
        entries = git(checkout, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--",
                      ":(literal)" + rel if rel != "." else ".")
        for name in sorted(set(os.fsdecode(v) for v in entries.split(b"\0") if v)):
            yield checkout / name
    else:
        for base, dirs, names in os.walk(folder, followlinks=False):
            dirs[:] = sorted(d for d in dirs if d.casefold() != ".git" and not (Path(base)/d).is_symlink())
            for name in sorted(names):
                if name.casefold() != ".git":
                    yield Path(base) / name


def search(projects, project, worktree, mode, query, under, glob, case_sensitive, include_ignored, offset, limit):
    _, _, checkout = projects.select(project, worktree)
    folder = checked_path(projects, checkout, under)
    needle = query if case_sensitive else query.casefold()
    filt = glob if case_sensitive else glob.casefold()
    pattern = re.compile(re.escape(query), 0 if case_sensitive else re.IGNORECASE)
    skipped = 0
    def hits():
        nonlocal skipped
        for raw in files_under(checkout, folder, include_ignored):
            rel = str(raw.relative_to(checkout))
            name = rel if case_sensitive else rel.casefold()
            if not (fnmatch.fnmatchcase(name, filt) or fnmatch.fnmatchcase(name.rsplit("/",1)[-1], filt)):
                continue
            if mode == "name" and not (needle in name or fnmatch.fnmatchcase(name, needle)
                    or fnmatch.fnmatchcase(name.rsplit("/",1)[-1], needle)):
                continue
            try:
                path = checked_path(projects, checkout, raw)
                if not path.is_file():
                    continue
                if mode == "name":
                    yield {"path": rel}
                    continue
                with regular_at(checkout, path) as (stream, _):
                    if os.fstat(stream.fileno()).st_size > 4*1024*1024:
                        skipped += 1
                        continue
                    head = stream.read(8192)
                    if b"\x00" in head:
                        skipped += 1
                        continue
                    data = head + stream.read(4*1024*1024 + 1 - len(head))
                if len(data) > 4*1024*1024:
                    skipped += 1
                    continue
                for line_no, line in enumerate(data.decode("utf-8").splitlines(), 1):
                    if hit := pattern.search(line):
                        left = max(0, hit.start()-70)
                        yield {"path": rel, "line": line_no, "column": hit.start()+1, "excerpt": line[left:left+220]}
            except (OSError, UnicodeDecodeError):
                skipped += 1
    matches = []
    for i, hit in enumerate(hits()):
        if i >= offset:
            matches.append(hit)
            if len(matches) > limit:
                break
    return {"checkout": str(checkout), "mode": mode, "matches": matches[:limit],
            "next_offset": offset + limit if len(matches) > limit else None, "files_skipped_so_far": skipped,
            "includes_untracked": True, "includes_ignored": include_ignored}


def add_search(mcp, projects):
    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    async def search_files(query: Annotated[str, Field(min_length=1, max_length=512)],
                           mode: Literal["name","text"]="name", under: str=".", glob: str="*",
                           case_sensitive: bool=False, include_ignored: bool=False,
                           offset: Annotated[int, Field(ge=0)]=0, limit: Annotated[int, Field(ge=1,le=120)]=40,
                           project: str | None=None, worktree: str | None=None) -> dict:
        """Search a registered checkout including untracked files. Name mode matches substring or glob (including binary art/music names); text mode finds literal UTF-8 lines up to 4 MiB/file. Filter by under/glob. Set include_ignored=true to also scan ignored outputs. Never follows symlinks."""
        return await asyncio.to_thread(search, projects,project,worktree,mode,query,under,glob,case_sensitive,include_ignored,offset,limit)
