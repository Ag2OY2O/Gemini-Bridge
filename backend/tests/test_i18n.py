"""Unit tests for shared UI language preference & Native Messaging sync."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from gemini_bridge import native_host
from gemini_bridge.i18n import (
    SUPPORTED_LANGS,
    detect_system_lang,
    load_ui_lang_pref,
    normalize_lang_pref,
    resolve_lang,
    save_ui_lang_pref,
)


class I18nTests(unittest.TestCase):
    def test_normalize_lang_pref(self):
        self.assertEqual(normalize_lang_pref(None), "auto")
        self.assertEqual(normalize_lang_pref("auto"), "auto")
        self.assertEqual(normalize_lang_pref("zh"), "zh-CN")
        self.assertEqual(normalize_lang_pref("zh_CN"), "zh-CN")
        self.assertEqual(normalize_lang_pref("zh-Hans"), "zh-CN")
        self.assertEqual(normalize_lang_pref("en-US"), "en")
        self.assertEqual(normalize_lang_pref("fr-FR"), "auto")
        with self.assertRaises(ValueError):
            normalize_lang_pref("fr-FR", strict=True)

    def test_detect_system_lang_from_env(self):
        with patch("sys.platform", "linux"), patch.dict(os.environ, {"LC_ALL": "zh_CN.UTF-8"}, clear=True):
            self.assertEqual(detect_system_lang(), "zh-CN")
            self.assertEqual(resolve_lang("auto"), "zh-CN")
            self.assertEqual(resolve_lang("en"), "en")
        with patch("sys.platform", "linux"), patch.dict(os.environ, {"LC_ALL": "", "LC_MESSAGES": "", "LANG": "en_US.UTF-8"}, clear=True):
            self.assertEqual(detect_system_lang(), "en")
            self.assertEqual(resolve_lang("auto"), "en")
            self.assertEqual(resolve_lang("zh-CN"), "zh-CN")

    def test_native_host_prefs_set_language_works_offline(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            self.assertEqual(load_ui_lang_pref(state), "auto")

            reply = native_host.dispatch({"v": 1, "op": "prefs.setLanguage", "lang": "en"}, directory=state)
            self.assertTrue(reply["ok"])
            self.assertEqual(reply["data"]["uiLanguage"]["pref"], "en")
            self.assertEqual(reply["data"]["uiLanguage"]["effective"], "en")
            self.assertEqual(reply["data"]["uiLanguage"]["supported"], list(SUPPORTED_LANGS))

            dash = native_host.dispatch({"v": 1, "op": "dashboard.get"}, directory=state)
            self.assertTrue(dash["ok"])
            self.assertTrue(dash["data"]["capabilities"]["uiLanguage"])
            self.assertEqual(dash["data"]["uiLanguage"]["pref"], "en")
            self.assertEqual(dash["data"]["uiLanguage"]["effective"], "en")

            save_ui_lang_pref(state, "zh-CN")
            self.assertEqual(load_ui_lang_pref(state), "zh-CN")

            bad = native_host.dispatch({"v": 1, "op": "prefs.setLanguage", "lang": "xx-XX"}, directory=state)
            self.assertFalse(bad["ok"])
            self.assertEqual(bad["error"]["code"], "invalid_request")


if __name__ == "__main__":
    unittest.main()
