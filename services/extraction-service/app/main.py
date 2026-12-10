from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Schools Hubs Extraction Service")


class ExtractionRequest(BaseModel):
    batch_id: str
    cells: list[dict[str, object]] = Field(default_factory=list)


class ExtractionResponse(BaseModel):
    batch_id: str
    confidence: float
    extracted: list[dict[str, object]]
    requires_review: bool


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "extraction-service"}


@app.post("/extract", response_model=ExtractionResponse)
def extract(request: ExtractionRequest) -> ExtractionResponse:
    confidences = [
        float(cell.get("confidence", 0.0))
        for cell in request.cells
        if isinstance(cell.get("confidence"), (int, float))
    ]
    confidence = min(confidences) if confidences else 0.0
    return ExtractionResponse(
        batch_id=request.batch_id,
        confidence=confidence,
        extracted=request.cells,
        requires_review=confidence < 0.85,
    )
