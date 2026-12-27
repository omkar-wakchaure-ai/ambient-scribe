"""Patient-scoped completed visit results."""

from fastapi import APIRouter, Depends, HTTPException

from app.auth import require_patient
from app.database import DatabaseUnavailableError, list_completed_patient_visits

router = APIRouter(tags=["patient"])


@router.get("/patient/visits")
def patient_visits(user: dict = Depends(require_patient)):
    try:
        visits = list_completed_patient_visits(
            user["patient_key"], user["patient_id"]
        )
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return {
        "visits": [
            {
                "job_id": visit["job_id"],
                "status": "completed",
                "completed_at": visit.get("completed_at"),
                "soap_summary": (visit.get("result") or {}).get("soap_note", ""),
                "actions": (visit.get("result") or {}).get("actions", {}),
            }
            for visit in visits
            if visit.get("status") == "completed"
        ]
    }
