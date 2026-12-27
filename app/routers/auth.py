"""Clinician and patient login endpoints."""

import hmac

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import (
    _auth_settings,
    _signing_key,
    create_access_token,
    hash_visit_code,
    normalize_email,
    normalize_patient_key,
    require_authenticated_user,
    verify_password,
)
from app.database import DatabaseUnavailableError, consume_patient_visit_code

router = APIRouter(prefix="/auth", tags=["authentication"])


class DoctorLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=512)


class PatientLoginRequest(BaseModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    visit_code: str = Field(min_length=12, max_length=32)


@router.post("/doctor/login")
def doctor_login(request: DoctorLoginRequest):
    settings = _auth_settings()
    if settings is None:
        raise HTTPException(
            status_code=503, detail="Doctor authentication is not configured."
        )

    configured_email, password_hash, signing_key = settings
    submitted_email = normalize_email(request.email)
    email_matches = hmac.compare_digest(
        submitted_email.encode("utf-8"), configured_email.encode("utf-8")
    )
    password_matches = verify_password(request.password, password_hash)
    if not (email_matches and password_matches):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")

    return {
        "access_token": create_access_token(configured_email, signing_key),
        "token_type": "bearer",
        "user": {
            "email": configured_email,
            "role": "doctor",
            "name": "Doctor",
        },
    }


@router.post("/patient/login")
def patient_login(request: PatientLoginRequest):
    try:
        patient_key = normalize_patient_key(request.first_name, request.last_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    signing_key = _signing_key()
    if signing_key is None:
        raise HTTPException(status_code=503, detail="Authentication is not configured.")

    try:
        matched_visit = consume_patient_visit_code(
            patient_key, hash_visit_code(request.visit_code)
        )
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if matched_visit is None:
        raise HTTPException(
            status_code=404,
            detail="No completed visit records found for this patient.",
        )

    patient_id = matched_visit.get("patient_id")
    if not patient_id:
        raise HTTPException(
            status_code=500, detail="The completed visit has no patient identifier."
        )
    token = create_access_token(
        patient_key,
        signing_key,
        role="patient",
        patient_key=patient_key,
        patient_id=patient_id,
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "role": "patient",
            "patient_key": patient_key,
            "name": f"{request.first_name.strip()} {request.last_name.strip()}",
        },
    }


@router.get("/me")
def current_user(user: dict = Depends(require_authenticated_user)):
    if user["role"] == "doctor":
        return {
            "user": {
                "email": user["sub"],
                "role": "doctor",
                "name": "Doctor",
            }
        }
    return {
        "user": {
            "role": "patient",
            "patient_key": user["patient_key"],
            "name": user["patient_key"].replace("_", " ").title(),
        }
    }
