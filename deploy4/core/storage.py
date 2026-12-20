"""Armazenamento atômico em JSON, lock compartilhado flock e auditoria append-only."""

import contextlib
import datetime
import fcntl
import hashlib
import json
import os
import tempfile
from typing import Any, Iterator

from .constants import (
    DEFAULT_ETC_DIR,
    DEFAULT_LOCK_FILE,
    DEFAULT_LOG_DIR,
    DEFAULT_STATE_DIR,
    EXIT_LOCK_BUSY,
)


def utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_timestamp() -> int:
    return int(datetime.datetime.now(datetime.timezone.utc).timestamp())


def canonical_json(data: Any) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_json(data: Any) -> str:
    return hashlib.sha256(canonical_json(data).encode("utf-8")).hexdigest()


def ensure_dir(path: str, mode: int = 0o700) -> None:
    os.makedirs(path, mode=mode, exist_ok=True)
    try:
        os.chmod(path, mode)
    except PermissionError:
        pass


def read_json(path: str, default: Any = None) -> Any:
    if not os.path.exists(path):
        return default
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def atomic_write_json(path: str, data: Any, mode: int = 0o600) -> None:
    parent = os.path.dirname(os.path.abspath(path))
    ensure_dir(parent, 0o700)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False, sort_keys=True)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp_path, mode)
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


class LockBusyError(RuntimeError):
    """Levantada quando o lock compartilhado está ocupado (ex.: Deploy 3.0 ativo)."""

    exit_code = EXIT_LOCK_BUSY


@contextlib.contextmanager
def shared_deploy_lock(lock_file: str = DEFAULT_LOCK_FILE) -> Iterator[None]:
    """Compartilha o mesmo flock do Deploy 3.0 (/var/lock/cofreonline-deploy.lock)."""
    parent = os.path.dirname(os.path.abspath(lock_file))
    os.makedirs(parent, exist_ok=True)
    fh = open(lock_file, "a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise LockBusyError(
                f"Operação concorrente detectada: lock ocupado em {lock_file}"
            ) from exc
        fh.seek(0)
        fh.truncate()
        fh.write(f"deploy4 pid={os.getpid()} at={utc_now_iso()}\n")
        fh.flush()
        yield
    finally:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


class RuntimePaths:
    """Agrupa diretórios de execução (configurável em testes sem tocar em /etc ou /var)."""

    def __init__(
        self,
        etc_dir: str = DEFAULT_ETC_DIR,
        state_dir: str = DEFAULT_STATE_DIR,
        log_dir: str = DEFAULT_LOG_DIR,
        lock_file: str = DEFAULT_LOCK_FILE,
    ) -> None:
        self.etc_dir = etc_dir
        self.state_dir = state_dir
        self.log_dir = log_dir
        self.lock_file = lock_file

    @property
    def agents_file(self) -> str:
        return os.path.join(self.etc_dir, "agents.json")

    @property
    def allowed_signers_file(self) -> str:
        return os.path.join(self.etc_dir, "allowed_signers")

    @property
    def secrets_dir(self) -> str:
        return os.path.join(self.etc_dir, "secrets")

    @property
    def plans_file(self) -> str:
        return os.path.join(self.state_dir, "plans.json")

    @property
    def approvals_file(self) -> str:
        return os.path.join(self.state_dir, "approvals.json")

    @property
    def used_nonces_file(self) -> str:
        return os.path.join(self.state_dir, "used_nonces.json")

    @property
    def service_state_file(self) -> str:
        return os.path.join(self.state_dir, "service_state.json")

    @property
    def rate_limits_file(self) -> str:
        return os.path.join(self.state_dir, "rate_limits.json")

    @property
    def audit_log_file(self) -> str:
        return os.path.join(self.log_dir, "audit.jsonl")

    def ensure_all(self) -> None:
        ensure_dir(self.etc_dir, 0o700)
        ensure_dir(self.secrets_dir, 0o700)
        ensure_dir(self.state_dir, 0o700)
        ensure_dir(self.log_dir, 0o700)


def append_audit(paths: RuntimePaths, event: dict[str, Any]) -> None:
    """Registra evento imutável append-only em audit.jsonl (sem segredos)."""
    ensure_dir(paths.log_dir, 0o700)
    record = {
        "timestamp": utc_now_iso(),
        **event,
    }
    line = json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n"
    flags = os.O_APPEND | os.O_CREAT | os.O_WRONLY
    fd = os.open(paths.audit_log_file, flags, 0o600)
    try:
        os.write(fd, line.encode("utf-8"))
        os.fsync(fd)
    finally:
        os.close(fd)
