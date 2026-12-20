"""Privacy policy text extraction and clause classification.

Method: deterministic, transparent rules (keyword and phrase patterns per category) applied sentence by
sentence. An optional LLM (llm.py, D57) labels the same sentences when configured; rules are the fallback. Every claim keeps its source excerpt and the document hash, and every claim
is marked "unverified": it states what the policy says, not what the company does. Confidence is a rule
heuristic (how many independent cues matched), not a calibrated probability.
"""
import hashlib
import re
from html.parser import HTMLParser

CATEGORIES = {
    "data_collection": [r"\bwe (?:may )?collect\b", r"\binformation (?:we|you) (?:collect|provide)\b", r"\bpersonal (?:data|information) (?:we|that we) (?:collect|process)\b",
                        r"\b(?:name|e-?mail address|phone number|date of birth|ip address|device identifiers?|location data|payment (?:details|information))\b"],
    "purposes": [r"\bwe use (?:your|this|the) (?:personal )?(?:data|information)\b", r"\bfor the purposes? of\b", r"\bin order to\b", r"\bto (?:provide|improve|personali[sz]e|deliver) (?:our|the) (?:services?|products?)\b"],
    "third_party_sharing": [r"\b(?:share|disclose|sell|transfer)s? (?:your |personal |this )?(?:data|information)\b", r"\bthird[- ]part(?:y|ies)\b", r"\b(?:service providers?|partners?|affiliates?|advertisers?)\b"],
    "retention": [r"\bretain\b", r"\bretention\b", r"\b(?:keep|store) (?:your |personal )?(?:data|information) (?:for|as long as|until)\b", r"\bas long as (?:necessary|needed|required)\b", r"\b\d+\s*(?:days|months|years)\b"],
    "deletion": [r"\bdelet(?:e|ion|ed)\b", r"\berase|erasure\b", r"\bright to be forgotten\b", r"\bremove your (?:data|information|account)\b"],
    "consent_withdrawal": [r"\bwithdraw (?:your )?consent\b", r"\bopt[- ]out\b", r"\bunsubscribe\b", r"\bat any time\b.*\bconsent\b"],
    "cookies_tracking": [r"\bcookies?\b", r"\bpixels?\b", r"\bweb beacons?\b", r"\btracking technolog", r"\banalytics\b", r"\bsdks?\b"],
    "international_transfers": [r"\btransfer(?:red|s)? (?:outside|to other countries|internationally|across borders)\b", r"\binternational transfers?\b", r"\bstandard contractual clauses\b", r"\boutside (?:india|the eea|the european|your country)\b", r"\bcross[- ]border\b"],
    "security": [r"\bencrypt(?:ed|ion)?\b", r"\bsecurity measures\b", r"\b(?:safeguards?|protect your (?:data|information))\b", r"\baccess controls?\b"],
}
_COMPILED = {k: [re.compile(p, re.I) for p in v] for k, v in CATEGORIES.items()}

# Named third parties we can compare against observed tracker entities.
ENTITY_ALIASES = {
    "Google": ["google", "doubleclick", "google analytics", "youtube"], "Meta": ["meta", "facebook", "instagram"], "Microsoft": ["microsoft", "bing", "clarity", "linkedin"],
    "LinkedIn": ["linkedin"], "X": ["twitter", " x corp"], "Criteo": ["criteo"], "Hotjar": ["hotjar"], "Amazon": ["amazon"], "TikTok": ["tiktok", "bytedance"],
    "Mixpanel": ["mixpanel"], "Amplitude": ["amplitude"], "Twilio Segment": ["segment"], "Taboola": ["taboola"], "Outbrain": ["outbrain"], "CleverTap": ["clevertap"], "MoEngage": ["moengage"],
}


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template", "head"}
    BLOCK = {"p", "div", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "td"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        elif tag in self.BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1
        elif tag in self.BLOCK:
            self.out.append("\n")

    def handle_data(self, d):
        if not self.skip:
            self.out.append(d)


def html_to_text(html: str) -> str:
    p = _Text()
    p.feed(html)
    return normalise("".join(p.out))


def normalise(text: str) -> str:
    text = text.replace("\u00a0", " ")
    lines = [re.sub(r"[ \t]+", " ", l).strip() for l in text.splitlines()]
    return "\n".join(l for l in lines if l)


def sentences(text: str):
    for block in text.split("\n"):
        for s in re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])", block):
            s = s.strip()
            if 25 <= len(s) <= 600:
                yield s


def classify(sentence: str):
    out = {}
    for cat, pats in _COMPILED.items():
        hits = sum(1 for p in pats if p.search(sentence))
        if hits:
            out[cat] = hits
    return out


def analyse(text: str, source_url: str, max_per_category: int = 5, use_llm: bool = True):
    doc_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
    claims = {c: [] for c in CATEGORIES}
    lower = text.lower()
    sents = list(sentences(text))
    llm_labels, method, llm_note = None, "rules-v1", None
    if use_llm:
        from . import llm  # optional; falls back to rules on any failure
        if llm.config()["enabled"]:
            llm_labels = llm.classify_many(sents)
            if llm_labels is None:
                llm_note = "LLM unavailable; keyword rules used"
            else:
                method = llm.METHOD
                if len(llm_labels) < len(sents):
                    llm_note = f"LLM read {len(llm_labels)} of {len(sents)} sentences; keyword rules covered the rest"
    for i, s in enumerate(sents):
        rule_hits = classify(s)
        if llm_labels is not None and i in llm_labels:
            for cat in llm_labels[i]:
                if len(claims[cat]) < max_per_category:
                    # Confidence is not calibrated: higher when the keyword rules agree with the model.
                    claims[cat].append({"excerpt": s, "confidence": 0.8 if cat in rule_hits else 0.6, "method": method, "verification": "unverified"})
            continue
        for cat, hits in rule_hits.items():
            if len(claims[cat]) < max_per_category:
                claims[cat].append({"excerpt": s, "confidence": round(min(0.9, 0.45 + 0.15 * hits), 2), "method": "rules-v1", "verification": "unverified"})
    entities = sorted(e for e, al in ENTITY_ALIASES.items() if any(re.search(r"\b" + re.escape(a.strip()) + r"\b", lower) for a in al))
    retention_periods = sorted(set(m.group(0) for m in re.finditer(r"\b\d+\s*(?:days|months|years)\b", lower)))[:10]
    return {
        "source_url": source_url, "document_sha256": doc_hash, "characters": len(text), "method": method, "method_note": llm_note,
        "claims": claims, "categories_found": sorted(c for c, v in claims.items() if v), "categories_missing": sorted(c for c, v in claims.items() if not v),
        "named_third_parties": entities, "retention_periods": retention_periods,
    }


def looks_like_policy(text: str) -> bool:
    t = text.lower()
    return ("privacy" in t or "personal data" in t or "personal information" in t) and len(t) > 500
