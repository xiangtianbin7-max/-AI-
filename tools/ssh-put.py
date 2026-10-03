#!/usr/bin/env python3
"""SFTP 上传助手 —— 部署 hum2.cn 用。

用法:
  python tools/ssh-put.py <本地文件> <远端绝对路径> [<本地文件> <远端路径> ...]

环境变量: SSH_HOST / SSH_PORT / SSH_USER / SSH_PASSWORD / SSH_KEYFILE（同 ssh-run.py）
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
    args = sys.argv[1:]
    if not args or len(args) % 2 != 0:
        print("ERROR: 参数必须是 <本地> <远端> 成对出现", file=sys.stderr)
        return 2
    cli = paramiko.SSHClient()
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    cli.connect(
        HOST, port=PORT, username=USER,
        password=PASSWORD or None, key_filename=KEYFILE or None,
        timeout=15, banner_timeout=15, auth_timeout=15,
    )
    sftp = cli.open_sftp()
    rc = 0
    for i in range(0, len(args), 2):
        local, remote = args[i], args[i + 1]
        size = os.path.getsize(local)
        print(f"put {local} ({size/1048576:.1f} MB) -> {remote}")
        try:
            sftp.put(local, remote)
            rsize = sftp.stat(remote).st_size
            print(f"  ok, remote size {rsize/1048576:.1f} MB" + ("  ✓" if rsize == size else "  ⚠ size mismatch!"))
            if rsize != size:
                rc = 1
        except Exception as e:  # noqa: BLE001
            print(f"  FAILED: {e}", file=sys.stderr)
            rc = 1
    sftp.close()
    cli.close()
    return rc


if __name__ == "__main__":
    sys.exit(main())
