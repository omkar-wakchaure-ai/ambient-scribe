"""Shared MongoDB connection and persistence for completed consultations."""

import os
from typing import Optional

from fastapi.encoders import jsonable_encoder
from pymongo import MongoClient
from pymongo.errors import PyMongoError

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


class DatabaseUnavailableError(RuntimeError):
    """Raised when a configured MongoDB instance cannot serve a request."""


def persist_completed_record(job: dict) -> None:
    """Upsert one completed consultation, keyed by its stable job ID."""
    if not MONGODB_URI:
        raise DatabaseUnavailableError(
            "MONGODB_URI is not configured; completed records cannot be stored."
        )
    if job.get("status") != "completed" or not job.get("job_id"):
        raise ValueError("Only completed jobs with a job_id can be persisted.")

    document = jsonable_encoder(job)
    document["_id"] = job["job_id"]
    try:
        records_collection.replace_one({"_id": job["job_id"]}, document, upsert=True)
    except PyMongoError as exc:
        raise DatabaseUnavailableError(
            "Could not save the completed consultation to MongoDB."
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
