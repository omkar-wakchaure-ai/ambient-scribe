import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarPlus, FileText, LogOut, X, ChevronDown, ChevronUp } from 'lucide-react';
import { useAuth } from '../../context/AuthContext'; // Import the auth context
import DocumentViewer from '../../components/doctor/DocumentViewer';
import {
  getPatientMessages,
  markPatientMessageRead,
  normalizePatientId,
} from '../../services/patientStore';
import { fetchPatientVisits, formatError } from '../../services/consultationApi';

// Ensure your image path is correct
import glassHeartImg from '../../assets/glass-heart.png';

export default function PatientDashboard() {
  const navigate = useNavigate();
  const { user, logout } = useAuth(); // Get the logout function
  const [isDropdownOpen, setIsDropdownOpen] = useState(false); // State for the dropdown
  const [showDocuments, setShowDocuments] = useState(false); // State for the documents modal

  const [documents, setDocuments] = useState([]);
  const [reports, setReports] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState('');
  const [messages, setMessages] = useState([]);
  const [openReport, setOpenReport] = useState(null);
  const [openMessage, setOpenMessage] = useState(null);

  const loadDocuments = () => {
    let uploaded = [];
    try {
      uploaded = JSON.parse(localStorage.getItem('patient_uploaded_docs') || '[]');
    } catch (error) {
      uploaded = [];
    }

    const patientEmail = normalizePatientId(user?.email);
    if (!patientEmail) {
      setDocuments([]);
      setMessages([]);
      return;
    }
    setDocuments(
      (Array.isArray(uploaded) ? uploaded : []).filter(
        (document) => normalizePatientId(document.patientEmail) === patientEmail
      )
    );
    setMessages(getPatientMessages(patientEmail));
  };

  useEffect(() => {
    loadDocuments();
  }, [user?.email]);

  useEffect(() => {
    let active = true;
    setReportsLoading(true);
    setReportsError('');
    fetchPatientVisits()
      .then(({ visits = [] }) => {
        if (!active) return;
        const completedVisits = Array.isArray(visits)
          ? visits.filter((visit) => visit.status === 'completed')
          : [];
        setReports(completedVisits.map((visit) => ({
          id: visit.job_id,
          jobId: visit.job_id,
          date: visit.completed_at
            ? new Date(visit.completed_at * 1000).toLocaleString()
            : 'Completed visit',
          soap_note: visit.soap_summary || '',
          actions: visit.actions || {},
        })));
      })
      .catch((error) => {
        if (active) setReportsError(formatError(error));
      })
      .finally(() => {
        if (active) setReportsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.patient_key]);

  useEffect(() => {
    if (showDocuments) loadDocuments();
  }, [showDocuments]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === 'medscribe_patient_messages') loadDocuments();
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [user?.email]);

  const handleOpenMessage = (message) => {
    const patientEmail = normalizePatientId(user?.email);
    const isOpening = openMessage !== message.id;
    setOpenMessage(isOpening ? message.id : null);
    if (isOpening && !message.readAt) {
      markPatientMessageRead(patientEmail, message.id);
      setMessages(getPatientMessages(patientEmail));
    }
  };

  const unreadMessages = messages.filter((message) => !message.readAt).length;

  const getInitials = (name) => {
    if (!name) return 'U';
    const parts = name.trim().split(' ');
    return parts.length > 1 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : name.substring(0, 2).toUpperCase();
  };

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <div className="relative min-h-screen bg-[#FAFAFA] overflow-hidden flex items-center">
      
      {/* ========================================= */}
      {/* 3D BACKGROUND ANIMATION LAYER (RIGHT SIDE)*/}
      {/* ========================================= */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute top-1/2 right-[5%] -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-br from-[#E0F2FE]/70 to-[#EEF2FF]/70 rounded-full blur-[100px]"></div>
        
        <div className="absolute top-1/2 right-[-5%] lg:right-[2%] -translate-y-1/2 w-[600px] h-[600px] lg:w-[750px] lg:h-[750px] flex items-center justify-center opacity-70">
          <div className="absolute inset-[15%] border-[3px] border-[#4F46E5] rounded-full opacity-0 animate-pulse-wave" style={{ animationDelay: '0s' }}></div>
          <div className="absolute inset-[15%] border-[3px] border-[#3B82F6] rounded-full opacity-0 animate-pulse-wave" style={{ animationDelay: '0.75s' }}></div>
          <div className="absolute inset-[15%] border-[2px] border-[#E0F2FE] rounded-full opacity-0 animate-pulse-wave" style={{ animationDelay: '1.5s' }}></div>

          <div className="relative w-full h-full animate-heartbeat flex items-center justify-center">
            <img 
              src={glassHeartImg} 
              alt="Medical AI Heart" 
              className="w-3/4 h-3/4 object-contain filter drop-shadow-[0_0_50px_rgba(79,70,229,0.4)]"
              style={{
                WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,1) 40%, rgba(0,0,0,0) 70%)',
                maskImage: 'radial-gradient(circle, rgba(0,0,0,1) 40%, rgba(0,0,0,0) 70%)'
              }}
            />
            <div className="absolute inset-0 bg-[#4F46E5] mix-blend-color opacity-20 rounded-full" 
                 style={{ WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,1) 30%, rgba(0,0,0,0) 70%)' }}>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================= */}
      {/* FOREGROUND CONTENT (LEFT SIDE)            */}
      {/* ========================================= */}
      <div className="relative z-10 w-full max-w-[1400px] mx-auto px-6 md:px-12 lg:px-20 py-12">
        
        <div className="w-full lg:w-7/12 space-y-12">
          
          {/* HEADER with Interactive Glassy Avatar */}
          <header className="flex items-center space-x-5 relative">
            
            {/* Avatar Profile Wrapper */}
            <div className="relative">
              <button 
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="relative overflow-hidden w-16 h-16 bg-white/70 backdrop-blur-md text-[#3B82F6] font-extrabold text-2xl rounded-full flex items-center justify-center shadow-[0_8px_20px_rgba(59,130,246,0.15)] ring-2 ring-white hover:ring-[#E0F2FE] hover:shadow-[0_12px_25px_rgba(59,130,246,0.25)] transition-all duration-300 z-20 cursor-pointer"
              >
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-12 h-5 bg-gradient-to-b from-white to-transparent opacity-90 rounded-full blur-[1px]"></div>
                <span className="relative z-10">{getInitials(user?.name)}</span>
              </button>

              {/* Glassy Dropdown Menu */}
              {isDropdownOpen && (
                <>
                  {/* Invisible overlay to close dropdown when clicking outside */}
                  <div className="fixed inset-0 z-10" onClick={() => setIsDropdownOpen(false)}></div>
                  
                  <div className="absolute top-[110%] left-0 w-48 bg-white/95 backdrop-blur-xl border border-white shadow-[0_15px_40px_rgba(0,0,0,0.12)] rounded-2xl py-2 z-20 animate-in fade-in slide-in-from-top-2 duration-200">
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

            <div>
              <h1 className="text-3xl font-extrabold text-[#172033] tracking-tight">Hello, {user?.name?.split(' ')[0]}</h1>
              <p className="text-[#64748B] text-base font-medium mt-1">How are you feeling today?</p>
            </div>
          </header>

          {/* CARDS CONTAINER */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            
            <div className="group relative overflow-hidden bg-white/90 backdrop-blur-xl p-8 rounded-[2rem] shadow-[0_10px_40px_rgba(0,0,0,0.03)] ring-1 ring-white hover:shadow-[0_15px_50px_rgba(79,70,229,0.12)] transition-all duration-300 flex flex-col justify-between h-full min-h-[320px]">
              <div className="absolute top-0 -inset-full h-full w-1/2 z-0 block transform -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent opacity-0 group-hover:opacity-100 group-hover:animate-shimmer pointer-events-none"></div>

              <div className="relative z-10">
                <div className="w-14 h-14 bg-gradient-to-br from-[#EEF2FF] to-[#E0F2FE] rounded-2xl flex items-center justify-center mb-6 border border-white shadow-sm">
                  <CalendarPlus className="w-6 h-6 text-[#4F46E5]" />
                </div>
                <h3 className="text-xl font-bold text-[#172033] tracking-tight">Need to see a doctor?</h3>
                <p className="text-[#64748B] text-sm mt-3 mb-8 leading-relaxed">
                  Schedule your next visit and pre-record your symptoms to save time.
                </p>
              </div>
              
              <button 
                onClick={() => navigate('/patient/book')}
                className="relative z-10 w-full py-4 bg-[#4F46E5] text-white font-semibold text-sm rounded-2xl shadow-[0_8px_20px_rgba(79,70,229,0.25)] hover:shadow-[0_12px_30px_rgba(79,70,229,0.4)] hover:-translate-y-0.5 transition-all duration-300"
              >
                Book Appointment
              </button>
            </div>

            <div className="group relative overflow-hidden bg-white/90 backdrop-blur-xl p-8 rounded-[2rem] shadow-[0_10px_40px_rgba(0,0,0,0.03)] ring-1 ring-white hover:shadow-[0_15px_50px_rgba(59,130,246,0.12)] transition-all duration-300 flex flex-col justify-between h-full min-h-[320px]">
              <div className="absolute top-0 -inset-full h-full w-1/2 z-0 block transform -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent opacity-0 group-hover:opacity-100 group-hover:animate-shimmer pointer-events-none"></div>

              <div className="relative z-10">
                <div className="w-14 h-14 bg-gradient-to-br from-[#F5F9FF] to-[#E0F2FE] rounded-2xl flex items-center justify-center mb-6 border border-white shadow-sm">
                  <FileText className="w-6 h-6 text-[#3B82F6]" />
                </div>
                <h3 className="text-xl font-bold text-[#172033] tracking-tight">My Documents</h3>
                <p className="text-[#64748B] text-sm mt-3 mb-8 leading-relaxed">
                  View past prescriptions, SOAP notes, and upload new lab reports.
                </p>
              </div>
              
              <button 
                onClick={() => setShowDocuments(true)}
                className="relative z-10 flex w-full items-center justify-center py-4 bg-white/60 backdrop-blur-sm border border-[#E5E7EB] text-[#172033] font-semibold text-sm rounded-2xl hover:bg-white hover:border-[#D1D5DB] hover:shadow-sm transition-all duration-300"
              >
                View Records
                {unreadMessages > 0 && (
                  <span className="ml-2 rounded-full bg-[#4F46E5] px-2 py-1 text-[10px] font-bold text-white">
                    {unreadMessages} new
                  </span>
                )}
              </button>
            </div>

          </div>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{__html: `
        @keyframes heartbeat {
          0%   { transform: scale(1); filter: brightness(1); }
          15%  { transform: scale(1.05); filter: brightness(1.1); }
          30%  { transform: scale(1); filter: brightness(1); }
          45%  { transform: scale(1.05); filter: brightness(1.1); }
          100% { transform: scale(1); filter: brightness(1); }
        }

        @keyframes pulse-wave {
          0%   { transform: scale(0.5); opacity: 0.5; stroke-width: 4px; }
          100% { transform: scale(1.6); opacity: 0; stroke-width: 1px; }
        }

        @keyframes shimmer {
          100% { transform: translateX(300%) skewX(-12deg); }
        }

        @media (prefers-reduced-motion: no-preference) {
          .animate-heartbeat { animation: heartbeat 2s ease-in-out infinite; }
          .animate-pulse-wave { animation: pulse-wave 3s cubic-bezier(0.25, 0.46, 0.45, 0.94) infinite; }
          .animate-shimmer { animation: shimmer 1.5s infinite; }
        }
      `}} />

      {/* ========================================= */}
      {/* DOCUMENTS MODAL                           */}
      {/* ========================================= */}
      {showDocuments && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
          <div className="absolute inset-0 bg-[#172033]/40 backdrop-blur-sm" onClick={() => setShowDocuments(false)}></div>
          <div className="relative z-10 w-full max-w-lg bg-white/95 backdrop-blur-xl rounded-[2rem] border border-white shadow-[0_20px_60px_rgba(0,0,0,0.15)] overflow-hidden">
            <div className="flex items-center justify-between p-6 border-b border-[#E5E7EB]/50">
              <div>
                <h3 className="text-lg font-extrabold text-[#172033] tracking-tight">My Records</h3>
                <p className="text-xs text-[#64748B] mt-1">My consultation reports and uploaded documents.</p>
              </div>
              <button
                onClick={() => setShowDocuments(false)}
                className="p-2 text-[#64748B] hover:text-[#4F46E5] hover:bg-[#EEF2FF] rounded-xl transition-colors"
                aria-label="Close records"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-4 space-y-4">
              {messages.length > 0 && (
                <section>
                  <h4 className="text-sm font-bold text-[#172033] px-4 py-2 tracking-tight">
                    Messages from your doctor
                  </h4>
                  <div className="space-y-2">
                    {messages.map((message) => {
                      const open = openMessage === message.id;
                      return (
                        <article
                          key={message.id}
                          className="overflow-hidden rounded-2xl border border-[#E0F2FE] bg-[#F5F9FF]"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenMessage(message)}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-bold text-[#172033]">
                                {message.doctorName || 'Your doctor'}
                              </span>
                              <span className="block text-[11px] font-medium text-[#64748B] mt-0.5">
                                {new Date(message.createdAt).toLocaleString()}
                              </span>
                            </span>
                            {!message.readAt && (
                              <span className="flex-shrink-0 rounded-full bg-[#4F46E5] px-2 py-1 text-[10px] font-bold text-white">
                                New
                              </span>
                            )}
                          </button>
                          {open && (
                            <p className="whitespace-pre-wrap px-4 pb-4 text-sm leading-relaxed text-[#334155]">
                              {message.message}
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Scoped SOAP reports */}
              <div>
                <h4 className="text-sm font-bold text-[#172033] px-4 py-2 tracking-tight">Completed Visit Results</h4>
                {reportsLoading && <p className="px-4 py-2 text-sm text-[#64748B]">Loading your visits…</p>}
                {reportsError && <p role="alert" className="px-4 py-2 text-sm text-red-700">{reportsError}</p>}
                {!reportsLoading && !reportsError && reports.length === 0 && (
                  <p className="px-4 py-2 text-sm text-[#64748B]">No completed visits are available.</p>
                )}
                <div className="space-y-2">
                  {reports.map((report) => {
                      const rid = report.id || report.jobId || report.date;
                      const open = openReport === rid;
                      return (
                        <div key={rid} className="bg-[#F5F9FF] border border-[#E0F2FE] rounded-2xl overflow-hidden">
                          <button
                            onClick={() => setOpenReport(open ? null : rid)}
                            className="w-full flex items-center justify-between px-4 py-3 text-left"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-[#172033] truncate">Visit summary</p>
                              <p className="text-[11px] font-medium text-[#64748B] mt-0.5">
                                {report.date} · {report.jobId ? `Job ${report.jobId}` : 'saved locally'}
                              </p>
                            </div>
                            {open ? (
                              <ChevronUp className="w-4 h-4 text-[#4F46E5] flex-shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-[#4F46E5] flex-shrink-0" />
                            )}
                          </button>
                          {open && (
                            <div className="px-4 pb-4">
                              <pre className="text-xs text-[#172033] leading-relaxed bg-white border border-[#E0F2FE] rounded-xl p-3 whitespace-pre-wrap font-sans">
                                {report.soap_note || 'No SOAP note generated for this consultation.'}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                  })}
                </div>
              </div>

              <DocumentViewer
                documents={documents}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}