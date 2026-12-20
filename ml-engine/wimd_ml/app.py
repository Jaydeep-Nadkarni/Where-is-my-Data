"""ML engine HTTP API. Internal service: binds to 127.0.0.1 and requires a shared bearer token (ML_ENGINE_TOKEN)."""
import hmac
import os
import pathlib

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, field_validator

from . import anomaly, extract, llm, safefetch

app = FastAPI(title="Where is my Data? ML engine", docs_url=None, redoc_url=None, openapi_url=None)


def _token_from_env_file():
    """Falls back to ML_ENGINE_TOKEN in the repository's .env (same file the backend reads)."""
    try:
        for line in (pathlib.Path(__file__).resolve().parents[2] / ".env").read_text(encoding="utf-8").splitlines():
            if line.startswith("ML_ENGINE_TOKEN="):
                return line.split("=", 1)[1].strip()
    except OSError:
        pass
    return ""


TOKEN = os.environ.get("ML_ENGINE_TOKEN") or _token_from_env_file()


def auth(authorization: str = Header(default="")):
    if not TOKEN or not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "unauthorized")


class PolicyIn(BaseModel):
    url: str = Field(max_length=2000)


class Row(BaseModel):
    key: str = Field(max_length=200)
    features: dict[str, float]

    @field_validator("features")
    @classmethod
    def known(cls, v):
        bad = set(v) - set(anomaly.FEATURES)
        if bad:
            raise ValueError(f"unknown features {sorted(bad)}")
        return v


class AnomalyIn(BaseModel):
    rows: list[Row] = Field(max_length=5000)
    contamination: float = Field(default=0.1, gt=0, le=0.5)


@app.get("/health")
def health():
    l = llm.status()
    return {"ok": True, "extraction": llm.METHOD if l["enabled"] else "rules-v1", "fallback": "rules-v1", "anomaly": "IsolationForest", "llm": l}


@app.post("/policy/analyse", dependencies=[Depends(auth)])
def analyse(body: PolicyIn):
    try:
        final_url, ctype, raw = safefetch.fetch(body.url)
    except safefetch.FetchError as e:
        raise HTTPException(422, f"fetch refused: {e}")
    text = extract.html_to_text(raw) if "html" in ctype else extract.normalise(raw)
    if not extract.looks_like_policy(text):
        raise HTTPException(422, "document does not look like a privacy policy")
    result = extract.analyse(text, final_url)
    result["fetched_url"] = body.url
    return result


@app.post("/anomaly/score", dependencies=[Depends(auth)])
def score(body: AnomalyIn):
    return anomaly.score([r.model_dump() for r in body.rows], body.contamination)
