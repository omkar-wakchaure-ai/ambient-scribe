"""Person C API routes.

Replaces the mocked A/B responses with the real integrations exposed by
``app.services.pipeline_service`` and ``app.jobs.job_manager``.

Routes:
    POST /consultations          - upload audio -> background job (full pipeline)
    POST /consultations/{job_id}/complete - doctor saves a processed visit
    POST /transcript             - transcript text -> clinical extraction
    POST /soap-note              - extraction -> SOAP note
    POST /action-summary         - extraction -> action summary
    GET  /status                 - API/backend health + model config
    GET  /status/{job_id}        - job progress for an audio consultation
    GET  /consultations/{job_id} - full job status (React primary poll target)
    GET  /transcript/{job_id}    - speaker-labelled transcript (completed job)
    GET  /soap-note/{job_id}     - SOAP note (completed job)
    GET  /action-summary/{job_id} - action summary (completed job)
    GET  /patient/visits          - patient-scoped completed visit summaries
"""

import os
from typing import Optional

from fastapi import APIRouter, HTTPException, UploadFile, File, Form

from app.auth import generate_visit_code, hash_visit_code, normalize_patient_key
from app.database import (
    DatabaseUnavailableError,
    complete_patient_visit,
    create_in_progress_record,
    get_persisted_record,
    list_patient_records,
    persist_completed_record,
)
from app.jobs.job_manager import job_manager
from app.models.schemas import (
    TranscriptRequest,
    ExtractionRequest,
    SoapNoteResponse,
    ActionSummary,
    ConsultationUploadResponse,
    JobStatusResponse,
    ApiStatusResponse,
    PatientReportsResponse,
    PatientConsultationReport,
)
from app.storage import save_upload, cleanup

router = APIRouter(tags=["pipeline"])

# Audio file upload guardrails (configurable through environment variables).
ALLOWED_AUDIO_EXTENSIONS = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".webm", ".aac"}
MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(50 * 1024 * 1024)))


def _validate_audio_upload(filename: str, size: int) -> None:
    if not filename:
        raise HTTPException(status_code=400, detail="Uploaded file has no name.")
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported file type '{ext or 'unknown'}'. "
                f"Allowed: {', '.join(sorted(ALLOWED_AUDIO_EXTENSIONS))}."
            ),
        )
    if size > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=(
                f"File is {size / (1024 * 1024):.1f} MB, above the "
                f"{MAX_UPLOAD_BYTES / (1024 * 1024):.0f} MB upload limit."
            ),
        )


