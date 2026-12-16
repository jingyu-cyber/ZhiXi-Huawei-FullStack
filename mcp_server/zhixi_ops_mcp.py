"""
知析 ZhiXi 本地运维 MCP Server (`zhixi-ops`)。

基于 Python 3.14 标准库实现的零外部 MCP 依赖 Stdio JSON-RPC 2.0 服务器，
提供华为云全栈健康检查、环境变量安全更新、质量门禁与公网部署能力。
"""
from __future__ import annotations

import json
import os
import posixpath
import re
import shlex
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional

PROJECT_ROOT = Path(__file__).resolve().parent.parent

SERVER_INFO = {
    "name": "zhixi-ops",
    "version": "1.0.0",
}
DEFAULT_PROTOCOL_VERSION = "2024-11-05"

DEFAULT_LOCAL_BACKEND_URL = "http://127.0.0.1:8000"
DEFAULT_LOCAL_FRONTEND_URL = "http://127.0.0.1:3000"
DEFAULT_PUBLIC_BASE_URL = "http://47.93.38.7"
DEFAULT_SSH_HOST = "47.93.38.7"
DEFAULT_SSH_USER = "root"
DEFAULT_REMOTE_DIR = "/opt/zhixi"

HUAWEI_STACK_FLAGS: tuple[str, ...] = (
    "llm_ready",
    "sis_ready",
    "ocr_ready",
    "celia_a2a_ready",
    "huawei_account_ready",
    "rds_ready",
    "redis_ready",
    "obs_ready",
)

HUAWEI_ENV_WHITELIST: frozenset[str] = frozenset(
    {
        "LLM_PROVIDER",
        "HUAWEI_MAAS_API_KEY",
        "PANGU_API_KEY",
        "HUAWEI_MAAS_BASE_URL",
        "PANGU_BASE_URL",
        "HUAWEI_MAAS_MODEL",
        "HUAWEI_MAAS_EMBEDDING_MODEL",
        "HUAWEI_CLOUD_AK",
        "HUAWEI_CLOUD_SK",
        "HUAWEI_CLOUD_PROJECT_ID",
        "HUAWEI_CLOUD_REGION",
        "HUAWEI_IAM_TOKEN",
        "HUAWEI_CLOUD_IAM_TOKEN",
        "HUAWEI_OBS_ENDPOINT",
        "HUAWEI_OBS_BUCKET",
        "HUAWEI_OBS_PREFIX",
        "HUAWEI_SIS_ENDPOINT",
        "HUAWEI_SIS_TTS_PROPERTY",
        "HUAWEI_OCR_ENDPOINT",
        "HUAWEI_REDIS_URL",
        "HUAWEI_OAUTH_CLIENT_ID",
        "HUAWEI_OAUTH_CLIENT_SECRET",
        "HUAWEI_OAUTH_REDIRECT_URI",
        "HUAWEI_OAUTH_AUTH_URL",
        "HUAWEI_OAUTH_TOKEN_URL",
        "HUAWEI_OAUTH_USERINFO_URL",
        "CELIA_A2A_ENABLED",
        "CELIA_AGENT_BASE_URL",
        "CELIA_API_TOKEN",
    }
)

NON_SECRET_ENV_KEYS: frozenset[str] = frozenset(
    {
        "LLM_PROVIDER",
        "HUAWEI_CLOUD_REGION",
        "HUAWEI_OBS_BUCKET",
        "HUAWEI_OBS_PREFIX",
        "HUAWEI_MAAS_MODEL",
        "HUAWEI_MAAS_EMBEDDING_MODEL",
        "HUAWEI_SIS_TTS_PROPERTY",
        "CELIA_A2A_ENABLED",
    }
)

_ENV_LINE_RE = re.compile(r"^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=.*)$")

DEPLOY_EXCLUDED_DIRS: frozenset[str] = frozenset(
    {".git", "node_modules", ".next", "__pycache__", "uploads", "data"}
)
DEPLOY_EXCLUDED_FILENAMES: frozenset[str] = frozenset({".env"})
DEPLOY_EXCLUDED_SUFFIXES: tuple[str, ...] = (".pyc", ".pyo", ".db", ".log")


def _log_err(message: str) -> None:
    """将诊断日志输出到 stderr，绝不污染 stdout JSON-RPC 通道。"""
    sys.stderr.write(f"[zhixi-ops] {message}\n")
    sys.stderr.flush()


def _import_paramiko() -> Any:
    """延迟加载 paramiko，保证本地纯单元测试及无 SSH 场景可用。"""
    try:
        import paramiko  # type: ignore[import-untyped]
    except ImportError as exc:
        raise RuntimeError("paramiko 未安装，无法执行 SSH/SFTP 操作") from exc
    return paramiko


def _get_ssh_config() -> dict[str, Any]:
    """仅从环境变量读取 SSH 连接参数，永不回显凭据内容。"""
    host = os.environ.get("ZHIXI_SSH_HOST", DEFAULT_SSH_HOST).strip() or DEFAULT_SSH_HOST
    user = os.environ.get("ZHIXI_SSH_USER", DEFAULT_SSH_USER).strip() or DEFAULT_SSH_USER
    port_raw = os.environ.get("ZHIXI_SSH_PORT", "22").strip() or "22"
    try:
        port = int(port_raw)
    except ValueError:
        port = 22
    remote_dir = os.environ.get("ZHIXI_REMOTE_DIR", DEFAULT_REMOTE_DIR).strip() or DEFAULT_REMOTE_DIR
    key_path = os.environ.get("ZHIXI_SSH_KEY_PATH", "").strip()
    password = (os.environ.get("ZHIXI_SSH_PASSWORD") or os.environ.get("P1") or "").strip()
    return {
        "host": host,
        "port": port,
        "user": user,
        "remote_dir": remote_dir.rstrip("/") or "/",
        "key_path": key_path,
        "password": password,
        "has_creds": bool(key_path or password),
    }


