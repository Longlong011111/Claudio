from fastapi import FastAPI

app = FastAPI(title="Claudio Taste Service")

@app.get("/health")
def health():
    return {"status": "ok"}
