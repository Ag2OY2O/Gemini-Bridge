"""Command approval metadata shared by the service and native host."""
import re
import shlex

PREFIX = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}", re.ASCII)
SHELL_SYNTAX = frozenset("|&;<>`$(){}[]*?~#\\\n\r")
HIGH_RISK = {
    "bash", "sh", "dash", "zsh", "fish", "env", "eval", "exec", "source",
    "sudo", "su", "doas", "rm", "dd", "mkfs", "shutdown", "poweroff", "reboot",
    "kill", "pkill", "killall", "systemctl", "chmod", "chown", "curl", "wget",
}


def command_prefix(command):
    if any(char in SHELL_SYNTAX or (ord(char) < 32 and char != "\t") for char in command):
        return None
    try:
        words = shlex.split(command, comments=False)
    except ValueError:
        return None
    if not words or not PREFIX.fullmatch(words[0]):
        return None
    prefix = words[0]
    executable = prefix.casefold()
    if executable in HIGH_RISK or executable.startswith("mkfs.") or (executable == "git" and "push" in words[1:]):
        return None
    return prefix


def valid_prefixes(value):
    return (
        isinstance(value, list)
        and len(value) <= 64
        and all(isinstance(item, str) and command_prefix(item) == item for item in value)
        and len(set(value)) == len(value)
    )


def command_approval(command, cwd):
    prefix = command_prefix(command)
    options = []
    if prefix is not None:
        options.append({"decision": "allow_similar", "label": f"允许同类 ({prefix})", "prefix": prefix})
    options.append({
        "decision": "allow_all", "label": "允许所有命令",
        "hint": "该连接以后可在本项目发起任意命令，按你的本机系统账号权限运行。",
    })
    return {"command": command, "cwd": cwd,
            "risk": "normal" if prefix is not None else "high", "allowOptions": options}
