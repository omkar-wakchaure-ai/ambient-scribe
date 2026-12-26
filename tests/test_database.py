import unittest
from unittest import mock

from app import database
from app.jobs.job_manager import JobManager


class TestConsultationRecordPersistence(unittest.TestCase):
    def test_completed_record_is_upserted_with_job_id_as_mongo_id(self):
        job = {
            "job_id": "job-123",
            "patient_id": "patient-123",
            "appointment_id": "appointment-123",
            "status": "completed",
            "progress": 100,
            "step": "Complete",
            "result": {"soap_note": "Follow up in one week"},
            "created_at": 100.0,
            "updated_at": 110.0,
        }

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            database.persist_completed_record(job)

        collection.replace_one.assert_called_once()
        query, document = collection.replace_one.call_args.args
        self.assertEqual(query, {"_id": "job-123"})
        self.assertEqual(document["_id"], "job-123")
        self.assertEqual(document["patient_id"], "patient-123")
        self.assertEqual(document["result"]["soap_note"], "Follow up in one week")

    def test_patient_record_query_is_scoped_and_hides_internal_id(self):
        cursor = mock.Mock()
        cursor.sort.return_value = [
            {"_id": "job-1", "job_id": "job-1", "patient_id": "patient-1"},
        ]
        collection = mock.Mock()
        collection.find.return_value = cursor

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection", collection),
        ):
            records = database.list_patient_records("patient-1")

        collection.find.assert_called_once_with({"patient_id": "patient-1"})
        cursor.sort.assert_called_once_with("updated_at", -1)
        self.assertEqual(records, [{"job_id": "job-1", "patient_id": "patient-1"}])

    def test_missing_database_uri_fails_persistence_explicitly(self):
        with mock.patch.object(database, "MONGODB_URI", None):
            with self.assertRaisesRegex(database.DatabaseUnavailableError, "MONGODB_URI"):
                database.persist_completed_record({"job_id": "job-1", "status": "completed"})

    def test_job_is_not_completed_until_persistence_succeeds(self):
        manager = JobManager()
        job_id, _ = manager.create_job(patient_id="patient-1")
        persisted = []

        def persist(job):
            self.assertEqual(manager.get(job_id)["status"], "running")
            self.assertEqual(job["status"], "completed")
            persisted.append(job)

        manager._runner(job_id, lambda report: {"soap_note": "Done"}, on_completed=persist)

        self.assertEqual(len(persisted), 1)
        self.assertEqual(manager.get(job_id)["status"], "completed")
        self.assertEqual(manager.get(job_id)["result"]["soap_note"], "Done")

    def test_persistence_failure_marks_job_failed(self):
        manager = JobManager()
        job_id, _ = manager.create_job(patient_id="patient-1")

        def fail(_job):
            raise RuntimeError("MongoDB unavailable")

        manager._runner(job_id, lambda report: {"soap_note": "Done"}, on_completed=fail)

        job = manager.get(job_id)
        self.assertEqual(job["status"], "failed")
        self.assertIn("MongoDB unavailable", job["error"])

    def test_patient_reports_endpoint_includes_persisted_records(self):
        from fastapi.testclient import TestClient
        from app.main import app

        record = {
            "job_id": "job-persisted",
            "patient_id": "patient-1",
            "appointment_id": "appointment-1",
            "status": "completed",
            "created_at": 100.0,
            "updated_at": 110.0,
            "result": {
                "transcript": [],
                "extraction": None,
                "soap_note": "Persisted SOAP note",
                "actions": None,
            },
        }

        with mock.patch("app.routers.api.list_patient_records", return_value=[record]):
            response = TestClient(app).get("/patients/patient-1/consultations")

        self.assertEqual(response.status_code, 200)
        report = response.json()["reports"][0]
        self.assertEqual(report["job_id"], "job-persisted")
        self.assertEqual(report["soap_note"], "Persisted SOAP note")


if __name__ == "__main__":
    unittest.main()
