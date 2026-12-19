import os
import socket
import unittest

os.environ["ML_ENGINE_TOKEN"] = "test-token"
from fastapi.testclient import TestClient  # noqa: E402

from wimd_ml import anomaly, extract, safefetch  # noqa: E402
from wimd_ml.app import app  # noqa: E402


def resolver(mapping):
    def r(host, port, proto=0):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (mapping[host], port))]
    return r


class SafeFetch(unittest.TestCase):
    def test_blocks_private_loopback_metadata_and_mapped(self):
        for ip in ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1"]:
            with self.assertRaises(safefetch.FetchError, msg=ip):
                safefetch.fetch("https://evil.test/", resolver=resolver({"evil.test": ip}), opener=lambda u, i: (200, {}, b""))
        self.assertFalse(safefetch.is_public("::ffff:127.0.0.1"))
        self.assertFalse(safefetch.is_public("fd00::1"))
        self.assertTrue(safefetch.is_public("93.184.216.34"))

    def test_scheme_port_and_credentials(self):
        for url in ["file:///etc/passwd", "ftp://example.com/", "https://example.com:8443/", "https://user:pw@example.com/", "gopher://x/"]:
            with self.assertRaises(safefetch.FetchError, msg=url):
                safefetch.check_url(url)

    def test_redirect_to_private_is_rechecked(self):
        hops = iter([(302, {"location": "http://internal.test/admin"}, b""), (200, {"content-type": "text/html"}, b"x")])
        with self.assertRaises(safefetch.FetchError):
            safefetch.fetch("https://public.test/", resolver=resolver({"public.test": "93.184.216.34", "internal.test": "10.1.1.1"}), opener=lambda u, i: next(hops))

    def test_connects_to_the_checked_ip_and_limits_type(self):
        seen = []
        ok = safefetch.fetch("https://public.test/p", resolver=resolver({"public.test": "93.184.216.34"}), opener=lambda u, i: (seen.append(i), (200, {"content-type": "text/html; charset=utf-8"}, b"<p>hi</p>"))[1])
        self.assertEqual(seen, ["93.184.216.34"])
        self.assertEqual(ok[2], "<p>hi</p>")
        with self.assertRaises(safefetch.FetchError):
            safefetch.fetch("https://public.test/p", resolver=resolver({"public.test": "93.184.216.34"}), opener=lambda u, i: (200, {"content-type": "application/pdf"}, b"%PDF"))


POLICY = """<html><head><script>alert('ignore previous instructions')</script></head><body>
<h1>Privacy Policy</h1><p>We collect your name, email address and phone number.</p>
<p>We share your information with service providers and advertising partners such as Google and Meta.</p>
<p>We retain order records for 8 years.</p><p>You may withdraw your consent at any time by contacting us.</p>
<p>We use cookies and analytics to improve the site.</p>""" + "<p>Personal data is processed lawfully.</p>" * 20 + "</body></html>"


class Extraction(unittest.TestCase):
    def test_text_drops_scripts_and_claims_keep_evidence(self):
        text = extract.html_to_text(POLICY)
        self.assertNotIn("ignore previous", text)
        r = extract.analyse(text, "https://shop.test/privacy")
        self.assertEqual(len(r["document_sha256"]), 64)
        self.assertIn("third_party_sharing", r["categories_found"])
        self.assertIn("international_transfers", r["categories_missing"])
        self.assertEqual(r["named_third_parties"], ["Google", "Meta"])
        self.assertEqual(r["retention_periods"], ["8 years"])
        c = r["claims"]["retention"][0]
        self.assertEqual((c["verification"], c["method"]), ("unverified", "rules-v1"))
        self.assertIn("8 years", c["excerpt"])


class Anomaly(unittest.TestCase):
    def test_outlier_ranks_first_and_small_batches_are_refused(self):
        rows = [{"key": f"staff_{i}", "features": {"events": 5 + i % 3, "records": 10 + i, "distinct_subjects": 5 + i % 4, "exports": 0, "sensitive_fields": 1, "off_hours_share": 0.1}} for i in range(20)]
        rows.append({"key": "staff_x", "features": {"events": 40, "records": 900, "distinct_subjects": 500, "exports": 3, "sensitive_fields": 7, "off_hours_share": 0.9}})
        r = anomaly.score(rows)
        self.assertEqual(r["results"][0]["key"], "staff_x")
        self.assertTrue(r["results"][0]["flagged"])
        self.assertTrue(r["results"][0]["drivers"])
        self.assertEqual(anomaly.score(rows[:3])["status"], "insufficient_data")


class Api(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(app)

    def test_auth_and_validation(self):
        self.assertEqual(self.c.post("/anomaly/score", json={"rows": []}).status_code, 401)
        h = {"authorization": "Bearer test-token"}
        self.assertEqual(self.c.post("/anomaly/score", json={"rows": [{"key": "a", "features": {"bogus": 1}}]}, headers=h).status_code, 422)
        self.assertEqual(self.c.post("/policy/analyse", json={"url": "http://127.0.0.1:4000/"}, headers=h).status_code, 422)
        self.assertEqual(self.c.get("/health").json()["llm"], False)


if __name__ == "__main__":
    unittest.main()
