import unittest

from deepagent_app.platform_config import (
    DEFAULT_SUMMARY_KEEP,
    DEFAULT_SUMMARY_TRIGGER,
    LEGACY_SUMMARY_KEEP,
    LEGACY_SUMMARY_TRIGGER,
    SummaryConfig,
    effective_summary_config,
)


class SummaryConfigTests(unittest.TestCase):
    def test_new_defaults_are_token_only(self):
        config = SummaryConfig()
        effective = effective_summary_config(config)

        self.assertEqual(effective["trigger"], DEFAULT_SUMMARY_TRIGGER)
        self.assertEqual(effective["keep"], DEFAULT_SUMMARY_KEEP)
        self.assertEqual(effective["trim_tokens_to_summarize"], 4_000)

    def test_legacy_defaults_are_migrated(self):
        effective = effective_summary_config(
            {
                "trigger": LEGACY_SUMMARY_TRIGGER,
                "keep": LEGACY_SUMMARY_KEEP,
                "trim_tokens_to_summarize": 4_000,
            }
        )

        self.assertEqual(effective["trigger"], DEFAULT_SUMMARY_TRIGGER)
        self.assertEqual(effective["keep"], DEFAULT_SUMMARY_KEEP)

    def test_custom_message_trigger_is_preserved(self):
        custom = {
            "enabled": True,
            "trigger": {"tokens": 800_000, "messages": 200},
            "keep": ["fraction", 0.2],
            "trim_tokens_to_summarize": 8_000,
            "summary_prompt": "Keep decisions and file paths.",
            "truncate_args_settings": {"trigger": ["messages", 50]},
        }

        self.assertEqual(effective_summary_config(custom), custom)

    def test_disabled_summary_is_explicit(self):
        effective = effective_summary_config({"enabled": False})

        self.assertFalse(effective["enabled"])
        self.assertEqual(effective["trigger"], DEFAULT_SUMMARY_TRIGGER)


if __name__ == "__main__":
    unittest.main()
