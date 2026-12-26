import React, { createContext, useContext, useState } from 'react';

const AuthContext = createContext(null);

const normalizeEmail = (email) => (
  typeof email === 'string' ? email.trim().toLowerCase() : ''
);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    const storedUser = localStorage.getItem('user');
    if (!storedUser) return null;
    try {
      const parsedUser = JSON.parse(storedUser);
      const email = normalizeEmail(parsedUser.email);
      if (!email || !['doctor', 'patient'].includes(parsedUser.role)) {
        localStorage.removeItem('user');
        return null;
      }
      const normalizedUser = { ...parsedUser, email };
      localStorage.setItem('user', JSON.stringify(normalizedUser));
      return normalizedUser;
    } catch (error) {
      console.warn('Saved login data was invalid; signing out.', error);
      localStorage.removeItem('user');
      return null;
    }
  });

  const login = (email, role, name) => {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) return;
    const defaultName = role === 'doctor' ? 'Dr. Smith' : 'Aarav Patel';
    const userData = { email: normalizedEmail, role, name: name || defaultName };

    setUser(userData);
    localStorage.setItem('user', JSON.stringify(userData));
  };

  const logout = () => {
    setUser(null);
    localStorage.removeItem('user');
  };

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);