def _open_ssh_client(cfg: dict[str, Any]) -> Any:
    """基于环境变量凭据建立 paramiko SSHClient 连接。"""
    if not cfg.get("has_creds"):
        raise RuntimeError("SSH 凭据未配置（需设置 ZHIXI_SSH_KEY_PATH 或 ZHIXI_SSH_PASSWORD）")
    paramiko = _import_paramiko()
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    connect_kwargs: dict[str, Any] = {
        "hostname": cfg["host"],
        "port": cfg["port"],
        "username": cfg["user"],
        "timeout": 15,
    }
    if cfg["key_path"]:
        connect_kwargs["key_filename"] = cfg["key_path"]
    if cfg["password"]:
        connect_kwargs["password"] = cfg["password"]
    client.connect(**connect_kwargs)
    return client


def _exec_ssh(client: Any, command: str, timeout: int = 120) -> tuple[int, str, str]:
    """执行远端命令并返回 (exit_code, stdout, stderr)。"""
    _stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    return code, out, err


def _query_systemd_units(client: Any, units: tuple[str, ...]) -> dict[str, str]:
    """查询远端 systemd 服务状态。"""
    quoted = " ".join(shlex.quote(u) for u in units)
    _code, out, err = _exec_ssh(client, f"systemctl is-active {quoted}", timeout=15)
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    statuses: dict[str, str] = {}
    for idx, unit in enumerate(units):
        statuses[unit] = lines[idx] if idx < len(lines) else (err.strip() or "unknown")
    return statuses


def _http_get(url: str, timeout_sec: float = 8.0, expect_json: bool = False) -> dict[str, Any]:
    """使用 urllib.request 发起 HTTP GET 探测。"""
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json" if expect_json else "text/html,application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            raw = resp.read().decode("utf-8", errors="replace")
            parsed_json: Any = None
            parse_error: Optional[str] = None
            if expect_json:
                try:
                    parsed_json = json.loads(raw)
                except json.JSONDecodeError as exc:
                    parse_error = f"invalid json: {exc}"
            ok = status == 200 and (not expect_json or parse_error is None)
            result: dict[str, Any] = {
                "url": url,
                "ok": ok,
                "status": status,
            }
            if expect_json:
                result["json"] = parsed_json
            if parse_error:
                result["error"] = parse_error
            return result
    except urllib.error.HTTPError as exc:
        return {
            "url": url,
            "ok": False,
            "status": int(exc.code),
            "error": f"HTTP {exc.code}: {exc.reason}",
        }
    except Exception as exc:
        return {
            "url": url,
            "ok": False,
            "status": None,
            "error": str(exc),
        }


def _http_get_with_fallback(
    urls: list[str], timeout_sec: float = 8.0, expect_json: bool = False
) -> dict[str, Any]:
    """按顺序尝试多个候选 URL，首个成功即返回。"""
    last: dict[str, Any] = {"ok": False, "status": None, "error": "no url provided"}
    for url in urls:
        res = _http_get(url, timeout_sec=timeout_sec, expect_json=expect_json)
        if res.get("ok"):
            return res
        last = res
    return last


def _probe_stack_target(
    target: str,
    backend_url: Optional[str],
    frontend_url: str,
    public_url: str,
    timeout_sec: float,
) -> dict[str, Any]:
    """对单个目标环境（local 或 public）执行全栈能力与页面探测。"""
    if target == "local":
        assert backend_url is not None
        caps_res = _http_get_with_fallback(
            [f"{backend_url}/system/capabilities"], timeout_sec=timeout_sec, expect_json=True
        )
        card_res = _http_get_with_fallback(
            [f"{backend_url}/celia/agent-card"], timeout_sec=timeout_sec, expect_json=True
        )
        home_res = _http_get(f"{frontend_url}/", timeout_sec=timeout_sec, expect_json=False)
        harmony_res = _http_get(f"{frontend_url}/harmony", timeout_sec=timeout_sec, expect_json=False)
    else:
        caps_res = _http_get_with_fallback(
            [
                f"{public_url}/system/capabilities",
                f"{public_url}/api/proxy/system/capabilities",
            ],
            timeout_sec=timeout_sec,
            expect_json=True,
        )
        card_res = _http_get_with_fallback(
            [
                f"{public_url}/celia/agent-card",
                f"{public_url}/api/proxy/celia/agent-card",
            ],
            timeout_sec=timeout_sec,
            expect_json=True,
        )
        home_res = _http_get(f"{public_url}/", timeout_sec=timeout_sec, expect_json=False)
        harmony_res = _http_get(f"{public_url}/harmony", timeout_sec=timeout_sec, expect_json=False)

    caps_json = caps_res.get("json") if isinstance(caps_res.get("json"), dict) else None
    ready_flags: dict[str, bool] = {}
    ready_count = 0
    if caps_json is not None:
        for flag in HUAWEI_STACK_FLAGS:
            val = bool(caps_json.get(flag, False))
            ready_flags[flag] = val
            if val:
                ready_count += 1

    probes_ok = all(r.get("ok") for r in (caps_res, card_res, home_res, harmony_res))
    return {
        "healthy": probes_ok,
        "ready_count": ready_count,
        "ready_total": len(HUAWEI_STACK_FLAGS),
        "ready_flags": ready_flags,
        "capabilities": caps_json,
        "probes": {
            "capabilities": {k: v for k, v in caps_res.items() if k != "json"},
            "agent_card": {k: v for k, v in card_res.items() if k != "json"},
            "home": home_res,
            "harmony": harmony_res,
        },
    }


