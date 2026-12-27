import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import DoctorDashboard from './pages/doctor/DoctorDashboard';
import PatientProfile from './pages/doctor/PatientProfile';
import LiveConsultation from './pages/doctor/LiveConsultation';
import PatientDashboard from './pages/patient/PatientDashboard';
import BookAppointment from './pages/patient/BookAppointment';
import { useAuth } from './context/AuthContext';

function RoleRoute({ role, children }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <Navigate to="/" replace />;
  if (user.role !== role) {
    return <Navigate to={user.role === 'doctor' ? '/doctor/dashboard' : '/patient/dashboard'} replace />;
  }
  return children;
}

export default function App() {
  return (
    <div className="min-h-screen bg-[#FAFAFA] font-sans text-[#172033]">
      <Routes>
        <Route path="/" element={<Login />} />
        
        {/* Doctor Routes */}
        <Route path="/doctor/dashboard" element={<RoleRoute role="doctor"><DoctorDashboard /></RoleRoute>} />
        <Route path="/doctor/patient/:id" element={<RoleRoute role="doctor"><PatientProfile /></RoleRoute>} />
        <Route path="/doctor/consultation" element={<RoleRoute role="doctor"><LiveConsultation /></RoleRoute>} />
        
        {/* Patient Routes */}
        <Route path="/patient/dashboard" element={<RoleRoute role="patient"><PatientDashboard /></RoleRoute>} />
        <Route path="/patient/book" element={<RoleRoute role="patient"><BookAppointment /></RoleRoute>} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}