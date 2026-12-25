"""Fast CLI contract and cache tests, without starting a solver."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import regional

EXAMPLE = Path(__file__).with_name("example.json").read_bytes()


class CLITests(unittest.TestCase):
    def test_only_local_paths_and_bounded_unique_json(self):
        self.assertEqual(regional.validate_prefix("/api/regional/test-1/"), "/api/regional/test-1")
        for prefix in ("https://example.org", "/../sim", "//example.org", "/a/b?d", "foo", "/a;ls"):
            with self.assertRaises(ValueError):
                regional.validate_prefix(prefix)
        for raw in (b'{"slipM": 1, "slipM": 2}', b'', b' ' * 4097):
            with self.assertRaises(ValueError):
                regional.parse_request(raw)

    def test_invalid_input_stops_before_numerical_model(self):
        with patch("regional.model.run") as run:
            for bad in ({"latitude": -55}, {"magnitude": 9.3, "lengthKm": 10, "widthKm": 5},
                        {"longitude": '$(exit 1)'}, {"slipM": False}, {"mode": "other"}):
                request = regional.parse_request(EXAMPLE) | bad
                with self.assertRaises(ValueError):
                    regional.simulate(request, Path("."), "/api/regional/id")
            run.assert_not_called()

    def test_cache_binds_all_payloads_prefix_and_request(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prefix = "/api/regional/one"
            key = "a" * 64
            doc = {"simulationSha256": key}
            for attr, name in regional.FILES.items():
                raw = attr.encode()
                (root / name).write_bytes(raw)
                doc[attr] = {"url": prefix + "/" + name, "sha256": hashlib.sha256(raw).hexdigest()}
            with self.assertRaises(ValueError):
                regional.cached(root, prefix, key)
            (root / regional.NAME).write_text(json.dumps(doc))
            self.assertTrue(regional.cached(root, prefix, key))
            for invalid in [(prefix + "2", key), (prefix, "b" * 64)]:
                with self.assertRaises(ValueError):
                    regional.cached(root, *invalid)
            (root / "probes.json").write_bytes(b"bad")
            with self.assertRaises(ValueError):
                regional.cached(root, prefix, key)


if __name__ == "__main__":
    unittest.main()
