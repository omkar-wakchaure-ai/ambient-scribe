"""Shared MongoDB persistence for consultation visit records."""

import os
import time
from typing import Optional
from uuid import uuid4

from fastapi.encoders import jsonable_encoder
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import PyMongoError

from app.auth import normalize_patient_key
from app.config import load_env

load_env()
MONGODB_URI = os.environ.get("MONGODB_URI")
if MONGODB_URI:
    MONGODB_URI = MONGODB_URI.strip()

# MongoClient is thread-safe and maintains its own connection pool.
client = MongoClient(
    MONGODB_URI or "mongodb://localhost:27017",
    serverSelectionTimeoutMS=5000,
)
db = client["ambient_scribe_db"]
records_collection = db["records"]
patients_collection = db["patients"]


class DatabaseUnavailableError(RuntimeError):
    """Raised when a configured MongoDB instance cannot serve a request."""


def _require_mongodb() -> None:
    if not MONGODB_URI:
        raise DatabaseUnavailableError(
            "MONGODB_URI is not configured; consultation records cannot be stored."
        )


def create_patient_record(
    first_name: str,
    last_name: str,
    age: Optional[int] = None,
    gender: Optional[str] = None,
    phone: Optional[str] = None,
) -> dict:
    """Create a patient record with a stable id for linked consultations."""
    _require_mongodb()
    first = first_name.strip()
    last = last_name.strip()
    patient_id = str(uuid4())
    document = {
        "_id": patient_id,
        "patient_id": patient_id,
        "first_name": first,
        "last_name": last,
        "full_name": f"{first} {last}",
        "patient_key": normalize_patient_key(first, last),
        "age": age,
        "gender": gender.strip() or None if gender else None,
        "phone": phone.strip() or None if phone else None,
        "created_at": time.time(),
    }
    try:
        patients_collection.insert_one(document)
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not create the patient record in MongoDB."
        ) from exc
    document.pop("_id", None)
    return document


def list_saved_patients() -> list[dict]:
    """Return saved patients newest first without exposing Mongo's _id."""
    _require_mongodb()
    try:
        return list(
            patients_collection.find({}, {"_id": 0}).sort("created_at", -1)
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not read patient records from MongoDB."
        ) from exc


def create_in_progress_record(job: dict) -> None:
    """Create the MongoDB visit record before its audio pipeline starts."""
    _require_mongodb()
    if not job.get("job_id"):
        raise ValueError("A job_id is required to persist a consultation.")

    document = jsonable_encoder(job)
    document["_id"] = job["job_id"]
    document["job_status"] = document.pop("status", "queued")
    document["status"] = "in_progress"
    try:
        records_collection.replace_one(
            {"_id": job["job_id"]}, document, upsert=True
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not create the consultation record in MongoDB."
        ) from exc


def persist_completed_record(job: dict) -> None:
    """Persist pipeline results without completing the doctor's visit."""
    _require_mongodb()
    if job.get("status") != "completed" or not job.get("job_id"):
        raise ValueError("Only completed pipeline jobs with a job_id can be persisted.")

    document = jsonable_encoder(job)
    document.pop("status", None)
    document["job_status"] = "completed"
    document["updated_at"] = time.time()
    try:
        records_collection.update_one(
            {"_id": job["job_id"]},
            {
                "$set": document,
                "$setOnInsert": {"status": "in_progress"},
            },
            upsert=True,
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not save consultation results to MongoDB."
        ) from exc


def complete_patient_visit(job_id: str, access_code_hash: str) -> bool:
    """Mark a processed visit complete and store its one-time code hash."""
    _require_mongodb()
    now = time.time()
    try:
        result = records_collection.update_one(
            {"_id": job_id, "job_status": "completed"},
            {
                "$set": {
                    "status": "completed",
                    "visit_status": "completed",
                    "patient_access_code_hash": access_code_hash,
                    "completed_at": now,
                    "updated_at": now,
                }
            },
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not complete the consultation in MongoDB."
        ) from exc
    return result.matched_count > 0


def consume_patient_visit_code(patient_key: str, code_hash: str) -> Optional[dict]:
    """Atomically consume one code attached to a completed visit."""
    _require_mongodb()
    try:
        return records_collection.find_one_and_update(
            {
                "patient_key": patient_key,
                "status": "completed",
                "patient_access_code_hash": code_hash,
            },
            {"$unset": {"patient_access_code_hash": ""}},
            projection={"_id": 0, "patient_id": 1},
            return_document=ReturnDocument.BEFORE,
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not verify the patient visit code in MongoDB."
        ) from exc


def get_persisted_record(job_id: str) -> Optional[dict]:
    """Return one stored consultation without Mongo's internal _id field."""
    if not MONGODB_URI:
        return None
    try:
        document = records_collection.find_one({"_id": job_id})
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not read consultation records from MongoDB."
        ) from exc
    if document is not None:
        document.pop("_id", None)
        document["visit_status"] = document.get("status")
        document["status"] = document.get("job_status", document.get("status"))
    return document


def list_patient_records(patient_id: str) -> list[dict]:
    """Return stored consultation records for exactly one patient."""
    if not MONGODB_URI:
        return []
    try:
        documents = list(
            records_collection.find({"patient_id": patient_id}).sort("updated_at", -1)
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not read patient consultation records from MongoDB."
        ) from exc
    for document in documents:
        document.pop("_id", None)
    return documents


def list_completed_patient_visits(patient_key: str, patient_id: str) -> list[dict]:
    """Return completed result fields for one patient identity and name key."""
    _require_mongodb()
    try:
        documents = list(
            records_collection.find(
                {
                    "patient_key": patient_key,
                    "patient_id": patient_id,
                    "status": "completed",
                },
                {
                    "_id": 0,
                    "job_id": 1,
                    "patient_first_name": 1,
                    "patient_last_name": 1,
                    "status": 1,
                    "completed_at": 1,
                    "result.soap_note": 1,
                    "result.actions": 1,
                },
            ).sort("completed_at", -1)
        )
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not read completed patient visits from MongoDB."
        ) from exc
    return documents
