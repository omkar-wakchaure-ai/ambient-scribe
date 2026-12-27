# Ambient Scribe

## Run locally

Use Python 3.10+ and Node.js. From the repository root, install the backend
and frontend dependencies:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
cd frontend
npm install
cd ..
```

Set `GEMINI_API_KEY`, `GROQ_API_KEY`, and `MONGODB_URI` in `.env`. For a local
MongoDB instance, use `mongodb://localhost:27017`; Atlas deployments can use
their SRV connection URI. Completed consultations are stored in the
`ambient_scribe_db.records` collection with patient and appointment IDs,
transcript, extraction, SOAP note, and action summary. Keep the MongoDB URI in
`.env`, not in source code. Ensure the MongoDB service is running and reachable
before processing a consultation. Clinician-created patient demographics are
stored separately in `ambient_scribe_db.patients`; the protected `GET /patients`
and `POST /patients` endpoints power the dashboard's saved-patient list.

## Doctor authentication

Clinical API routes require a signed bearer token. Clinicians use
`POST /auth/doctor/login` and are verified against these backend environment
variables:

- `DOCTOR_EMAIL`: the doctor's login email.
- `DOCTOR_PASSWORD_HASH`: a PBKDF2 hash, never the plaintext password.
- `AUTH_SECRET_KEY`: a random signing secret of at least 32 characters.

Generate a password hash in the activated virtual environment; the password is
read without echoing:

```powershell
$env:DOCTOR_EMAIL = "owakchaure994@gmail.com"
$env:AUTH_SECRET_KEY = python -c "import secrets; print(secrets.token_hex(32))"
$env:DOCTOR_PASSWORD_HASH = python -m app.auth_password
```

Run the backend in that same terminal so it inherits the values. In production,
set the three values in the hosting provider's secret/environment settings.
Tokens expire after eight hours. Patients sign in with first name, last name,
and the one-time visit code displayed to the clinician after saving a visit.
The code is consumed on first login; the resulting patient token is limited to
that patient's matching name key and patient ID.

Gemini Helium handles audio transcription and speaker labels by default; Groq
handles the clinical extraction and note generation. If Helium returns a
temporary 503, the backend retries once with Gemini Neon. Set
`GEMINI_FALLBACK_MODEL` to override that fallback. Gemini requests time out
after five minutes by default and retry once on a network timeout. Override
with `GEMINI_TIMEOUT_MS` (milliseconds) or `GEMINI_TIMEOUT_RETRIES` in `.env`.

Start the backend in one terminal:

```powershell
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Start the frontend in a second terminal:

```powershell
cd frontend
npm run dev
```

Open <http://localhost:5173>. Audio is sent to Gemini for transcription; use
only recordings permitted for processing by that service.

To use local Whisper instead, set `STT_BACKEND=whisper` in `.env` and install
the optional `faster-whisper`, `pyannote.audio`, `torch`, `torchaudio`, `av`,
and `numpy` packages. Local diarization also requires an accepted Hugging Face
model license and an `HF_TOKEN`.