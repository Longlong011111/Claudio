from fastapi import FastAPI

app = FastAPI(title="Claudio Taste Service")

@app.get("/health")
def health():
    return {"status": "ok"}

from pydantic import BaseModel

class Candidate(BaseModel):
    song_id: str

class RankRequest(BaseModel):
    candidates: list[Candidate]
    context: dict = {}

@app.post("/rank")
def rank(req: RankRequest):
    ids = [c.song_id for c in req.candidates]
    return {
        "ordered": ids,
        "scores": [1.0] * len(ids),
        "explanations": [""] * len(ids),
    }