def _compute_capabilities_diff(
    local_caps: Optional[dict[str, Any]],
    public_caps: Optional[dict[str, Any]],
) -> dict[str, Any]:
    """比较 local 与 public 的能力字段差异。"""
    if local_caps is None or public_caps is None:
        return {
            "comparable": False,
            "reason": "local 或 public 能力探测结果缺失，无法对比",
            "differences": {},
        }
    all_keys = sorted(set(local_caps.keys()) | set(public_caps.keys()))
    differences: dict[str, dict[str, Any]] = {}
    for key in all_keys:
        l_val = local_caps.get(key)
        p_val = public_caps.get(key)
        if l_val != p_val:
            differences[key] = {"local": l_val, "public": p_val}
    return {
        "comparable": True,
        "diff_count": len(differences),
        "differences": differences,
    }


def check_huawei_stack(
    targets: Optional[list[str]] = None,
    include_systemd: bool = False,
    timeout_sec: float = 8.0,
) -> dict[str, Any]:
    """检查本地与公网环境的华为云全栈就绪状态及核心路由连通性。"""
    if targets is None:
        resolved_targets = ["local", "public"]
    else:
        resolved_targets = [str(t).strip().lower() for t in targets if str(t).strip()]
    invalid = [t for t in resolved_targets if t not in ("local", "public")]
    if invalid:
        raise ValueError(f"不支持的 target: {invalid}，仅允许 'local' 或 'public'")
    if not resolved_targets:
        raise ValueError("targets 不能为空")

    local_backend = (
        os.environ.get("ZHIXI_LOCAL_BACKEND_URL", DEFAULT_LOCAL_BACKEND_URL).strip().rstrip("/")
        or DEFAULT_LOCAL_BACKEND_URL
    )
    local_frontend = (
        os.environ.get("ZHIXI_LOCAL_FRONTEND_URL", DEFAULT_LOCAL_FRONTEND_URL).strip().rstrip("/")
        or DEFAULT_LOCAL_FRONTEND_URL
    )
    public_base = (
        os.environ.get("ZHIXI_PUBLIC_BASE_URL", DEFAULT_PUBLIC_BASE_URL).strip().rstrip("/")
        or DEFAULT_PUBLIC_BASE_URL
    )

    target_results: dict[str, Any] = {}
    for target in resolved_targets:
        target_results[target] = _probe_stack_target(
            target=target,
            backend_url=local_backend if target == "local" else None,
            frontend_url=local_frontend,
            public_url=public_base,
            timeout_sec=float(timeout_sec),
        )

    ready_count: dict[str, int] = {
        t: target_results[t]["ready_count"] for t in resolved_targets
    }

    diff: dict[str, Any]
    if "local" in target_results and "public" in target_results:
        diff = _compute_capabilities_diff(
            target_results["local"].get("capabilities"),
            target_results["public"].get("capabilities"),
        )
    else:
        diff = {"comparable": False, "reason": "仅探测单一目标，未执行对比", "differences": {}}

    systemd_result: Optional[dict[str, Any]] = None
    systemd_healthy = True
    if include_systemd:
        ssh_cfg = _get_ssh_config()
        if not ssh_cfg["has_creds"]:
            systemd_result = {"skipped": "SSH credentials not set"}
        else:
            client = _open_ssh_client(ssh_cfg)
            try:
                units = ("zhixi-backend", "zhixi-frontend", "nginx")
                statuses = _query_systemd_units(client, units)
                systemd_healthy = all(v == "active" for v in statuses.values())
                systemd_result = {"units": statuses, "all_active": systemd_healthy}
            finally:
                client.close()

    all_healthy = all(target_results[t]["healthy"] for t in resolved_targets) and systemd_healthy
    result: dict[str, Any] = {
        "ok": all_healthy,
        "all_healthy": all_healthy,
        "ready_count": ready_count,
        "ready_total": len(HUAWEI_STACK_FLAGS),
        "targets": target_results,
        "diff": diff,
    }
    if systemd_result is not None:
        result["systemd"] = systemd_result
    return result


