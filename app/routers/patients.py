"""Clinician-only patient registry endpoints."""

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.database import (
    DatabaseUnavailableError,
    create_patient_record,
    list_saved_patients,
)

router = APIRouter(tags=["patients"])


class PatientCreateRequest(BaseModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    age: Optional[int] = Field(default=None, ge=0, le=130)
    gender: Optional[str] = Field(default=None, max_length=50)
    phone: Optional[str] = Field(default=None, max_length=32)


@router.post("/patients", status_code=201)
def create_patient(request: PatientCreateRequest):
    first_name = request.first_name.strip()
    last_name = request.last_name.strip()
    if not first_name or not last_name:
        raise HTTPException(
            status_code=422, detail="First name and last name are required."
        )

    try:
        return create_patient_record(
            first_name=first_name,
            last_name=last_name,
            age=request.age,
            gender=request.gender,
            phone=request.phone,
        )
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/patients")
def get_patients():
    try:
        return list_saved_patients()
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