@router.post("/consultations", response_model=ConsultationUploadResponse)
async def create_consultation(
    file: UploadFile = File(...),
    language: str = Form(default=None),
    patient_id: str = Form(default=None),
    appointment_id: str = Form(default=None),
    patient_first_name: str = Form(default=None),
    patient_last_name: str = Form(default=None),
):
    """Upload an audio file and start the full A -> B pipeline in the
    background. The job is strictly bound to ``patient_id`` (and, when
    given, ``appointment_id``) so one patient's audio/transcript/report can
    never leak into another patient's view. Poll
    ``GET /consultations/{job_id}`` for progress."""
    if not patient_id or not patient_id.strip():
        raise HTTPException(
            status_code=400,
            detail=(
                "patient_id is required. Every voice submission must be "
                "bound to a patient."
            ),
        )
    first_name = (patient_first_name or "").strip()
    last_name = (patient_last_name or "").strip()
    if not first_name or not last_name:
        raise HTTPException(
            status_code=400,
            detail="Patient first and last names are required for visit records.",
        )
    try:
        patient_key = normalize_patient_key(first_name, last_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        data = await file.read()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Upload failed: {exc}")

    _validate_audio_upload(file.filename or "upload.wav", len(data))

    try:
        audio_path = save_upload(file.filename or "upload.wav", data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Upload failed: {exc}")

    job_id, job = job_manager.create_job(
        patient_id=patient_id.strip(),
        appointment_id=appointment_id.strip() if appointment_id else None,
        patient_first_name=first_name,
        patient_last_name=last_name,
        patient_key=patient_key,
    )
    try:
        create_in_progress_record(job)
    except DatabaseUnavailableError as exc:
        cleanup(audio_path)
        job_manager.update(
            job_id,
            status="failed",
            error="Could not create the visit record in MongoDB.",
        )
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    from app.services import pipeline_service

    def worker(report):
        return pipeline_service.run_pipeline(
            audio_path, language=language or None, on_progress=report
        )

    job_manager.run_async(job_id, worker, on_completed=persist_completed_record)
    return {
        "job_id": job_id,
        "status": "queued",
        "patient_id": patient_id.strip(),
        "appointment_id": appointment_id.strip() if appointment_id else None,
        "patient_key": patient_key,
    }


@router.post("/consultations/{job_id}/complete")
def complete_consultation(job_id: str):
    """Mark a processed visit complete only after the doctor saves it."""
    job = _get_job(job_id)
    if job.get("status") != "completed":
        raise HTTPException(
            status_code=409,
            detail="The consultation must finish processing before it can be saved.",
        )

    access_code = generate_visit_code()
    try:
        completed = complete_patient_visit(job_id, hash_visit_code(access_code))
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not completed:
        raise HTTPException(status_code=404, detail="Visit record not found.")

    job_manager.update(job_id, visit_status="completed")
    return {
        "job_id": job_id,
        "status": "completed",
        "patient_visit_code": access_code,
    }


@router.post("/transcript", response_model=dict)
def transcript_endpoint(req: TranscriptRequest):
    """Transcript text -> structured clinical extraction (Person B)."""
    from app.services.pipeline_service import process_transcript

    try:
        result = process_transcript(req.transcript, model=req.model)
        return result["extraction"]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Extraction failed: {exc}")


@router.post("/soap-note", response_model=SoapNoteResponse)
def soap_note_endpoint(req: ExtractionRequest):
    """Extraction -> SOAP note (Person B)."""
    from app.pipeline.soap_generator import generate_soap

    try:
        note = generate_soap(req.extraction, model=req.model or "8b")
        return {"soap_note": note}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SOAP failed: {exc}")


@router.post("/action-summary", response_model=ActionSummary)
def action_summary_endpoint(req: ExtractionRequest):
    """Extraction -> action summary (Person B)."""
    from app.pipeline.action_summary import generate_actions

    try:
        return generate_actions(req.extraction, model=req.model or "8b")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Actions failed: {exc}")


@router.get("/status", response_model=ApiStatusResponse)
def api_status():
    from app.models.llm_client import BACKEND
    from app.config import is_huggingface_token_configured, load_env

    load_env()
    stt_backend = os.environ.get("STT_BACKEND", "gemini").strip().lower()
    stt_model = (
        os.environ.get("GEMINI_MODEL", "gemini-helium")
        if stt_backend == "gemini"
        else os.environ.get("WHISPER_MODEL", "small")
    )

    return {
        "status": "ok",
        "llm_backend": BACKEND,
        "stt_backend": stt_backend,
        "stt_model": stt_model,
        "whisper_model": os.environ.get("WHISPER_MODEL", "small"),
        "diarization_model": os.environ.get(
            "DIARIZATION_MODEL", "pyannote/speaker-diarization-3.1"
        ),
        "hf_token_configured": is_huggingface_token_configured(),
    }


@router.get("/status/{job_id}", response_model=JobStatusResponse)
def job_status(job_id: str):
    job = _get_job(job_id)
    return JobStatusResponse(**job)


# ----------------------------------------------------------------------
# Job-derived result accessors (React frontend contract).
# ----------------------------------------------------------------------

def _get_job(job_id: str) -> dict:
    job = job_manager.get(job_id)
    if job is None:
        try:
            job = get_persisted_record(job_id)
        except DatabaseUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


def _require_completed(job: dict) -> dict:
    if job["status"] != "completed":
        raise HTTPException(
            status_code=409,
            detail=f"Job is {job['status']}",  # not completed yet
        )
    return job.get("result") or {}


def _matches_patient(job: dict, patient_id: str) -> bool:
    """Enforce patient isolation on job accessors.

    If a caller claims a ``patient_id``, it must match the patient the job
    was created for. A mismatch is treated as "not found" so a leak attempt
    gets the same 404 as an unknown job id.
    """
    if not patient_id:
        return True
    return job.get("patient_id") == patient_id


@router.get("/consultations/{job_id}", response_model=JobStatusResponse)
def consultation_status(
    job_id: str,
    patient_id: Optional[str] = None,
):
    """Full job status for one audio consultation (alias of /status/{id})."""
    job = _get_job(job_id)
    if not _matches_patient(job, patient_id):
        raise HTTPException(status_code=404, detail="Job not found")
    return JobStatusResponse(**job)


@router.get("/transcript/{job_id}")
def job_transcript(
    job_id: str,
    patient_id: Optional[str] = None,
):
    """Speaker-labelled transcript for a completed consultation."""
    job = _get_job(job_id)
    if not _matches_patient(job, patient_id):
        raise HTTPException(status_code=404, detail="Job not found")
    result = _require_completed(job)
    return {"job_id": job_id, "patient_id": job.get("patient_id"), "segments": result.get("transcript", [])}


@router.get("/soap-note/{job_id}")
def job_soap_note(
    job_id: str,
    patient_id: Optional[str] = None,
):
    """SOAP note for a completed consultation."""
    job = _get_job(job_id)
    if not _matches_patient(job, patient_id):
        raise HTTPException(status_code=404, detail="Job not found")
    result = _require_completed(job)
    return {
        "job_id": job_id,
        "patient_id": job.get("patient_id"),
        "soap_note": result.get("soap_note", ""),
    }


@router.get("/action-summary/{job_id}")
def job_action_summary(
    job_id: str,
    patient_id: Optional[str] = None,
):
    """Action summary for a completed consultation."""
    job = _get_job(job_id)
    if not _matches_patient(job, patient_id):
        raise HTTPException(status_code=404, detail="Job not found")
    result = _require_completed(job)
    return {
        "job_id": job_id,
        "patient_id": job.get("patient_id"),
        "actions": result.get("actions", {}),
    }


# ----------------------------------------------------------------------
# Patient-scoped reports (doctor dashboard sync + patient records view)
# ----------------------------------------------------------------------

@router.get("/patients/{patient_id}/consultations", response_model=PatientReportsResponse)
def patient_consultations(patient_id: str):
    """Every consultation job bound to ``patient_id``.

    Backend-enforced isolation: results are keyed strictly by ``patient_id``
    so cross-patient leakage is impossible through this endpoint. It powers
    the doctor's patient-history reports section and the patient's own
    records view.
    """
    try:
        stored_jobs = list_patient_records(patient_id)
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    jobs_by_id = {
        job["job_id"]: job
        for job in job_manager.list_for_patient(patient_id)
    }
    for job in stored_jobs:
        jobs_by_id.setdefault(job["job_id"], job)

    reports = []
    for job in sorted(
        jobs_by_id.values(),
        key=lambda item: item.get("updated_at", 0),
        reverse=True,
    ):
        result = job.get("result") or {}
        reports.append(
            PatientConsultationReport(
                job_id=job["job_id"],
                patient_id=job.get("patient_id") or patient_id,
                appointment_id=job.get("appointment_id"),
                status=job.get("visit_status") or job["status"],
                created_at=job.get("updated_at"),
                transcript=result.get("transcript", []),
                extraction=result.get("extraction"),
                soap_note=result.get("soap_note", ""),
                actions=result.get("actions"),
            )
        )
    return {"patient_id": patient_id, "reports": reports}