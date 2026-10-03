#!/usr/bin/env python3
"""SSH 远程执行助手 —— 部署 hum2.cn 用。

用法:
  python tools/ssh-run.py "command1" ["command2" ...]

环境变量:
  SSH_HOST (默认 1.13.168.65)
  SSH_PORT (默认 22)
  SSH_USER (默认 root)
  SSH_PASSWORD (必填，也可用 SSH_KEYFILE 指定私钥路径)

输出: 命令 stdout/stderr 原样打印，退出码非 0 时以该码退出。
"""
import os
import sys

import paramiko

HOST = os.environ.get("SSH_HOST", "1.13.168.65")
PORT = int(os.environ.get("SSH_PORT", "22"))
USER = os.environ.get("SSH_USER", "root")
PASSWORD = os.environ.get("SSH_PASSWORD", "")
KEYFILE = os.environ.get("SSH_KEYFILE", "")


def main() -> int:
    if not PASSWORD and not KEYFILE:
        print("ERROR: 需要环境变量 SSH_PASSWORD 或 SSH_KEYFILE", file=sys.stderr)
        return 2
    cmds = sys.argv[1:]
    if not cmds:
        print("ERROR: 没有要执行的命令", file=sys.stderr)
        return 2

    cli = paramiko.SSHClient()
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    cli.connect(
        HOST,
        port=PORT,
        username=USER,
        password=PASSWORD or None,
        key_filename=KEYFILE or None,
        timeout=15,
        banner_timeout=15,
        auth_timeout=15,
    )
    rc = 0
    for cmd in cmds:
        print(f"\n$ {cmd}")
        stdin, stdout, stderr = cli.exec_command(cmd, timeout=300)
        out = stdout.read().decode("utf-8", "replace")
        err = stderr.read().decode("utf-8", "replace")
        code = stdout.channel.recv_exit_status()
        if out:
            print(out, end="" if out.endswith("\n") else "\n")
        if err:
            print("[stderr]", err, end="" if err.endswith("\n") else "\n", file=sys.stderr)
        print(f"[exit {code}]")
        if code != 0:
            rc = code
            break
    cli.close()
    return rc


if __name__ == "__main__":
    sys.exit(main())
