import React, { createContext, useContext, useEffect, useState } from 'react';
import api, { setAuthToken } from '../services/api';
import { ENDPOINTS } from '../services/endpoints';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const token = sessionStorage.getItem('access_token');
    if (!token) {
      setIsLoading(false);
      return;
    }

    setAuthToken(token);
    api.get(ENDPOINTS.AUTH_ME)
      .then(({ data }) => setUser(data.user))
      .catch(() => {
        sessionStorage.removeItem('access_token');
        setAuthToken(null);
      })
      .finally(() => setIsLoading(false));
  }, []);

  const acceptLogin = (data) => {
    sessionStorage.setItem('access_token', data.access_token);
    setAuthToken(data.access_token);
    setUser(data.user);
  };

  const loginDoctor = async (email, password) => {
    const { data } = await api.post(ENDPOINTS.DOCTOR_LOGIN, { email, password });
    acceptLogin(data);
  };

  const loginPatient = async (firstName, lastName, visitCode) => {
    const { data } = await api.post(ENDPOINTS.PATIENT_LOGIN, {
      first_name: firstName,
      last_name: lastName,
      visit_code: visitCode,
    });
    acceptLogin(data);
  };

  const logout = () => {
    setUser(null);
    sessionStorage.removeItem('access_token');
    setAuthToken(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, loginDoctor, loginPatient, logout, isLoading }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);