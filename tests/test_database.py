import os
import unittest
from unittest import mock

from app import database
from app.jobs.job_manager import JobManager


class TestConsultationRecordPersistence(unittest.TestCase):
    def test_create_patient_record_persists_normalized_identity(self):
        inserted_documents = []
        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "patients_collection") as collection,
        ):
            collection.insert_one.side_effect = lambda document: inserted_documents.append(
                dict(document)
            )
            patient = database.create_patient_record(
                "  Maya ",
                " Patel ",
                age=34,
                gender=" female ",
                phone=" 555-0100 ",
            )

        inserted = inserted_documents[0]
        self.assertEqual(inserted["_id"], patient["patient_id"])
        self.assertEqual(patient["first_name"], "Maya")
        self.assertEqual(patient["last_name"], "Patel")
        self.assertEqual(patient["full_name"], "Maya Patel")
        self.assertEqual(patient["patient_key"], "maya_patel")
        self.assertEqual(patient["age"], 34)
        self.assertEqual(patient["gender"], "female")
        self.assertEqual(patient["phone"], "555-0100")
        self.assertNotIn("_id", patient)

    def test_saved_patients_are_sorted_newest_first_without_mongo_id(self):
        patients = [{"patient_id": "patient-1"}]
        cursor = mock.Mock()
        cursor.sort.return_value = patients

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "patients_collection") as collection,
        ):
            collection.find.return_value = cursor
            result = database.list_saved_patients()

        self.assertEqual(result, patients)
        collection.find.assert_called_once_with({}, {"_id": 0})
        cursor.sort.assert_called_once_with("created_at", -1)

    def test_create_record_starts_in_progress_with_patient_key(self):
        job = {
            "job_id": "job-new",
            "patient_id": "patient-17",
            "patient_first_name": "Maya",
            "patient_last_name": "Patel",
            "patient_key": "maya_patel",
            "status": "queued",
        }

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            database.create_in_progress_record(job)

        document = collection.replace_one.call_args.args[1]
        self.assertEqual(document["status"], "in_progress")
        self.assertEqual(document["job_status"], "queued")
        self.assertEqual(document["patient_key"], "maya_patel")

    def test_pipeline_completion_keeps_visit_in_progress(self):
        job = {
            "job_id": "job-finished",
            "status": "completed",
            "result": {"soap_note": "Ready for review"},
            "patient_key": "maya_patel",
        }

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            database.persist_completed_record(job)

        update = collection.update_one.call_args.args[1]
        self.assertEqual(update["$set"]["job_status"], "completed")
        self.assertNotIn("status", update["$set"])
        self.assertEqual(update["$setOnInsert"]["status"], "in_progress")

    def test_doctor_save_is_the_only_status_completion_transition(self):
        result = mock.Mock(matched_count=1)

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            collection.update_one.return_value = result
            completed = database.complete_patient_visit("job-1", "hashed-code")

        self.assertTrue(completed)
        query, update = collection.update_one.call_args.args
        self.assertEqual(query, {"_id": "job-1", "job_status": "completed"})
        self.assertEqual(update["$set"]["status"], "completed")
        self.assertEqual(update["$set"]["patient_access_code_hash"], "hashed-code")

    def test_only_completed_records_are_queried_for_patient(self):
        records = [{"job_id": "visit-1", "status": "completed"}]
        cursor = mock.Mock()
        cursor.sort.return_value = records

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            collection.find.return_value = cursor
            result = database.list_completed_patient_visits("maya_patel", "patient-17")

        self.assertEqual(result, records)
        query = collection.find.call_args.args[0]
        self.assertEqual(
            query,
            {
                "patient_key": "maya_patel",
                "patient_id": "patient-17",
                "status": "completed",
            },
        )

    def test_patient_visit_code_is_consumed_atomically(self):
        matched_visit = {"patient_id": "patient-17"}

        with (
            mock.patch.object(database, "MONGODB_URI", "mongodb://test"),
            mock.patch.object(database, "records_collection") as collection,
        ):
            collection.find_one_and_update.return_value = matched_visit
            result = database.consume_patient_visit_code("maya_patel", "code-hash")

        self.assertEqual(result, matched_visit)
        query, update = collection.find_one_and_update.call_args.args[:2]
        self.assertEqual(query["patient_key"], "maya_patel")
        self.assertEqual(query["status"], "completed")
        self.assertEqual(query["patient_access_code_hash"], "code-hash")
        self.assertIn("patient_access_code_hash", update["$unset"])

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

        collection.update_one.assert_called_once()
        query, update = collection.update_one.call_args.args
        self.assertEqual(query, {"_id": "job-123"})
        self.assertEqual(update["$set"]["patient_id"], "patient-123")
        self.assertEqual(update["$set"]["result"]["soap_note"], "Follow up in one week")
        self.assertEqual(update["$set"]["job_status"], "completed")
        self.assertEqual(update["$setOnInsert"]["status"], "in_progress")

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
        from app.auth import create_access_token, hash_password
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

        secret = "database-test-auth-secret-with-32-bytes"
        email = "doctor@example.test"
        with mock.patch.dict(
            os.environ,
            {
                "DOCTOR_EMAIL": email,
                "DOCTOR_PASSWORD_HASH": hash_password("test-password-long-enough"),
                "AUTH_SECRET_KEY": secret,
            },
        ):
            token = create_access_token(email, secret)
            with mock.patch("app.routers.api.list_patient_records", return_value=[record]):
                response = TestClient(
                    app, headers={"Authorization": f"Bearer {token}"}
                ).get("/patients/patient-1/consultations")

        self.assertEqual(response.status_code, 200)
        report = response.json()["reports"][0]
        self.assertEqual(report["job_id"], "job-persisted")
        self.assertEqual(report["soap_note"], "Persisted SOAP note")


if __name__ == "__main__":
    unittest.main()