def _format_env_value(value: str) -> str:
    """将环境变量值格式化为安全的 .env 右值。"""
    if value == "":
        return ""
    needs_quotes = any(ch in value for ch in (" ", "\t", "#", '"', "'", "$")) or (
        value != value.strip()
    )
    if not needs_quotes:
        return value
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def merge_env_text(existing_text: str, updates: dict[str, str]) -> str:
    """保留原有注释与顺序地合并更新 .env 文本，新键追加在末尾。"""
    lines = existing_text.splitlines()
    remaining = dict(updates)
    seen: set[str] = set()
    output_lines: list[str] = []

    for line in lines:
        match = _ENV_LINE_RE.match(line)
        if not match:
            output_lines.append(line)
            continue
        prefix, key, _rest = match.groups()
        if key in remaining:
            formatted = _format_env_value(remaining.pop(key))
            seen.add(key)
            output_lines.append(f"{prefix}{key}={formatted}")
        elif key in seen:
            # 跳过已被更新过的重复旧键行
            continue
        else:
            output_lines.append(line)

    if remaining:
        if output_lines and output_lines[-1].strip() != "":
            output_lines.append("")
        for key, val in remaining.items():
            output_lines.append(f"{key}={_format_env_value(val)}")

    return "\n".join(output_lines) + ("\n" if output_lines else "")


def mask_env_value(key: str, value: str) -> str:
    """仅对非敏感白名单键明文展示，其余全部脱敏。"""
    if key in NON_SECRET_ENV_KEYS:
        return value
    if not value:
        return ""
    if len(value) < 8:
        return "***"
    return f"{value[:3]}***{value[-2:]}"


def _sftp_read_text_if_exists(sftp: Any, remote_path: str) -> Optional[str]:
    """若远端文件存在则读取为 UTF-8 文本，否则返回 None。"""
    try:
        with sftp.open(remote_path, "r") as fp:
            raw = fp.read()
            if isinstance(raw, bytes):
                return raw.decode("utf-8", errors="replace")
            return str(raw)
    except FileNotFoundError:
        return None
    except IOError as exc:
        if getattr(exc, "errno", None) == 2:
            return None
        raise


def _sftp_write_text_atomic(sftp: Any, remote_path: str, content: str) -> None:
    """通过临时文件 + posix_rename 原子写入远端文本文件。"""
    parent = posixpath.dirname(remote_path)
    _sftp_mkdir_p(sftp, parent)
    tmp_path = f"{remote_path}.tmp.{int(time.time() * 1000)}"
    with sftp.open(tmp_path, "w") as fp:
        fp.write(content.encode("utf-8"))
    try:
        sftp.posix_rename(tmp_path, remote_path)
    except Exception:
        # 兼容不支持 posix_rename 的 SFTP 实现
        try:
            sftp.remove(remote_path)
        except Exception:
            pass
        sftp.rename(tmp_path, remote_path)


def _sftp_mkdir_p(sftp: Any, remote_dir: str) -> None:
    """递归创建远端目录（若不存在）。"""
    if not remote_dir or remote_dir == "/":
        return
    parts = [p for p in remote_dir.split("/") if p]
    current = "/" if remote_dir.startswith("/") else ""
    for part in parts:
        current = posixpath.join(current, part) if current else part
        try:
            sftp.stat(current)
        except IOError:
            try:
                sftp.mkdir(current)
            except IOError:
                # 并发或已存在时再确认一次
                sftp.stat(current)


