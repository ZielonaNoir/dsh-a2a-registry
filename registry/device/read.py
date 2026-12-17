"""Read only one explicit, caller-selected DSH v4 journal. No file paths or shell input."""
import hashlib
import json
import os
import re
import stat
import sys

ROOT = os.environ.get('DSH_WORKSPACES')
DIRECTORY = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY

def fingerprint(info):
    return hashlib.sha256(str((info.st_dev, info.st_ino, info.st_size, info.st_ctime_ns,
                               info.st_mtime_ns)).encode('ascii')).hexdigest()


def load(root, workspace, session, known=None):
    if not re.fullmatch('[a-f0-9]{64}', workspace) or not re.fullmatch(
            r'session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', session):
        raise ValueError()
    directory = os.open(root, DIRECTORY)
    try:
        for part in (workspace, 'home', '.dsh', 'sessions'):
            child = os.open(part, DIRECTORY, dir_fd=directory)
            os.close(directory)
            directory = child
        result = None
        # The user can have multiple workspace folders. Do not list their sessions.
        for i, folder in enumerate(os.listdir(directory)):
            if i > 1024:
                raise ValueError()
            fds = []
            try:
                fds.append(os.open(folder, DIRECTORY, dir_fd=directory))
                fds.append(os.open(session, DIRECTORY, dir_fd=fds[-1]))
                file = os.open('session.v4.jsonl.zstd', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                               dir_fd=fds[-1])
                with os.fdopen(file, 'rb') as f:
                    s = os.fstat(file)
                    if (result is not None or not stat.S_ISREG(s.st_mode) or s.st_nlink != 1
                            or not 0 < s.st_size <= 64 * 1024 * 1024):
                        raise ValueError()
                    mark = fingerprint(s)
                    if mark == known:
                        result = b'unchanged'
                    else:
                        data = f.read(s.st_size)
                        if len(data) != s.st_size or mark != fingerprint(os.fstat(file)):
                            raise ValueError()
                        result = mark.encode('ascii') + b'\n' + data
            except (FileNotFoundError, NotADirectoryError):
                pass
            finally:
                for fd in fds:
                    os.close(fd)
        if result is None:
            raise ValueError()
        return result
    finally:
        os.close(directory)

if __name__ == '__main__':
    try:
        item = json.loads(sys.stdin.buffer.readline(512))
        sys.stdout.buffer.write(load(ROOT, item['workspace'], item['session'], item.get('known')))
    except Exception:
        sys.exit(1)
