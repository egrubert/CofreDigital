"""Estado global efetivo do serviço CofreOnline (Objeção 3.5)."""

from typing import Any

from .constants import (
    SERVICE_STATE_DEGRADED,
    SERVICE_STATE_FAILED_AWAITING_DECISION,
    SERVICE_STATE_HEALTHY,
    SERVICE_STATE_RECOVERING,
)
from .storage import RuntimePaths, atomic_write_json, read_json, utc_now_iso


def compute_service_state(
    *,
    smoke_health_ok: bool,
    smoke_root_ok: bool,
    smoke_spa_ok: bool,
    proxy_expected: bool = False,
    proxy_ok: bool = True,
    recovering: bool = False,
    awaiting_decision: bool = False,
) -> str:
    """Calcula o estado efetivo real do serviço (não apenas a última execução)."""
    if recovering:
        return SERVICE_STATE_RECOVERING
    if awaiting_decision and not (smoke_health_ok and smoke_root_ok):
        return SERVICE_STATE_FAILED_AWAITING_DECISION
    if not (smoke_health_ok and smoke_root_ok):
        return SERVICE_STATE_FAILED_AWAITING_DECISION
    if not smoke_spa_ok or (proxy_expected and not proxy_ok):
        return SERVICE_STATE_DEGRADED
    return SERVICE_STATE_HEALTHY


def record_service_state(
    paths: RuntimePaths,
    *,
    state: str,
    reason: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    record = {
        "state": state,
        "reason": reason[:300],
        "details": details or {},
        "updatedAt": utc_now_iso(),
    }
    atomic_write_json(paths.service_state_file, record, mode=0o600)
    return record


def load_service_state(paths: RuntimePaths) -> dict[str, Any]:
    return read_json(
        paths.service_state_file,
        default={
            "state": SERVICE_STATE_DEGRADED,
            "reason": "Nenhuma verificação registrada ainda pelo Deploy 4.0.",
            "details": {},
            "updatedAt": None,
        },
    )
