// Patient-scoped local persistence.
//
// Every voice note and generated report is keyed by patientId so one
// patient's audio/transcripts/SOAP notes can never surface on another
// patient's profile, session, or records view.

const REPORTS_KEY = 'medscribe_reports';
const PREVISIT_KEY = 'medscribe_previsit_notes';
const PATIENT_MESSAGES_KEY = 'medscribe_patient_messages';

export const normalizePatientId = (patientId) => (
  patientId == null ? '' : String(patientId).trim().toLowerCase()
);

const findPatientKey = (records, patientId) => (
  Object.keys(records).find((key) => normalizePatientId(key) === patientId)
);

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch (error) {
    console.warn(`[patientStore] corrupted ${key}, resetting`, error);
    return fallback;
  }
};

const writeJson = (key, value) => {
  localStorage.setItem(key, JSON.stringify(value));
};

// --- Medical reports (SOAP + transcript + actions) ----------------------

// Initialize a patient's report collection as empty by default. This is
// called whenever a new patient/appointment is created so the Reports/
// History section is never undefined or shared with another patient.
export const ensurePatientReports = (patientId) => {
  const key = normalizePatientId(patientId);
  if (!key) return;
  const all = readJson(REPORTS_KEY, {});
  const existingKey = findPatientKey(all, key);
  if (!Array.isArray(all[existingKey])) {
    all[key] = [];
    writeJson(REPORTS_KEY, all);
  } else if (existingKey !== key) {
    all[key] = all[existingKey];
    delete all[existingKey];
    writeJson(REPORTS_KEY, all);
  }
};

export const getReports = (patientId) => {
  const key = normalizePatientId(patientId);
  if (!key) return [];
  const all = readJson(REPORTS_KEY, {});
  const existingKey = findPatientKey(all, key);
  return Array.isArray(all[existingKey]) ? all[existingKey] : [];
};

// Append a finished consultation report to exactly one patient's history.
export const addReport = (patientId, report) => {
  const key = normalizePatientId(patientId);
  if (!key) return;
  const all = readJson(REPORTS_KEY, {});
  const existingKey = findPatientKey(all, key);
  const reports = Array.isArray(all[existingKey]) ? all[existingKey] : [];
  if (existingKey && existingKey !== key) delete all[existingKey];
  all[key] = reports;
  all[key].unshift(report);
  writeJson(REPORTS_KEY, all);
};

// --- Pre-visit voice notes -------------------------------------------------

export const getPrevisitNote = (patientId) => {
  const key = normalizePatientId(patientId);
  if (!key) return null;
  const all = readJson(PREVISIT_KEY, {});
  const existingKey = findPatientKey(all, key);
  return all[existingKey] || null;
};

export const setPrevisitNote = (patientId, dataUrl) => {
  const key = normalizePatientId(patientId);
  if (!key) return;
  const all = readJson(PREVISIT_KEY, {});
  const existingKey = findPatientKey(all, key);
  if (existingKey && existingKey !== key) delete all[existingKey];
  if (dataUrl) {
    all[key] = dataUrl;
  } else {
    delete all[key];
  }
  writeJson(PREVISIT_KEY, all);
};

// --- Doctor-to-patient messages -----------------------------------------

export const getPatientMessages = (patientId) => {
  const key = normalizePatientId(patientId);
  if (!key) return [];
  const all = readJson(PATIENT_MESSAGES_KEY, {});
  const existingKey = findPatientKey(all, key);
  return Array.isArray(all[existingKey]) ? all[existingKey] : [];
};

export const addDoctorResponse = (patientId, { doctorName, doctorEmail, message }) => {
  const key = normalizePatientId(patientId);
  const text = typeof message === 'string' ? message.trim() : '';
  if (!key || !text) {
    throw new Error('A patient and a non-empty response are required.');
  }

  const all = readJson(PATIENT_MESSAGES_KEY, {});
  const existingKey = findPatientKey(all, key);
  const messages = Array.isArray(all[existingKey]) ? all[existingKey] : [];
  if (existingKey && existingKey !== key) delete all[existingKey];

  const response = {
    id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    patientId: key,
    doctorName: doctorName || 'Doctor',
    doctorEmail: normalizePatientId(doctorEmail),
    message: text,
    createdAt: new Date().toISOString(),
    readAt: null,
  };
  all[key] = [response, ...messages];
  writeJson(PATIENT_MESSAGES_KEY, all);
  return response;
};

export const markPatientMessageRead = (patientId, messageId) => {
  const key = normalizePatientId(patientId);
  if (!key || !messageId) return;

  const all = readJson(PATIENT_MESSAGES_KEY, {});
  const existingKey = findPatientKey(all, key);
  if (!Array.isArray(all[existingKey])) return;

  all[existingKey] = all[existingKey].map((message) => (
    message.id === messageId && !message.readAt
      ? { ...message, readAt: new Date().toISOString() }
      : message
  ));
  writeJson(PATIENT_MESSAGES_KEY, all);
};

export default {
  ensurePatientReports,
  getReports,
  addReport,
  normalizePatientId,
  getPrevisitNote,
  setPrevisitNote,
  getPatientMessages,
  addDoctorResponse,
  markPatientMessageRead,
};