def update_huawei_env(
    updates: dict[str, Any],
    scope: str = "local",
    restart_backend: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """按白名单安全更新本地和/或公网 `.env` 文件，返回脱敏预览。"""
    if not isinstance(updates, dict):
        raise ValueError("updates 必须为字典")
    normalized_scope = str(scope).strip().lower()
    if normalized_scope not in ("local", "public", "both"):
        raise ValueError(f"不支持的 scope: {scope}，仅允许 'local' / 'public' / 'both'")

    valid_updates: dict[str, str] = {}
    skipped_keys: list[str] = []

    for raw_key, raw_val in updates.items():
        key = str(raw_key).strip()
        if key not in HUAWEI_ENV_WHITELIST:
            skipped_keys.append(key)
            continue
        if raw_val is None:
            str_val = ""
        elif isinstance(raw_val, bool):
            str_val = "true" if raw_val else "false"
        else:
            str_val = str(raw_val)
        if "\r" in str_val or "\n" in str_val or "\x00" in str_val:
            raise ValueError(f"环境变量 {key} 的值包含非法换行或空字符")
        valid_updates[key] = str_val

    updated_keys = list(valid_updates.keys())
    masked_preview = {k: mask_env_value(k, v) for k, v in valid_updates.items()}
    timestamp = time.strftime("%Y%m%d_%H%M%S")
    restarted = False

    if normalized_scope in ("local", "both") and valid_updates and not dry_run:
        local_env_path = PROJECT_ROOT / ".env"
        existing = local_env_path.read_text(encoding="utf-8") if local_env_path.exists() else ""
        if local_env_path.exists():
            backup_path = PROJECT_ROOT / f".env.bak.{timestamp}"
            shutil.copy2(local_env_path, backup_path)
        merged = merge_env_text(existing, valid_updates)
        tmp_local = PROJECT_ROOT / f".env.tmp.{os.getpid()}.{int(time.time() * 1000)}"
        tmp_local.write_text(merged, encoding="utf-8")
        os.replace(tmp_local, local_env_path)

    if normalized_scope in ("public", "both"):
        ssh_cfg = _get_ssh_config()
        remote_env_path = posixpath.join(ssh_cfg["remote_dir"], ".env")
        if valid_updates or (restart_backend and not dry_run):
            client = _open_ssh_client(ssh_cfg)
            try:
                if valid_updates:
                    sftp = client.open_sftp()
                    try:
                        remote_existing = _sftp_read_text_if_exists(sftp, remote_env_path)
                        merged_remote = merge_env_text(remote_existing or "", valid_updates)
                        if not dry_run:
                            if remote_existing is not None:
                                backup_remote = posixpath.join(
                                    ssh_cfg["remote_dir"], f".env.bak.{timestamp}"
                                )
                                _sftp_write_text_atomic(sftp, backup_remote, remote_existing)
                            _sftp_write_text_atomic(sftp, remote_env_path, merged_remote)
                    finally:
                        sftp.close()

                if restart_backend and not dry_run:
                    code, _out, err = _exec_ssh(
                        client, "systemctl restart zhixi-backend", timeout=60
                    )
                    if code != 0:
                        raise RuntimeError(f"远端重启 zhixi-backend 失败: {err.strip()}")
                    statuses = _query_systemd_units(client, ("zhixi-backend",))
                    if statuses.get("zhixi-backend") != "active":
                        raise RuntimeError(
                            f"zhixi-backend 重启后状态异常: {statuses.get('zhixi-backend')}"
                        )
                    restarted = True
            finally:
                client.close()

    return {
        "ok": True,
        "dry_run": bool(dry_run),
        "scope": normalized_scope,
        "updated_keys": updated_keys,
        "skipped_keys": skipped_keys,
        "restarted": restarted,
        "masked_preview": masked_preview,
    }


def _tail_lines(text: str, max_lines: int = 20) -> str:
    """截取文本最后 max_lines 行，防止输出膨胀。"""
    if not text:
        return ""
    lines = text.splitlines()
    if len(lines) <= max_lines:
        return "\n".join(lines)
    return "\n".join(lines[-max_lines:])


def _parse_unittest_counts(output: str) -> dict[str, int]:
    """从 unittest 输出中提取用例统计。"""
    counts: dict[str, int] = {}
    ran_match = re.search(r"Ran\s+(\d+)\s+tests?", output)
    if ran_match:
        counts["tests_run"] = int(ran_match.group(1))
    fail_match = re.search(r"failures=(\d+)", output)
    if fail_match:
        counts["failures"] = int(fail_match.group(1))
    err_match = re.search(r"errors=(\d+)", output)
    if err_match:
        counts["errors"] = int(err_match.group(1))
    skip_match = re.search(r"skipped=(\d+)", output)
    if skip_match:
        counts["skipped"] = int(skip_match.group(1))
    return counts


def _run_subprocess(cmd: list[str], cwd: Path, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    """执行本地子进程命令并捕获文本输出。"""
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def _resolve_python_executable() -> str:
    """优先返回 Python 3.14 解释器路径，不存在时回退 sys.executable。"""
    preferred = Path(r"C:\Python314\python.exe")
    if preferred.exists():
        return str(preferred)
    return sys.executable


def _resolve_node_tool(tool_name: str) -> str:
    """在 Windows 上优先解析 .cmd 可执行文件以避免 CreateProcess 找不到脚本。"""
    if os.name == "nt":
        cmd_name = f"{tool_name}.cmd"
        found = shutil.which(cmd_name) or shutil.which(tool_name)
        return found or cmd_name
    return shutil.which(tool_name) or tool_name


def _run_gate_stage(
    name: str,
    cmd: list[str],
    cwd: Path,
    parse_unittest: bool = False,
) -> dict[str, Any]:
    """执行单个质量门禁阶段并格式化返回结果。"""
    start = time.monotonic()
    try:
        proc = _run_subprocess(cmd, cwd=cwd)
        duration = round(time.monotonic() - start, 3)
        combined = "\n".join(p for p in (proc.stdout, proc.stderr) if p).strip()
        ok = proc.returncode == 0
        counts = _parse_unittest_counts(combined) if parse_unittest else {}
        return {
            "name": name,
            "ok": ok,
            "duration_sec": duration,
            "counts": counts,
            "error_tail": "" if ok else _tail_lines(combined, 20),
        }
    except Exception as exc:
        duration = round(time.monotonic() - start, 3)
        return {
            "name": name,
            "ok": False,
            "duration_sec": duration,
            "counts": {},
            "error_tail": _tail_lines(str(exc), 20),
        }


def run_quality_gates(
    targets: Optional[list[str]] = None,
    run_build: bool = True,
) -> dict[str, Any]:
    """运行前后端质量门禁检查并返回分阶段汇总报告。"""
    if targets is None:
        resolved_targets = ["backend", "frontend"]
    else:
        resolved_targets = [str(t).strip().lower() for t in targets if str(t).strip()]
    invalid = [t for t in resolved_targets if t not in ("backend", "frontend")]
    if invalid:
        raise ValueError(f"不支持的 target: {invalid}，仅允许 'backend' 或 'frontend'")
    if not resolved_targets:
        raise ValueError("targets 不能为空")

    stages: list[dict[str, Any]] = []

    if "backend" in resolved_targets:
        py_exe = _resolve_python_executable()
        stages.append(
            _run_gate_stage(
                name="backend_compileall",
                cmd=[py_exe, "-m", "compileall", "-q", "app", "mcp_server", "test"],
                cwd=PROJECT_ROOT,
            )
        )
        stages.append(
            _run_gate_stage(
                name="backend_unittest",
                cmd=[py_exe, "-m", "unittest", "discover", "-s", "test", "-p", "test_*.py", "-v"],
                cwd=PROJECT_ROOT,
                parse_unittest=True,
            )
        )

    if "frontend" in resolved_targets:
        frontend_dir = PROJECT_ROOT / "frontend"
        npm_cmd = _resolve_node_tool("npm")
        npx_cmd = _resolve_node_tool("npx")
        stages.append(
            _run_gate_stage("frontend_lint", [npm_cmd, "run", "lint"], cwd=frontend_dir)
        )
        stages.append(
            _run_gate_stage("frontend_test", [npm_cmd, "test"], cwd=frontend_dir)
        )
        stages.append(
            _run_gate_stage(
                "frontend_typecheck", [npx_cmd, "tsc", "--noEmit"], cwd=frontend_dir
            )
        )
        if run_build:
            stages.append(
                _run_gate_stage("frontend_build", [npm_cmd, "run", "build"], cwd=frontend_dir)
            )

    passed = all(stage["ok"] for stage in stages)
    passed_count = sum(1 for stage in stages if stage["ok"])
    failed_names = [stage["name"] for stage in stages if not stage["ok"]]
    summary = (
        f"全部 {len(stages)} 个门禁阶段通过"
        if passed
        else f"{passed_count}/{len(stages)} 个阶段通过；失败阶段: {', '.join(failed_names)}"
    )
    return {
        "passed": passed,
        "summary": summary,
        "stages": stages,
    }


def _normalize_rel_path(raw_path: str) -> Optional[str]:
    """将输入路径规范化为相对 PROJECT_ROOT 的 POSIX 路径，越界返回 None。"""
    cleaned = raw_path.strip().strip('"')
    if not cleaned:
        return None
    candidate = Path(cleaned)
    if candidate.is_absolute():
        try:
            rel = candidate.resolve().relative_to(PROJECT_ROOT.resolve())
        except ValueError:
            return None
        posix = rel.as_posix()
    else:
        posix = cleaned.replace("\\", "/").lstrip("/")
        while posix.startswith("./"):
            posix = posix[2:]
        parts = [p for p in posix.split("/") if p and p != "."]
        if not parts or ".." in parts:
            return None
        posix = "/".join(parts)
    return posix


def _is_excluded_deploy_path(rel_posix: str) -> bool:
    """判断路径是否命中部署严格排除规则。"""
    parts = rel_posix.split("/")
    filename = parts[-1]
    if any(part in DEPLOY_EXCLUDED_DIRS for part in parts):
        return True
    if filename in DEPLOY_EXCLUDED_FILENAMES or filename.startswith(".env."):
        return True
    lower_name = filename.lower()
    if lower_name.endswith(DEPLOY_EXCLUDED_SUFFIXES) or ".sqlite" in lower_name:
        return True
    return False


def _collect_git_changed_paths() -> list[str]:
    """采集工作区脏文件列表；若工作区干净，则采集 HEAD 提交修改文件。"""
    status_proc = _run_subprocess(
        ["git", "status", "--porcelain", "-uall"], cwd=PROJECT_ROOT, timeout=30
    )
    if status_proc.returncode != 0:
        raise RuntimeError(f"git status 执行失败: {status_proc.stderr.strip()}")

    collected: list[str] = []
    for raw_line in status_proc.stdout.splitlines():
        if len(raw_line) < 4:
            continue
        code = raw_line[:2]
        if "D" in code:
            continue
        entry = raw_line[3:]
        if " -> " in entry:
            entry = entry.split(" -> ", 1)[1]
        collected.append(entry)

    if collected:
        return collected

    head_proc = _run_subprocess(
        ["git", "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"],
        cwd=PROJECT_ROOT,
        timeout=30,
    )
    if head_proc.returncode != 0:
        raise RuntimeError(f"git diff-tree 执行失败: {head_proc.stderr.strip()}")
    return [line.strip() for line in head_proc.stdout.splitlines() if line.strip()]


def deploy_to_public(
    paths: Optional[list[str]] = None,
    rebuild_frontend: bool = True,
    restart_backend: bool = True,
    restart_frontend: bool = True,
    dry_run: bool = False,
) -> dict[str, Any]:
    """将变更文件安全同步至公网服务器，按需构建前端、重启服务并验证健康状态。"""
    raw_candidates = _collect_git_changed_paths() if paths is None else list(paths)

    synced_files: list[str] = []
    excluded_files: list[str] = []
    seen: set[str] = set()

    for raw in raw_candidates:
        rel_posix = _normalize_rel_path(str(raw))
        if rel_posix is None:
            excluded_files.append(str(raw))
            continue
        if rel_posix in seen:
            continue
        seen.add(rel_posix)
        if _is_excluded_deploy_path(rel_posix):
            excluded_files.append(rel_posix)
            continue
        local_file = PROJECT_ROOT / rel_posix
        if local_file.is_file():
            synced_files.append(rel_posix)
        else:
            excluded_files.append(rel_posix)

    would_restart = [
        unit
        for unit, enabled in (
            ("zhixi-backend", restart_backend),
            ("zhixi-frontend", restart_frontend),
        )
        if enabled
    ]

    if dry_run:
        return {
            "ok": True,
            "dry_run": True,
            "synced_files": synced_files,
            "excluded_files": excluded_files,
            "would_rebuild_frontend": bool(rebuild_frontend),
            "would_restart": would_restart,
        }

    ssh_cfg = _get_ssh_config()
    remote_dir = ssh_cfg["remote_dir"]
    client = _open_ssh_client(ssh_cfg)
    rebuilt_frontend = False
    restarted: list[str] = []
    systemd_statuses: dict[str, str] = {}

    try:
        if synced_files:
            sftp = client.open_sftp()
            try:
                for rel_posix in synced_files:
                    local_file = PROJECT_ROOT / rel_posix
                    remote_file = posixpath.join(remote_dir, rel_posix)
                    _sftp_mkdir_p(sftp, posixpath.dirname(remote_file))
                    sftp.put(str(local_file), remote_file)
            finally:
                sftp.close()

        if rebuild_frontend:
            # 先停止后端与前端释放内存，防止 1.6 GB 实例构建时陷入 Swap 死锁
            _exec_ssh(client, "systemctl stop zhixi-frontend zhixi-backend", timeout=60)
            build_cmd = (
                f"cd {shlex.quote(posixpath.join(remote_dir, 'frontend'))} && "
                'PATH=/usr/local/node22/bin:$PATH '
                'NEXT_LOW_MEM=1 NEXT_TELEMETRY_DISABLED=1 '
                'NODE_OPTIONS="--max-old-space-size=1024" '
                "npx next build --webpack"
            )
            try:
                code, out, err = _exec_ssh(client, build_cmd, timeout=600)
                if code != 0:
                    tail = _tail_lines("\n".join(p for p in (out, err) if p), 20)
                    raise RuntimeError(f"公网前端构建失败 (exit={code}):\n{tail}")
                rebuilt_frontend = True
            finally:
                # 无论构建成功与否，均恢复拉起核心服务，避免后端长期中断
                if "zhixi-backend" not in would_restart:
                    would_restart.insert(0, "zhixi-backend")
                if "zhixi-frontend" not in would_restart and rebuilt_frontend:
                    would_restart.append("zhixi-frontend")
                if not rebuilt_frontend:
                    _exec_ssh(client, "systemctl start zhixi-backend zhixi-frontend", timeout=60)

        for unit in would_restart:
            code, _out, err = _exec_ssh(client, f"systemctl restart {shlex.quote(unit)}", timeout=60)
            if code != 0:
                raise RuntimeError(f"重启服务 {unit} 失败: {err.strip()}")
            restarted.append(unit)

        units_to_check = tuple(dict.fromkeys([*would_restart, "zhixi-backend", "zhixi-frontend", "nginx"]))
        systemd_statuses = _query_systemd_units(client, units_to_check)
    finally:
        client.close()

    public_base = (
        os.environ.get("ZHIXI_PUBLIC_BASE_URL", DEFAULT_PUBLIC_BASE_URL).strip().rstrip("/")
        or DEFAULT_PUBLIC_BASE_URL
    )
    http_checks = {
        "home": _http_get(f"{public_base}/", timeout_sec=10.0, expect_json=False),
        "harmony": _http_get(f"{public_base}/harmony", timeout_sec=10.0, expect_json=False),
        "capabilities": _http_get_with_fallback(
            [
                f"{public_base}/system/capabilities",
                f"{public_base}/api/proxy/system/capabilities",
            ],
            timeout_sec=10.0,
            expect_json=True,
        ),
        "agent_card": _http_get_with_fallback(
            [
                f"{public_base}/celia/agent-card",
                f"{public_base}/api/proxy/celia/agent-card",
            ],
            timeout_sec=10.0,
            expect_json=True,
        ),
    }

    http_ok = all(item.get("ok") for item in http_checks.values())
    systemd_ok = all(systemd_statuses.get(u) == "active" for u in would_restart)
    overall_ok = http_ok and systemd_ok

    return {
        "ok": overall_ok,
        "dry_run": False,
        "synced_files": synced_files,
        "excluded_files": excluded_files,
        "rebuilt_frontend": rebuilt_frontend,
        "restarted": restarted,
        "systemd": systemd_statuses,
        "http_checks": {
            k: {fk: fv for fk, fv in v.items() if fk != "json"}
            for k, v in http_checks.items()
        },
    }


TOOLS_SPEC: list[dict[str, Any]] = [
    {
        "name": "check_huawei_stack",
        "description": "探测本地与公网环境的华为云 8 项底座能力、AgentCard 及核心前端页面健康度，并支持对比差异。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "targets": {
                    "type": "array",
                    "items": {"type": "string", "enum": ["local", "public"]},
                    "description": "要检查的目标环境列表，默认 ['local', 'public']。",
                },
                "include_systemd": {
                    "type": "boolean",
                    "default": False,
                    "description": "是否通过 SSH 检查公网 systemd 服务状态。",
                },
                "timeout_sec": {
                    "type": "number",
                    "default": 8,
                    "description": "单次 HTTP 探测超时秒数。",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "update_huawei_env",
        "description": "按严格白名单更新本地或公网 .env 华为云配置，自动备份并返回脱敏预览。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "updates": {
                    "type": "object",
                    "additionalProperties": {"type": ["string", "number", "boolean"]},
                    "description": "待写入的环境变量键值对，仅白名单键会被写入。",
                },
                "scope": {
                    "type": "string",
                    "enum": ["local", "public", "both"],
                    "default": "local",
                    "description": "更新范围：local、public 或 both。",
                },
                "restart_backend": {
                    "type": "boolean",
                    "default": False,
                    "description": "更新公网 .env 后是否重启 zhixi-backend 服务。",
                },
                "dry_run": {
                    "type": "boolean",
                    "default": False,
                    "description": "为 true 时仅预览脱敏结果，不写入文件或重启服务。",
                },
            },
            "required": ["updates"],
            "additionalProperties": False,
        },
    },
    {
        "name": "run_quality_gates",
        "description": "执行后端 compileall/unittest 与前端 lint/test/typecheck/build 质量门禁检查。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "targets": {
                    "type": "array",
                    "items": {"type": "string", "enum": ["backend", "frontend"]},
                    "description": "要运行的门禁目标，默认 ['backend', 'frontend']。",
                },
                "run_build": {
                    "type": "boolean",
                    "default": True,
                    "description": "是否在前端门禁中包含 npm run build。",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "deploy_to_public",
        "description": "将变更文件安全同步到公网 /opt/zhixi（严格排除 .env/依赖/日志），按需构建前端并重启验证。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "paths": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "显式指定要同步的相对路径列表；省略时自动从 git 变更中提取。",
                },
                "rebuild_frontend": {
                    "type": "boolean",
                    "default": True,
                    "description": "是否在远端重建 Next.js 前端。",
                },
                "restart_backend": {
                    "type": "boolean",
                    "default": True,
                    "description": "是否重启 zhixi-backend。",
                },
                "restart_frontend": {
                    "type": "boolean",
                    "default": True,
                    "description": "是否重启 zhixi-frontend。",
                },
                "dry_run": {
                    "type": "boolean",
                    "default": False,
                    "description": "为 true 时仅返回同步计划与排除列表，不建立 SSH 连接。",
                },
            },
            "additionalProperties": False,
        },
    },
]

