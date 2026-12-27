import pytest
from unittest import mock
from fastapi.testclient import TestClient

from app.auth import (
    create_access_token,
    hash_password,
    hash_visit_code,
    normalize_patient_key,
    verify_password,
)
from app.main import app


def test_password_hash_verifies_without_storing_plaintext():
    password = "test-password-long-enough"
    encoded_hash = hash_password(password)

    assert password not in encoded_hash
    assert verify_password(password, encoded_hash)
    assert not verify_password("different-password-long-enough", encoded_hash)
    assert not verify_password(password, "invalid")

    with pytest.raises(ValueError, match="at least 12 characters"):
        hash_password("too-short")


def test_login_issues_token_and_protected_routes_require_it(monkeypatch):
    email = "doctor@example.test"
    password = "test-password-long-enough"
    secret = "auth-test-secret-longer-than-32-bytes"
    monkeypatch.setenv("DOCTOR_EMAIL", email)
    monkeypatch.setenv("DOCTOR_PASSWORD_HASH", hash_password(password))
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    client = TestClient(app)

    assert client.get("/status").status_code == 401
    failed_login = client.post(
        "/auth/doctor/login", json={"email": email, "password": "wrong-password"}
    )
    assert failed_login.status_code == 401
    wrong_email = client.post(
        "/auth/doctor/login",
        json={"email": "other@example.test", "password": password},
    )
    assert wrong_email.status_code == 401

    response = client.post(
        "/auth/doctor/login", json={"email": email.upper(), "password": password}
    )
    assert response.status_code == 200
    token = response.json()["access_token"]
    assert response.json()["user"]["email"] == email

    assert client.get(
        "/auth/me", headers={"Authorization": f"Bearer {token}"}
    ).json()["user"]["email"] == email
    assert client.get(
        "/status", headers={"Authorization": f"Bearer {token}"}
    ).status_code == 200

    tampered_token = token[:-1] + ("A" if token[-1] != "A" else "B")
    assert client.get(
        "/auth/me", headers={"Authorization": f"Bearer {tampered_token}"}
    ).status_code == 401


def test_patient_registry_is_restricted_to_clinicians(monkeypatch):
    from app.routers import patients as patients_router

    email = "doctor@example.test"
    secret = "patient-registry-test-secret-longer-than-32-bytes"
    monkeypatch.setenv("DOCTOR_EMAIL", email)
    monkeypatch.setenv("DOCTOR_PASSWORD_HASH", hash_password("test-password-long-enough"))
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)

    patient_record = {
        "patient_id": "patient-17",
        "first_name": "Maya",
        "last_name": "Patel",
        "full_name": "Maya Patel",
        "patient_key": "maya_patel",
        "age": 34,
        "gender": "female",
        "phone": None,
        "created_at": 123.0,
    }
    create_record = mock.Mock(return_value=patient_record)
    list_records = mock.Mock(return_value=[patient_record])
    monkeypatch.setattr(patients_router, "create_patient_record", create_record)
    monkeypatch.setattr(patients_router, "list_saved_patients", list_records)

    client = TestClient(app)
    assert client.get("/patients").status_code == 401

    patient_token = create_access_token(
        "maya_patel",
        secret,
        role="patient",
        patient_key="maya_patel",
        patient_id="patient-17",
    )
    assert client.get(
        "/patients", headers={"Authorization": f"Bearer {patient_token}"}
    ).status_code == 403

    doctor_token = create_access_token(email, secret)
    headers = {"Authorization": f"Bearer {doctor_token}"}
    created = client.post(
        "/patients",
        headers=headers,
        json={
            "first_name": " Maya ",
            "last_name": " Patel ",
            "age": 34,
            "gender": "female",
            "phone": "",
        },
    )
    assert created.status_code == 201
    assert created.json() == patient_record
    create_record.assert_called_once_with(
        first_name="Maya",
        last_name="Patel",
        age=34,
        gender="female",
        phone="",
    )

    listed = client.get("/patients", headers=headers)
    assert listed.status_code == 200
    assert listed.json() == [patient_record]
    list_records.assert_called_once_with()


