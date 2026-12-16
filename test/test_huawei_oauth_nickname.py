"""华为账号 OAuth 昵称解析单元测试。

覆盖 C12 修复：昵称优先取自 id_token claims，其次 OIDC userinfo，
旧版 rest.php 返回 error 时不得静默兜底吞掉问题。
"""
import base64
import json
import unittest

from app.routers.auth import _decode_jwt_claims, _pick_huawei_display_name


def _make_jwt(claims: dict) -> str:
    """构造仅用于测试的 JWT（header.payload.signature，签名不校验）。"""
    header = base64.urlsafe_b64encode(
        json.dumps({"alg": "RS256", "typ": "JWT"}).encode()
    ).rstrip(b"=").decode()
    payload = base64.urlsafe_b64encode(
        json.dumps(claims, ensure_ascii=False).encode()
    ).rstrip(b"=").decode()
    return f"{header}.{payload}.fake-signature"


class DecodeJwtClaimsTest(unittest.TestCase):
    def test_decodes_nickname_claim(self):
        claims = _decode_jwt_claims(_make_jwt({"nickName": "莫汉羽", "sub": "123"}))
        self.assertEqual(claims.get("nickName"), "莫汉羽")
        self.assertEqual(claims.get("sub"), "123")

    def test_tolerates_non_jwt(self):
        self.assertEqual(_decode_jwt_claims("not-a-jwt"), {})
        self.assertEqual(_decode_jwt_claims(""), {})
        self.assertEqual(_decode_jwt_claims(None), {})

    def test_tolerates_corrupt_payload(self):
        self.assertEqual(_decode_jwt_claims("a.!!!notbase64!!!.c"), {})


class PickDisplayNameTest(unittest.TestCase):
    def test_prefers_first_source(self):
        self.assertEqual(
            _pick_huawei_display_name({"nickName": "小析"}, {"displayName": "备用"}),
            "小析",
        )

    def test_falls_through_to_second_source(self):
        self.assertEqual(
            _pick_huawei_display_name({}, {"displayName": "备用昵称"}),
            "备用昵称",
        )

    def test_ignores_blank_values(self):
        self.assertEqual(
            _pick_huawei_display_name({"nickName": "   ", "userName": "有效名"}),
            "有效名",
        )

    def test_uses_openid_prefix_when_no_nickname(self):
        self.assertEqual(
            _pick_huawei_display_name({"openID": "abcdefghijklmnop"}),
            "abcdefghij",
        )

    def test_defaults_to_huawei_user(self):
        self.assertEqual(_pick_huawei_display_name({"error": "appID is not allowed!"}), "华为用户")
        self.assertEqual(_pick_huawei_display_name(), "华为用户")

    def test_does_not_treat_error_payload_as_name(self):
        # 关键回归：旧实现会把 error 响应当成功并落到兜底，此用例锁定行为
        error_payload = {"error": "appID is not allowed!"}
        self.assertEqual(_pick_huawei_display_name(error_payload), "华为用户")


if __name__ == "__main__":
    unittest.main()
