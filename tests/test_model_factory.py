import unittest

from deepagent_app.model_factory import PROVIDER_CATALOG, _normalize_model_items, _provider_defaults


class ModelFactoryTests(unittest.TestCase):
    def test_deepseek_has_official_balance_endpoint(self):
        provider = _provider_defaults("deepseek")
        self.assertEqual(provider["balance_url"], "https://api.deepseek.com/user/balance")

    def test_unknown_provider_keeps_custom_provider_defaults(self):
        self.assertEqual(_provider_defaults("unknown"), PROVIDER_CATALOG[-1])

    def test_normalizes_openai_and_qwen_model_shapes(self):
        self.assertEqual(
            _normalize_model_items({"data": [{"id": "gpt-test", "owned_by": "openai"}]}),
            [{"id": "gpt-test", "owned_by": "openai", "name": "", "description": ""}],
        )
        self.assertEqual(
            _normalize_model_items({"output": {"models": [{"model": "qwen-plus", "provider": "qwen"}]}}),
            [{"id": "qwen-plus", "owned_by": "qwen", "name": "", "description": ""}],
        )

    def test_provider_balance_capability_is_explicit(self):
        self.assertTrue(_provider_defaults("deepseek").get("balance_url"))
        self.assertIn("控制台", _provider_defaults("qwen")["balance_note"])


if __name__ == "__main__":
    unittest.main()