TOOL_HANDLERS = {
    "check_huawei_stack": check_huawei_stack,
    "update_huawei_env": update_huawei_env,
    "run_quality_gates": run_quality_gates,
    "deploy_to_public": deploy_to_public,
}


def _make_jsonrpc_result(req_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _make_jsonrpc_error(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": code, "message": message},
    }


def _tool_text_response(payload: Any, is_error: bool = False) -> dict[str, Any]:
    return {
        "content": [
            {
                "type": "text",
                "text": json.dumps(payload, ensure_ascii=False, indent=2),
            }
        ],
        "isError": is_error,
    }


def handle_jsonrpc_request(request: dict[str, Any]) -> Optional[dict[str, Any]]:
    """处理单条 MCP JSON-RPC 2.0 请求；通知消息返回 None。"""
    if not isinstance(request, dict):
        return _make_jsonrpc_error(None, -32600, "Invalid Request")

    method = request.get("method")
    req_id = request.get("id")
    has_id = "id" in request and req_id is not None

    if not isinstance(method, str) or not method:
        return _make_jsonrpc_error(req_id, -32600, "Invalid Request: missing method")

    # 任何通知（无 id 或 notifications/*）均不返回响应
    if not has_id or method == "notifications/initialized" or method.startswith("notifications/"):
        return None

    params = request.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        return _make_jsonrpc_error(req_id, -32602, "Invalid params: expected object")

    if method == "initialize":
        client_version = params.get("protocolVersion")
        protocol_version = (
            client_version
            if isinstance(client_version, str) and client_version.strip()
            else DEFAULT_PROTOCOL_VERSION
        )
        return _make_jsonrpc_result(
            req_id,
            {
                "protocolVersion": protocol_version,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        )

    if method == "ping":
        return _make_jsonrpc_result(req_id, {})

    if method == "tools/list":
        return _make_jsonrpc_result(req_id, {"tools": TOOLS_SPEC})

    if method == "tools/call":
        tool_name = params.get("name")
        arguments = params.get("arguments")
        if arguments is None:
            arguments = {}
        if not isinstance(tool_name, str) or not tool_name:
            return _make_jsonrpc_result(
                req_id,
                _tool_text_response({"ok": False, "error": "缺少有效的 tool name"}, is_error=True),
            )
        handler = TOOL_HANDLERS.get(tool_name)
        if handler is None:
            return _make_jsonrpc_result(
                req_id,
                _tool_text_response(
                    {"ok": False, "error": f"Unknown tool: {tool_name}"}, is_error=True
                ),
            )
        if not isinstance(arguments, dict):
            return _make_jsonrpc_result(
                req_id,
                _tool_text_response(
                    {"ok": False, "error": "arguments 必须为 JSON 对象"}, is_error=True
                ),
            )
        try:
            tool_result = handler(**arguments)
            return _make_jsonrpc_result(
                req_id, _tool_text_response(tool_result, is_error=False)
            )
        except Exception as exc:
            _log_err(f"tool {tool_name} failed: {exc}")
            return _make_jsonrpc_result(
                req_id,
                _tool_text_response({"ok": False, "error": str(exc)}, is_error=True),
            )

    return _make_jsonrpc_error(req_id, -32601, f"Method not found: {method}")


def serve_stdio() -> None:
    """运行 Stdio newline-delimited JSON-RPC 2.0 主循环。"""
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            _log_err(f"JSON parse error: {exc}")
            err_resp = _make_jsonrpc_error(None, -32700, f"Parse error: {exc}")
            sys.stdout.write(json.dumps(err_resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
            continue

        resp = handle_jsonrpc_request(req)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    serve_stdio()
