import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mcp_server import zhixi_ops_mcp


class ZhixiOpsMcpTests(unittest.TestCase):
    def test_jsonrpc_initialize_tools_list_and_unknown_tool(self):
        init_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "clientInfo": {"name": "test"}},
            }
        )
        self.assertIsNotNone(init_resp)
        assert init_resp is not None
        self.assertEqual(init_resp["result"]["protocolVersion"], "2025-03-26")
        self.assertEqual(init_resp["result"]["serverInfo"]["name"], "zhixi-ops")
        self.assertIn("tools", init_resp["result"]["capabilities"])

        notif_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {"jsonrpc": "2.0", "method": "notifications/initialized"}
        )
        self.assertIsNone(notif_resp)

        ping_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {"jsonrpc": "2.0", "id": 2, "method": "ping"}
        )
        self.assertEqual(ping_resp["result"], {})

        list_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {"jsonrpc": "2.0", "id": 3, "method": "tools/list"}
        )
        tools = list_resp["result"]["tools"]
        self.assertEqual(len(tools), 4)
        self.assertEqual(
            {t["name"] for t in tools},
            {
                "check_huawei_stack",
                "update_huawei_env",
                "run_quality_gates",
                "deploy_to_public",
            },
        )
        for tool in tools:
            self.assertIn("inputSchema", tool)

        unknown_tool_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "nonexistent_tool", "arguments": {}},
            }
        )
        self.assertTrue(unknown_tool_resp["result"]["isError"])
        err_payload = json.loads(unknown_tool_resp["result"]["content"][0]["text"])
        self.assertFalse(err_payload["ok"])
        self.assertIn("Unknown tool", err_payload["error"])

        unknown_method_resp = zhixi_ops_mcp.handle_jsonrpc_request(
            {"jsonrpc": "2.0", "id": 5, "method": "unknown/method"}
        )
        self.assertEqual(unknown_method_resp["error"]["code"], -32601)

    def test_update_huawei_env_whitelist_newline_roundtrip_and_masking(self):
        secret_key = "sk-super-secret-token-987654321"
        short_secret = "pw123"

        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            env_file = tmp_root / ".env"
            env_file.write_text(
                "# 保留注释\n"
                "LLM_PROVIDER=dashscope\n"
                "OPENAI_API_KEY=keep-me-untouched\n"
                "# 华为云配置\n"
                "HUAWEI_MAAS_API_KEY=old-key\n",
                encoding="utf-8",
            )

            with patch.object(zhixi_ops_mcp, "PROJECT_ROOT", tmp_root):
                # 1. 非白名单键拦截 + 合法键更新 + 注释保留 + 密钥脱敏
                res = zhixi_ops_mcp.update_huawei_env(
                    updates={
                        "LLM_PROVIDER": "huawei_maas",
                        "HUAWEI_MAAS_API_KEY": secret_key,
                        "HUAWEI_CLOUD_SK": short_secret,
                        "HUAWEI_CLOUD_REGION": "cn-north-4",
                        "EVIL_UNLISTED_KEY": "should-be-skipped",
                        "OPENAI_API_KEY": "must-not-overwrite",
                    },
                    scope="local",
                    dry_run=False,
                )

                self.assertTrue(res["ok"])
                self.assertEqual(
                    set(res["updated_keys"]),
                    {"LLM_PROVIDER", "HUAWEI_MAAS_API_KEY", "HUAWEI_CLOUD_SK", "HUAWEI_CLOUD_REGION"},
                )
                self.assertEqual(set(res["skipped_keys"]), {"EVIL_UNLISTED_KEY", "OPENAI_API_KEY"})

                serialized = json.dumps(res, ensure_ascii=False)
                self.assertNotIn(secret_key, serialized)
                self.assertNotIn(short_secret, serialized)
                self.assertEqual(res["masked_preview"]["LLM_PROVIDER"], "huawei_maas")
                self.assertEqual(res["masked_preview"]["HUAWEI_CLOUD_REGION"], "cn-north-4")
                self.assertEqual(res["masked_preview"]["HUAWEI_MAAS_API_KEY"], "sk-***21")
                self.assertEqual(res["masked_preview"]["HUAWEI_CLOUD_SK"], "***")

                updated_text = env_file.read_text(encoding="utf-8")
                self.assertIn("# 保留注释", updated_text)
                self.assertIn("# 华为云配置", updated_text)
                self.assertIn("OPENAI_API_KEY=keep-me-untouched", updated_text)
                self.assertIn("LLM_PROVIDER=huawei_maas", updated_text)
                self.assertIn(f"HUAWEI_MAAS_API_KEY={secret_key}", updated_text)
                self.assertIn("HUAWEI_CLOUD_REGION=cn-north-4", updated_text)
                self.assertNotIn("EVIL_UNLISTED_KEY", updated_text)

                backups = list(tmp_root.glob(".env.bak.*"))
                self.assertEqual(len(backups), 1)
                self.assertIn("LLM_PROVIDER=dashscope", backups[0].read_text(encoding="utf-8"))

                # 2. 换行注入拦截
                with self.assertRaises(ValueError):
                    zhixi_ops_mcp.update_huawei_env(
                        updates={"HUAWEI_MAAS_API_KEY": "abc\nMALICIOUS=1"},
                        scope="local",
                    )
                with self.assertRaises(ValueError):
                    zhixi_ops_mcp.update_huawei_env(
                        updates={"HUAWEI_CLOUD_AK": "abc\rMALICIOUS=1"},
                        scope="local",
                    )

    def test_check_huawei_stack_ready_count_and_diff(self):
        local_caps = {
            "llm_ready": True,
            "sis_ready": True,
            "ocr_ready": True,
            "celia_a2a_ready": True,
            "huawei_account_ready": False,
            "rds_ready": False,
            "redis_ready": False,
            "obs_ready": False,
            "llm_provider": "huawei_maas",
        }
        public_caps = {
            "llm_ready": True,
            "sis_ready": True,
            "ocr_ready": True,
            "celia_a2a_ready": True,
            "huawei_account_ready": True,
            "rds_ready": True,
            "redis_ready": False,
            "obs_ready": True,
            "llm_provider": "huawei_maas",
        }

        def fake_http_get(url: str, timeout_sec: float = 8.0, expect_json: bool = False):
            if url == "http://127.0.0.1:8000/system/capabilities":
                return {"url": url, "ok": True, "status": 200, "json": local_caps}
            if url == "http://47.93.38.7/system/capabilities":
                return {"url": url, "ok": False, "status": 404, "error": "HTTP 404"}
            if url == "http://47.93.38.7/api/proxy/system/capabilities":
                return {"url": url, "ok": True, "status": 200, "json": public_caps}
            if "agent-card" in url:
                return {"url": url, "ok": True, "status": 200, "json": {"name": "zhixi"}}
            return {"url": url, "ok": True, "status": 200}

        with patch.object(zhixi_ops_mcp, "_http_get", side_effect=fake_http_get):
            res = zhixi_ops_mcp.check_huawei_stack(targets=["local", "public"], include_systemd=False)

        self.assertTrue(res["all_healthy"])
        self.assertEqual(res["ready_count"]["local"], 4)
        self.assertEqual(res["ready_count"]["public"], 7)
        self.assertTrue(res["diff"]["comparable"])
        self.assertEqual(
            set(res["diff"]["differences"].keys()),
            {"huawei_account_ready", "rds_ready", "obs_ready"},
        )

    def test_deploy_to_public_dry_run_and_exclusions(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            (tmp_root / "app").mkdir(parents=True)
            (tmp_root / "app" / "main.py").write_text("# ok\n", encoding="utf-8")
            (tmp_root / ".env").write_text("SECRET=1\n", encoding="utf-8")
            (tmp_root / ".env.bak.123").write_text("SECRET=0\n", encoding="utf-8")
            (tmp_root / "frontend" / "node_modules" / "pkg").mkdir(parents=True)
            (tmp_root / "frontend" / "node_modules" / "pkg" / "index.js").write_text("", encoding="utf-8")
            (tmp_root / "frontend" / ".next").mkdir(parents=True)
            (tmp_root / "frontend" / ".next" / "build.json").write_text("{}", encoding="utf-8")
            (tmp_root / "local.db").write_text("db", encoding="utf-8")
            (tmp_root / "uploads").mkdir()
            (tmp_root / "uploads" / "a.txt").write_text("u", encoding="utf-8")

            candidates = [
                "app/main.py",
                ".env",
                ".env.bak.123",
                "frontend/node_modules/pkg/index.js",
                "frontend/.next/build.json",
                "local.db",
                "uploads/a.txt",
            ]
            with patch.object(zhixi_ops_mcp, "PROJECT_ROOT", tmp_root):
                res = zhixi_ops_mcp.deploy_to_public(paths=candidates, dry_run=True)

            self.assertTrue(res["ok"])
            self.assertTrue(res["dry_run"])
            self.assertEqual(res["synced_files"], ["app/main.py"])
            for excluded in (
                ".env",
                ".env.bak.123",
                "frontend/node_modules/pkg/index.js",
                "frontend/.next/build.json",
                "local.db",
                "uploads/a.txt",
            ):
                self.assertIn(excluded, res["excluded_files"])

    def test_run_quality_gates_error_tail_truncation(self):
        long_err = "\n".join(f"line-{i}" for i in range(1, 51))

        def fake_run(cmd, cwd, timeout=300):
            if "unittest" in cmd:
                return subprocess.CompletedProcess(
                    args=cmd,
                    returncode=1,
                    stdout="",
                    stderr=long_err + "\nRan 10 tests in 0.1s\nFAILED (failures=2)",
                )
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="ok", stderr="")

        with patch.object(zhixi_ops_mcp, "_run_subprocess", side_effect=fake_run):
            res = zhixi_ops_mcp.run_quality_gates(targets=["backend"], run_build=False)

        self.assertFalse(res["passed"])
        self.assertEqual(len(res["stages"]), 2)
        unittest_stage = res["stages"][1]
        self.assertFalse(unittest_stage["ok"])
        tail_lines = unittest_stage["error_tail"].splitlines()
        self.assertLessEqual(len(tail_lines), 20)
        self.assertEqual(len(tail_lines), 20)
        self.assertEqual(unittest_stage["counts"]["tests_run"], 10)
        self.assertEqual(unittest_stage["counts"]["failures"], 2)

    def test_deploy_to_public_low_mem_build_stops_backend_and_recovers(self):
        exec_calls: list[str] = []

        class FakeSftp:
            def stat(self, _p):
                return object()

            def mkdir(self, _p):
                pass

            def put(self, _src, _dst):
                pass

            def close(self):
                pass

        class FakeClient:
            def open_sftp(self):
                return FakeSftp()

            def close(self):
                pass

        def fake_exec(_client, cmd: str, timeout: int = 60):
            exec_calls.append(cmd)
            if "systemctl is-active" in cmd:
                return (0, "active\nactive\nactive\n", "")
            return (0, "ok\n", "")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            (tmp_root / "frontend").mkdir(parents=True)
            (tmp_root / "frontend" / "next.config.ts").write_text("export default {};\n", encoding="utf-8")

            with (
                patch.object(zhixi_ops_mcp, "PROJECT_ROOT", tmp_root),
                patch.object(
                    zhixi_ops_mcp,
                    "_get_ssh_config",
                    return_value={"host": "47.93.38.7", "port": 22, "user": "root", "remote_dir": "/opt/zhixi"},
                ),
                patch.object(zhixi_ops_mcp, "_open_ssh_client", return_value=FakeClient()),
                patch.object(zhixi_ops_mcp, "_exec_ssh", side_effect=fake_exec),
                patch.object(
                    zhixi_ops_mcp,
                    "_http_get",
                    side_effect=lambda url, **kwargs: {"url": url, "ok": True, "status": 200},
                ),
            ):
                res = zhixi_ops_mcp.deploy_to_public(
                    paths=["frontend/next.config.ts"],
                    rebuild_frontend=True,
                    restart_backend=False,
                    restart_frontend=True,
                    dry_run=False,
                )

        self.assertTrue(res["ok"])
        self.assertIn("systemctl stop zhixi-frontend zhixi-backend", exec_calls)
        build_cmds = [c for c in exec_calls if "next build --webpack" in c]
        self.assertEqual(len(build_cmds), 1)
        self.assertIn("NEXT_LOW_MEM=1", build_cmds[0])
        self.assertIn("--max-old-space-size=1024", build_cmds[0])
        self.assertIn("systemctl restart zhixi-backend", exec_calls)
        self.assertIn("systemctl restart zhixi-frontend", exec_calls)


if __name__ == "__main__":
    unittest.main()
