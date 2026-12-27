import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Clock, Users, FileText, LogOut, Plus, X } from 'lucide-react';
import AppointmentCard from '../../components/doctor/AppointmentCard';
import { useAuth } from '../../context/AuthContext'; // Import the auth context
import { normalizePatientId } from '../../services/patientStore';
import { createPatient, fetchPatients } from '../../services/patientApi';
import { getErrorMessage } from '../../services/api';

// Ensure you save the new generated image in this location
import glassStethoscopeImg from '../../assets/glass-stethoscope.png';

export default function DoctorDashboard() {
  const navigate = useNavigate();
  const { user, logout } = useAuth(); // Get the logout function
  const [isDropdownOpen, setIsDropdownOpen] = useState(false); // State for the dropdown
  const [savedPatients, setSavedPatients] = useState([]);
  const [patientsLoading, setPatientsLoading] = useState(true);
  const [patientsError, setPatientsError] = useState('');
  const [isPatientModalOpen, setIsPatientModalOpen] = useState(false);
  const [isSavingPatient, setIsSavingPatient] = useState(false);
  const [patientFormError, setPatientFormError] = useState('');
  const [patientForm, setPatientForm] = useState({
    first_name: '',
    last_name: '',
    age: '',
    gender: '',
    phone: '',
  });

  const readAppointments = () => {
    const storedAppointments = localStorage.getItem('demo_appointments');
    let localAppts = [];
    try {
      localAppts = JSON.parse(storedAppointments || '[]');
    } catch (error) {
      console.warn('Saved appointments were invalid; showing an empty schedule.', error);
      localAppts = [];
    }

    if (!Array.isArray(localAppts)) {
      localStorage.setItem('demo_appointments', '[]');
      return [];
    }

    const appointments = localAppts.filter((appt) => {
      const patientId = normalizePatientId(appt.patientId);
      const patientEmail = normalizePatientId(appt.patientEmail);
      const patientName = normalizePatientId(appt.patientName);
      const isDemoPatientOne = patientId === 'patient-1'
        && (patientEmail === 'aarav@example.com' || patientName === 'aarav patel');
      const isDemoPatientTwo = patientId === 'patient-2'
        && (patientEmail === 'priya@example.com' || patientName === 'priya sharma');
      return !isDemoPatientOne && !isDemoPatientTwo;
    }).map((appt) => ({
      ...appt,
      status: appt.status || 'SCHEDULED',
      patientEmail: normalizePatientId(appt.patientEmail),
      patientId: normalizePatientId(
        appt.patientId || appt.patientEmail || `patient-${appt.id}`
      ),
    }));
    if (appointments.length !== localAppts.length) {
      localStorage.setItem('demo_appointments', JSON.stringify(appointments));
    }
    return appointments;
  };

  const readCompletedCount = () => {
    const storedCount = parseInt(localStorage.getItem('completed_notes_count') || '8', 10);
    return Number.isFinite(storedCount) && storedCount >= 8 ? storedCount : 8;
  };

  const [appointments, setAppointments] = useState(readAppointments);
  const [completedCount, setCompletedCount] = useState(readCompletedCount);

  const loadPatients = useCallback(async () => {
    setPatientsLoading(true);
    setPatientsError('');
    try {
      const patients = await fetchPatients();
      setSavedPatients(Array.isArray(patients) ? patients : []);
    } catch (error) {
      setPatientsError(getErrorMessage(error));
    } finally {
      setPatientsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPatients();
  }, [loadPatients]);

  useEffect(() => {
    const refreshDashboard = () => {
      setAppointments(readAppointments());
      setCompletedCount(readCompletedCount());
    };

    window.addEventListener('storage', refreshDashboard);
    window.addEventListener('consultationCompleted', refreshDashboard);
    window.addEventListener('pageshow', refreshDashboard);
    return () => {
      window.removeEventListener('storage', refreshDashboard);
      window.removeEventListener('consultationCompleted', refreshDashboard);
      window.removeEventListener('pageshow', refreshDashboard);
    };
  }, []);

  const pendingReviewsCount = 4;
  // Completed appointments are removed from the "active" list so the grid and
  // the "Today's Patients" stat always reflect remaining upcoming visits.
  const activeAppointments = appointments.filter((a) => a.status !== 'COMPLETED');
  const totalTodayPatients = activeAppointments.length;

  const getInitials = (name) => {
    if (!name) return 'U';
    const parts = name.replace('Dr. ', '').trim().split(' ');
    return parts.length > 1 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : name.substring(0, 2).toUpperCase();
  };

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const handleCreatePatient = async (event) => {
    event.preventDefault();
    setPatientFormError('');
    setIsSavingPatient(true);
    try {
      const patient = await createPatient({
        first_name: patientForm.first_name.trim(),
        last_name: patientForm.last_name.trim(),
        age: patientForm.age === '' ? null : Number(patientForm.age),
        gender: patientForm.gender.trim() || null,
        phone: patientForm.phone.trim() || null,
      });
      setSavedPatients((current) => [
        patient,
        ...current.filter((saved) => saved.patient_id !== patient.patient_id),
      ]);
      setPatientForm({
        first_name: '',
        last_name: '',
        age: '',
        gender: '',
        phone: '',
      });
      setIsPatientModalOpen(false);
      await loadPatients();
    } catch (error) {
      setPatientFormError(getErrorMessage(error));
    } finally {
      setIsSavingPatient(false);
    }
  };

  const startPatientConsultation = (patient) => {
    navigate('/doctor/consultation', {
      state: {
        patient: {
          ...patient,
          id: patient.patient_id,
          patientId: patient.patient_id,
          patientName: patient.full_name,
          patientFirstName: patient.first_name,
          patientLastName: patient.last_name,
        },
      },
    });
  };

  return (
    <div className="relative min-h-screen bg-[#FAFAFA] overflow-hidden flex flex-col items-center">
      
      {/* ========================================= */}
      {/* 3D BACKGROUND ANIMATION LAYER             */}
      {/* ========================================= */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden flex items-center justify-center">
        
        {/* Soft Ambient Glow - positioned to highlight the stethoscope */}
        <div className="absolute top-1/4 right-1/4 w-[600px] h-[600px] bg-gradient-to-br from-[#4F46E5]/10 to-[#EEF2FF]/30 rounded-full blur-[120px]"></div>
        <div className="absolute bottom-10 left-10 w-[500px] h-[500px] bg-gradient-to-tr from-[#3B82F6]/10 to-transparent rounded-full blur-[100px]"></div>
        
        {/* Sweeping Glass Stethoscope Image */}
        <div className="absolute w-[120%] md:w-[100%] h-full flex items-center justify-center opacity-[0.15] animate-float-slow">
          <img 
            src={glassStethoscopeImg} 
            alt="Medical AI Stethoscope" 
            className="w-full h-auto max-h-screen object-cover filter drop-shadow-[0_10px_40px_rgba(79,70,229,0.5)]"
            style={{
              WebkitMaskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,1) 40%, rgba(0,0,0,0) 80%)',
              maskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,1) 40%, rgba(0,0,0,0) 80%)'
            }}
          />
        </div>
      </div>

      {/* ========================================= */}
      {/* FOREGROUND DASHBOARD CONTENT              */}
      {/* ========================================= */}
      <div className="relative z-10 w-full max-w-6xl p-6 md:p-10 space-y-8 mt-4">
        
        <header className="flex justify-between items-end mb-8 relative">
          <div>
            <h1 className="text-3xl font-extrabold text-[#172033] tracking-tight">Welcome back, {user?.name?.startsWith('Dr.') ? user.name : `Dr. ${user?.name}`}</h1>
            <p className="text-[#64748B] text-sm mt-1 font-medium">Here is your schedule for today.</p>
          </div>
          
          {/* Avatar Profile Wrapper */}
          <div className="relative">
            <button 
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="w-12 h-12 bg-white/95 backdrop-blur-md text-[#4F46E5] font-bold rounded-full flex items-center justify-center border-2 border-[#E0F2FE] shadow-[0_4px_15px_rgba(224,242,254,0.8)] ring-1 ring-white hover:ring-[#E0F2FE] hover:shadow-[0_8px_25px_rgba(79,70,229,0.25)] transition-all duration-300 cursor-pointer z-20 relative"
            >
              {getInitials(user?.name)}
            </button>

            {/* Glassy Dropdown Menu */}
            {isDropdownOpen && (
              <>
                {/* Invisible overlay to close dropdown when clicking outside */}
                <div className="fixed inset-0 z-10" onClick={() => setIsDropdownOpen(false)}></div>
                
                <div className="absolute top-[120%] right-0 w-48 bg-white/95 backdrop-blur-xl border border-white shadow-[0_15px_40px_rgba(0,0,0,0.12)] rounded-2xl py-2 z-20 animate-in fade-in slide-in-from-top-2 duration-200">
                  <button 
                    onClick={handleLogout}
                    className="w-full flex items-center px-5 py-3 text-sm font-bold text-red-500 hover:bg-red-50 hover:text-red-600 transition-colors duration-200"
                  >
                    <LogOut className="w-4 h-4 mr-3" />
                    Sign Out
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Stats Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6 relative z-10">
          <div className="bg-white/80 backdrop-blur-xl p-6 rounded-3xl border border-white shadow-[0_15px_35px_rgba(0,0,0,0.05)] hover:shadow-[0_20px_45px_rgba(79,70,229,0.1)] hover:-translate-y-1 transition-all duration-300">
            <div className="w-12 h-12 bg-[#EEF2FF] text-[#4F46E5] rounded-2xl flex items-center justify-center mb-4">
              <Users className="w-6 h-6" />
            </div>
            <p className="text-[#64748B] text-sm font-bold tracking-wide uppercase">Today's Patients</p>
            {/* Dynamic Total Patients */}
            <h2 className="text-3xl font-black text-[#172033] mt-1">{totalTodayPatients}</h2>
          </div>

          <div className="bg-white/80 backdrop-blur-xl p-6 rounded-3xl border border-white shadow-[0_15px_35px_rgba(0,0,0,0.05)] hover:shadow-[0_20px_45px_rgba(16,185,129,0.1)] hover:-translate-y-1 transition-all duration-300">
            <div className="w-12 h-12 bg-[#ECFDF5] text-[#10B981] rounded-2xl flex items-center justify-center mb-4">
              <FileText className="w-6 h-6" />
            </div>
            <p className="text-[#64748B] text-sm font-bold tracking-wide uppercase">Completed Notes</p>
            {/* Dynamic Completed Notes */}
            <h2 className="text-3xl font-black text-[#172033] mt-1">{completedCount}</h2>
          </div>

          <div className="bg-white/80 backdrop-blur-xl p-6 rounded-3xl border border-white shadow-[0_15px_35px_rgba(0,0,0,0.05)] hover:shadow-[0_20px_45px_rgba(245,158,11,0.1)] hover:-translate-y-1 transition-all duration-300">
            <div className="w-12 h-12 bg-[#FFFBEB] text-[#F59E0B] rounded-2xl flex items-center justify-center mb-4">
              <Activity className="w-6 h-6" />
            </div>
            <p className="text-[#64748B] text-sm font-bold tracking-wide uppercase">Pending Reviews</p>
            {/* Pending Reviews */}
            <h2 className="text-3xl font-black text-[#172033] mt-1">{pendingReviewsCount}</h2>
          </div>

          <div className="bg-white/80 backdrop-blur-xl p-6 rounded-3xl border border-white shadow-[0_15px_35px_rgba(0,0,0,0.05)] hover:shadow-[0_20px_45px_rgba(99,102,241,0.1)] hover:-translate-y-1 transition-all duration-300">
            <div className="w-12 h-12 bg-[#EEF2FF] text-[#6366F1] rounded-2xl flex items-center justify-center mb-4">
              <Clock className="w-6 h-6" />
            </div>
            <p className="text-[#64748B] text-sm font-bold tracking-wide uppercase">Time Saved</p>
            <h2 className="text-3xl font-black text-[#172033] mt-1">2.4 hrs</h2>
          </div>
        </div>

        <section className="mt-10">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-[#172033]">Saved patients</h2>
              <p className="mt-1 text-sm text-[#64748B]">Patient records saved to your clinic database.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPatientFormError('');
                setIsPatientModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#4F46E5] px-4 py-3 text-sm font-bold text-white shadow-md transition hover:bg-[#4338CA]"
            >
              <Plus className="h-4 w-4" />
              Add New Patient
            </button>
          </div>
          {patientsError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <span>{patientsError}</span>
              <button type="button" onClick={loadPatients} className="font-bold underline">Retry</button>
            </div>
          )}
          {patientsLoading ? (
            <p className="rounded-2xl bg-white/80 p-6 text-sm text-[#64748B]">Loading saved patients...</p>
          ) : savedPatients.length === 0 ? (
            <div className="rounded-2xl border border-white bg-white/80 p-8 text-center shadow-sm">
              <p className="text-sm font-medium text-[#64748B]">No saved patients yet.</p>
              <p className="mt-1 text-xs text-[#94A3B8]">Add a patient to start and save a consultation.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {savedPatients.map((patient) => (
                <article key={patient.patient_id} className="rounded-2xl border border-white bg-white/90 p-5 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-[#172033]">{patient.full_name}</h3>
                      <p className="mt-1 text-xs text-[#64748B]">
                        {[patient.age != null ? `Age ${patient.age}` : '', patient.gender, patient.phone]
                          .filter(Boolean)
                          .join(' · ') || 'No optional details added'}
                      </p>
                    </div>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] font-bold text-[#4F46E5]">
                      {getInitials(patient.full_name)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => startPatientConsultation(patient)}
                    className="mt-5 w-full rounded-xl border border-[#E0E7FF] bg-[#F5F7FF] px-4 py-2.5 text-sm font-bold text-[#4F46E5] transition hover:bg-[#EEF2FF]"
                  >
                    Start consultation
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Appointments */}
        <div className="mt-10">
          <h2 className="text-xl font-bold text-[#172033] mb-6">Upcoming Appointments</h2>
          {activeAppointments.length === 0 ? (
            <div className="bg-white/80 backdrop-blur-xl p-10 rounded-3xl border border-white shadow-[0_15px_35px_rgba(0,0,0,0.04)] text-center">
              <p className="text-sm font-medium text-[#64748B]">No upcoming appointments.</p>
              <p className="text-xs text-[#94A3B8] mt-1">All today's visits have been completed.</p>
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {activeAppointments.map((appt) => (
              <div key={appt.id} onClick={() => navigate(`/doctor/patient/${appt.id}`, { state: { patient: appt } })} className="cursor-pointer h-full">
                <AppointmentCard patient={appt} patientName={appt.patientName} time={appt.time} condition={appt.condition} isNext={appt.isNext} />
              </div>
            ))}
          </div>
          )}
        </div>
      </div>

      {isPatientModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isSavingPatient) {
              setIsPatientModalOpen(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-patient-title"
            className="my-auto w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id="add-patient-title" className="text-xl font-extrabold text-[#172033]">Add New Patient</h2>
                <p className="mt-1 text-sm text-[#64748B]">First and last name are required.</p>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                disabled={isSavingPatient}
                onClick={() => setIsPatientModalOpen(false)}
                className="rounded-lg p-2 text-[#64748B] transition hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePatient} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-[#334155]">First name *</span>
                  <input
                    required
                    maxLength={100}
                    value={patientForm.first_name}
                    onChange={(event) => setPatientForm((current) => ({ ...current, first_name: event.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-[#334155]">Last name *</span>
                  <input
                    required
                    maxLength={100}
                    value={patientForm.last_name}
                    onChange={(event) => setPatientForm((current) => ({ ...current, last_name: event.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-[#334155]">Age</span>
                  <input
                    type="number"
                    min={0}
                    max={130}
                    step={1}
                    value={patientForm.age}
                    onChange={(event) => setPatientForm((current) => ({ ...current, age: event.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-[#334155]">Gender</span>
                  <select
                    value={patientForm.gender}
                    onChange={(event) => setPatientForm((current) => ({ ...current, gender: event.target.value }))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                  >
                    <option value="">Not specified</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="nonbinary">Non-binary</option>
                    <option value="other">Other</option>
                    <option value="prefer_not_to_say">Prefer not to say</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-[#334155]">Phone</span>
                <input
                  type="tel"
                  maxLength={32}
                  autoComplete="tel"
                  value={patientForm.phone}
                  onChange={(event) => setPatientForm((current) => ({ ...current, phone: event.target.value }))}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                />
              </label>
              {patientFormError && (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {patientFormError}
                </p>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={isSavingPatient}
                  onClick={() => setIsPatientModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingPatient}
                  className="rounded-xl bg-[#4F46E5] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#4338CA] disabled:cursor-wait disabled:opacity-60"
                >
                  {isSavingPatient ? 'Saving...' : 'Save Patient'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* ========================================= */}
      {/* CUSTOM ANIMATION STYLES                   */}
      {/* ========================================= */}
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes float-slow {
          0%   { transform: translateY(0px) rotate(0deg) scale(1); filter: brightness(1); }
          50%  { transform: translateY(-15px) rotate(1deg) scale(1.02); filter: brightness(1.05); }
          100% { transform: translateY(0px) rotate(0deg) scale(1); filter: brightness(1); }
        }

        @media (prefers-reduced-motion: no-preference) {
          .animate-float-slow {
            animation: float-slow 8s ease-in-out infinite;
          }
        }
      `}} />
    </div>
  );
}