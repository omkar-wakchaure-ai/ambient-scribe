import api from './api';
import { ENDPOINTS } from './endpoints';

export const fetchPatients = async () => {
  const { data } = await api.get(ENDPOINTS.PATIENTS);
  return data;
};

export const createPatient = async (patient) => {
  const { data } = await api.post(ENDPOINTS.PATIENTS, patient);
  return data;
};
