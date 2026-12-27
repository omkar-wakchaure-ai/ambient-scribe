"""In-memory job registry for background consultation processing.

Each audio upload creates a job; a background daemon thread runs the full
A -> B pipeline and updates status/progress so the Streamlit UI can poll
``GET /status/{job_id}`` for progress.

Thread-safe, no persistence. Jobs are kept in memory for the lifetime of
the API process.
"""

import logging
import threading
import time
import uuid
from typing import Callable, Optional

logger = logging.getLogger(__name__)


class JobManager:
    def __init__(self):
        self._jobs = {}
        self._lock = threading.Lock()

    def create_job(
        self,
        patient_id: Optional[str] = None,
        appointment_id: Optional[str] = None,
        patient_first_name: Optional[str] = None,
        patient_last_name: Optional[str] = None,
        patient_key: Optional[str] = None,
    ) -> tuple[str, dict]:
        job_id = uuid.uuid4().hex[:12]
        job = {
            "job_id": job_id,
            "patient_id": patient_id,
            "appointment_id": appointment_id,
            "patient_first_name": patient_first_name,
            "patient_last_name": patient_last_name,
            "patient_key": patient_key,
            "status": "queued",
            "visit_status": "in_progress",
            "progress": 0,
            "step": "Queued",
            "result": None,
            "error": None,
            "created_at": time.time(),
            "updated_at": time.time(),
        }
        with self._lock:
            self._jobs[job_id] = job
        return job_id, job

    def update(
        self,
        job_id: str,
        status: Optional[str] = None,
        progress: Optional[int] = None,
        step: Optional[str] = None,
        result: Optional[dict] = None,
        error: Optional[str] = None,
        visit_status: Optional[str] = None,
    ):
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            if status is not None:
                job["status"] = status
            if progress is not None:
                job["progress"] = max(0, min(100, int(progress)))
            if step is not None:
                job["step"] = step
            if result is not None:
                job["result"] = result
            if error is not None:
                job["error"] = error
            if visit_status is not None:
                job["visit_status"] = visit_status
            job["updated_at"] = time.time()

    def get(self, job_id: str) -> Optional[dict]:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job is not None else None

    def list_for_patient(self, patient_id: str) -> list[dict]:
        """Return all jobs bound to one patient (for doctor/patient report
        sync and leakage prevention)."""
        matches = []
        with self._lock:
            for job in self._jobs.values():
                if job.get("patient_id") == patient_id:
                    matches.append(dict(job))
        return sorted(matches, key=lambda j: j.get("updated_at", 0), reverse=True)

    def _runner(
        self,
        job_id: str,
        fn: Callable[[Callable[[str, int], None]], dict],
        on_completed: Optional[Callable[[dict], None]] = None,
    ):
        def report(step: str, percent: int):
            self.update(job_id, status="running", progress=percent, step=step)
        try:
            self.update(job_id, status="running", progress=1, step="Starting")
            result = fn(report)
            completed_job = self.get(job_id)
            if completed_job is None:
                raise RuntimeError(f"Job {job_id} disappeared before it could be saved.")
            completed_job.update(
                status="completed",
                progress=100,
                step="Complete",
                result=result,
            )
            if on_completed is not None:
                on_completed(completed_job)
            self.update(
                job_id,
                status="completed",
                progress=100,
                step="Complete",
                result=result,
            )
        except Exception as exc:  # never swallow job errors silently
            logger.exception("Consultation job %s failed.", job_id)
            self.update(
                job_id,
                status="failed",
                error=f"{type(exc).__name__}: {exc}",
            )

    def run_async(
        self,
        job_id: str,
        fn: Callable[[Callable[[str, int], None]], dict],
        on_completed: Optional[Callable[[dict], None]] = None,
    ):
        """Run ``fn(report)`` on a daemon thread; ``report(step, percent)``
        is the progress callback the runner hands to the pipeline. Persist
        successful results before the job is marked completed."""
        thread = threading.Thread(
            target=self._runner, args=(job_id, fn, on_completed), daemon=True
        )
        thread.start()


job_manager = JobManager()