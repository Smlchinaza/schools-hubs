from fastapi import FastAPI

app = FastAPI(title="Schools Hubs Extraction Service")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "extraction-service"}