def test_patient_visit_code_scopes_token_and_results(monkeypatch):
    from app.routers import auth as auth_router
    from app.routers import patient as patient_router

    secret = "patient-test-secret-longer-than-32-bytes"
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    monkeypatch.setattr(
        auth_router,
        "consume_patient_visit_code",
        lambda key, code_hash: (
            {"patient_id": "patient-17"}
            if key == "maya_patel" and code_hash == hash_visit_code("ABCD-EFGH-JKLM-NPQR")
            else None
        ),
    )
    list_scope = []
    monkeypatch.setattr(
        patient_router,
        "list_completed_patient_visits",
        lambda key, patient_id: (
            list_scope.append((key, patient_id))
            or [
                {
                    "job_id": "completed-visit",
                    "patient_key": key,
                    "patient_id": patient_id,
                    "status": "completed",
                    "completed_at": 123.0,
                    "result": {"soap_note": "Follow-up plan", "actions": {}},
                },
                {
                    "job_id": "in-progress-visit",
                    "patient_key": key,
                    "patient_id": patient_id,
                    "status": "in_progress",
                    "result": {"soap_note": "Not ready"},
                },
            ]
        ),
    )
    client = TestClient(app)
    no_visit = client.post(
        "/auth/patient/login",
        json={"first_name": "Maya", "last_name": "Patel", "visit_code": "XXXX-XXXX-XXXX-XXXX"},
    )
    assert no_visit.status_code == 404
    assert no_visit.json()["detail"] == "No completed visit records found for this patient."

    authenticated = client.post(
        "/auth/patient/login",
        json={"first_name": "MAYA", "last_name": "Patel", "visit_code": "ABCD-EFGH-JKLM-NPQR"},
    )
    assert authenticated.status_code == 200
    token = authenticated.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    assert client.get("/status", headers=headers).status_code == 403
    response = client.get("/patient/visits", headers=headers)
    assert response.status_code == 200
    assert [visit["job_id"] for visit in response.json()["visits"]] == ["completed-visit"]
    assert list_scope == [("maya_patel", "patient-17")]
    assert normalize_patient_key(" Maya ", "PATEL") == "maya_patel"


def test_doctor_saves_visit_to_issue_one_time_code(monkeypatch):
    from app.routers import api as api_router

    email = "doctor@example.test"
    password = "test-password-long-enough"
    secret = "visit-complete-test-secret-over-32-bytes"
    monkeypatch.setenv("DOCTOR_EMAIL", email)
    monkeypatch.setenv("DOCTOR_PASSWORD_HASH", hash_password(password))
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    client = TestClient(app)

    login = client.post(
        "/auth/doctor/login", json={"email": email, "password": password}
    )
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    complete_args = []
    monkeypatch.setattr(
        api_router.job_manager,
        "get",
        lambda job_id: {"job_id": job_id, "status": "completed"},
    )
    monkeypatch.setattr(
        api_router,
        "complete_patient_visit",
        lambda job_id, code_hash: complete_args.append((job_id, code_hash)) or True,
    )

    response = client.post(
        "/consultations/job-visit/complete",
        headers=headers,
    )
    assert response.status_code == 200
    code = response.json()["patient_visit_code"]
    assert len(code.replace("-", "")) == 16
    assert complete_args == [("job-visit", hash_visit_code(code))]


def test_doctor_upload_persists_names_and_in_progress_status(monkeypatch):
    from app.routers import api as api_router

    email = "doctor@example.test"
    password = "test-password-long-enough"
    secret = "visit-upload-test-secret-over-32-bytes"
    monkeypatch.setenv("DOCTOR_EMAIL", email)
    monkeypatch.setenv("DOCTOR_PASSWORD_HASH", hash_password(password))
    monkeypatch.setenv("AUTH_SECRET_KEY", secret)
    client = TestClient(app)
    token = client.post(
        "/auth/doctor/login", json={"email": email, "password": password}
    ).json()["access_token"]
    stored_jobs = []
    monkeypatch.setattr(api_router, "save_upload", lambda filename, data: "audio.wav")
    monkeypatch.setattr(
        api_router,
        "create_in_progress_record",
        lambda job: stored_jobs.append(dict(job)),
    )
    monkeypatch.setattr(api_router.job_manager, "run_async", lambda *args, **kwargs: None)

    response = client.post(
        "/consultations",
        headers={"Authorization": f"Bearer {token}"},
        files={"file": ("sample.wav", b"\x00" * 512, "audio/wav")},
        data={
            "patient_id": "patient-17",
            "patient_first_name": "Maya",
            "patient_last_name": "Patel",
        },
    )
    assert response.status_code == 200
    assert len(stored_jobs) == 1
    assert stored_jobs[0]["patient_first_name"] == "Maya"
    assert stored_jobs[0]["patient_last_name"] == "Patel"
    assert stored_jobs[0]["patient_key"] == "maya_patel"
    assert stored_jobs[0]["visit_status"] == "in_progress"
