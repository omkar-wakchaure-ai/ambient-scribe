import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Info, Sparkles, Loader2 } from 'lucide-react';
import Button from '../../components/common/Button';
import DocumentViewer from '../../components/doctor/DocumentViewer';
import HistoryTimeline from '../../components/doctor/HistoryTimeline';
import { useAuth } from '../../context/AuthContext';
import {
  addDoctorResponse,
  getPatientMessages,
  getPrevisitNote,
  getReports,
  normalizePatientId,
} from '../../services/patientStore';
import {
  createConsultation,
  fetchTranscript,
  formatError,
  pollConsultation,
} from '../../services/consultationApi';

export default function PatientProfile() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const patient = location.state?.patient ?? {};
  const patientName = patient.patientName || 'Unknown Patient';
  const patientNameParts = (patient.patientName || '').trim().split(/\s+/).filter(Boolean);
  const patientFirstName = patient.patientFirstName
    || patient.patient_first_name
    || patient.firstName
    || patientNameParts[0]
    || '';
  const patientLastName = patient.patientLastName
    || patient.patient_last_name
    || patient.lastName
    || patientNameParts.slice(1).join(' ')
    || '';
  // Strictly patient-scoped: reports and the pre-visit note are keyed by
  // patientId so another patient's data can never render on this profile.
  const patientId = normalizePatientId(
    patient.patientId || patient.patientEmail || patient.id
  );
  const [noteUrl, setNoteUrl] = useState(null);
  const [notePlaybackUrl, setNotePlaybackUrl] = useState(null);
  const [reports, setReports] = useState([]);
  const [doctorMessages, setDoctorMessages] = useState([]);
  const [responseDraft, setResponseDraft] = useState('');
  const [responseError, setResponseError] = useState('');
  const [responseStatus, setResponseStatus] = useState('');
  const [patientSummary, setPatientSummary] = useState(null);
  const [summaryError, setSummaryError] = useState(null);
  const [notePlaybackError, setNotePlaybackError] = useState(null);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const audioRef = useRef(null);

  const getInitials = (name) => {
    if (!name) return 'U';
    const parts = name.replace('Dr. ', '').trim().split(' ');
    return parts.length > 1 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : name.substring(0, 2).toUpperCase();
  };

  useEffect(() => {
    if (!patientId) {
      setNoteUrl(null);
      setReports([]);
      setDoctorMessages([]);
      return;
    }
    setNoteUrl(getPrevisitNote(patientId));
    setReports(getReports(patientId));
    setDoctorMessages(getPatientMessages(patientId));
    setPatientSummary(null);
    setSummaryError(null);
  }, [patientId]);

  const handleSendResponse = (event) => {
    event.preventDefault();
    setResponseError('');
    setResponseStatus('');

    try {
      addDoctorResponse(patientId, {
        doctorName: user?.name,
        doctorEmail: user?.email,
        message: responseDraft,
      });
      setDoctorMessages(getPatientMessages(patientId));
      setResponseDraft('');
      setResponseStatus('Response sent to the patient’s My Documents in this browser.');
    } catch (error) {
      setResponseError(error.message || 'The response could not be sent.');
    }
  };

  useEffect(() => {
    let cancelled = false;
    let objectUrl;
    setNotePlaybackUrl(null);
    setNotePlaybackError(null);
    if (!noteUrl) return undefined;
    if (!/^data:audio\/wav(?:;|,)/i.test(noteUrl)) {
      setNotePlaybackError('This older recording cannot be played reliably. Ask the patient to clear it and record a new note.');
      return undefined;
    }

    fetch(noteUrl)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the saved voice note.');
        return response.blob();
      })
      .then((blob) => {
        if (!blob.size) throw new Error('The saved voice note is empty.');
        objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
        } else {
          setNotePlaybackUrl(objectUrl);
        }
      })
      .catch((error) => {
        console.error('Patient voice note could not be prepared for playback.', error);
        if (!cancelled) {
          setNotePlaybackError('This recording could not be loaded. Ask the patient to record it again.');
        }
      });

    return () => {
      cancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current.load();
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [noteUrl]);

  const handleGenerateSummary = async () => {
    if (!noteUrl || !patientId || isGeneratingSummary) return;

    setIsGeneratingSummary(true);
    setSummaryError(null);
    setPatientSummary(null);
    try {
      const audioResponse = await fetch(noteUrl);
      if (!audioResponse.ok) {
        throw new Error('Could not read the saved voice note. Please record it again.');
      }

      const audioBlob = await audioResponse.blob();
      const mimeType = audioBlob.type || 'audio/wav';
      const extension = mimeType.includes('mp4')
        ? 'm4a'
        : mimeType.includes('wav')
          ? 'wav'
          : 'webm';
      const audioFile = new File([audioBlob], `pre-visit-note.${extension}`, {
        type: mimeType,
      });
      const uploaded = await createConsultation(
        audioFile,
        undefined,
        patientId,
        patient.id ? String(patient.id) : undefined,
        patientFirstName,
        patientLastName
      );
      const job = await pollConsultation(uploaded.job_id, null, patientId);
      if (job.status !== 'completed') {
        throw new Error(job.error || 'The voice note could not be processed.');
      }

      const extraction = job.result?.extraction;
      if (!extraction) {
        throw new Error('The transcript was processed, but no patient summary was returned.');
      }

      const transcript = await fetchTranscript(uploaded.job_id, patientId);
      setPatientSummary({
        chiefComplaint: extraction.chief_complaint || '',
        symptoms: Array.isArray(extraction.symptoms) ? extraction.symptoms : [],
        segments: Array.isArray(transcript.segments) ? transcript.segments : [],
      });
    } catch (error) {
      console.error('Pre-visit summary generation failed:', error);
      setSummaryError(formatError(error));
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#FAFAFA] overflow-hidden flex flex-col pb-20">
      
      {/* ========================================= */}
      {/* AMBIENT GLOWING BACKGROUND                */}
      {/* ========================================= */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden flex items-center justify-center">
        <div className="absolute top-[-10%] left-[-5%] w-[600px] h-[600px] bg-gradient-to-br from-[#4F46E5]/10 to-[#E0F2FE]/40 rounded-full blur-[100px] animate-pulse-slow"></div>
        <div className="absolute bottom-[20%] right-[-10%] w-[700px] h-[700px] bg-gradient-to-tl from-[#3B82F6]/10 to-[#EEF2FF]/40 rounded-full blur-[120px]"></div>
      </div>

      {/* ========================================= */}
      {/* FOREGROUND CONTENT                        */}
      {/* ========================================= */}
      <div className="relative z-10 w-full max-w-6xl mx-auto p-6 md:p-10 space-y-6 mt-4">
        
        <button onClick={() => navigate('/doctor/dashboard')} className="flex items-center text-sm font-semibold text-[#64748B] hover:text-[#4F46E5] transition-colors bg-white/50 backdrop-blur-sm px-4 py-2 rounded-xl border border-white shadow-sm w-max">
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Dashboard
        </button>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          
          {/* ========================================= */}
          {/* LEFT SIDEBAR                              */}
          {/* ========================================= */}
          <div className="col-span-1 space-y-8">
            
            {/* Patient Info Card */}
            <div className="group bg-white/95 backdrop-blur-xl p-8 rounded-[2rem] border border-white shadow-[0_10px_40px_rgba(0,0,0,0.03)] hover:shadow-[0_15px_50px_rgba(79,70,229,0.08)] transition-all duration-500 text-center relative overflow-hidden">
              {/* Glossy Sheen overlay on hover */}
              <div className="absolute top-0 -inset-full h-full w-1/2 z-0 block transform -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent opacity-0 group-hover:opacity-100 group-hover:animate-shimmer pointer-events-none"></div>
              
              <div className="relative z-10">
                {/* Glassy Avatar */}
                <div className="relative overflow-hidden w-24 h-24 bg-gradient-to-br from-[#EEF2FF] to-[#E0F2FE] text-[#4F46E5] text-3xl font-extrabold rounded-full flex items-center justify-center mx-auto mb-5 shadow-[0_8px_20px_rgba(79,70,229,0.15)] ring-2 ring-white">
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 w-16 h-6 bg-gradient-to-b from-white to-transparent opacity-80 rounded-full blur-[1px]"></div>
                  <span className="relative z-10">{getInitials(patientName)}</span>
                </div>
                
                <h2 className="text-2xl font-extrabold text-[#172033] tracking-tight">{patientName}</h2>
                <p className="text-sm font-medium text-[#64748B] mt-1 mb-8">32 yrs • Male • O+ Blood</p>
                
                {/* Glowing Primary Button */}
                <button 
                  onClick={() => navigate('/doctor/consultation', { state: { patient } })} 
                  className="w-full py-3.5 bg-[#4F46E5] text-white font-semibold text-sm rounded-2xl shadow-[0_8px_20px_rgba(79,70,229,0.25)] hover:shadow-[0_12px_30px_rgba(79,70,229,0.4)] hover:-translate-y-0.5 transition-all duration-300"
                >
                  Start Ambient Scribe
                </button>
              </div>
            </div>

            {/* Doctor-to-patient response */}
            <form
              onSubmit={handleSendResponse}
              className="bg-white/95 backdrop-blur-xl p-6 rounded-[2rem] border border-white shadow-[0_10px_40px_rgba(0,0,0,0.03)]"
            >
              <h3 className="text-sm font-bold text-[#172033] mb-2 tracking-tight">
                Send a response
              </h3>
              <p className="text-xs text-[#64748B] mb-4">
                The patient can read this from My Documents in this browser.
              </p>
              <textarea
                value={responseDraft}
                onChange={(event) => setResponseDraft(event.target.value)}
                maxLength={2000}
                rows={4}
                placeholder="Write a response for the patient..."
                className="w-full resize-y rounded-xl border border-[#E5E7EB] bg-white p-3 text-sm text-[#172033] outline-none focus:border-[#4F46E5] focus:ring-2 focus:ring-[#EEF2FF]"
                aria-label="Message to patient"
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-[11px] text-[#64748B]">
                  {responseDraft.length}/2000
                </span>
                <button
                  type="submit"
                  disabled={!patientId || !responseDraft.trim()}
                  className="rounded-xl bg-[#4F46E5] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Send to patient
                </button>
              </div>
              {responseError && (
                <p role="alert" className="mt-3 text-xs font-medium text-red-600">
                  {responseError}
                </p>
              )}
              {responseStatus && (
                <p role="status" className="mt-3 text-xs font-medium text-green-700">
                  {responseStatus}
                </p>
              )}
              {doctorMessages.length > 0 && (
                <p className="mt-4 border-t border-[#E5E7EB] pt-3 text-xs text-[#64748B]">
                  {doctorMessages.length} response{doctorMessages.length === 1 ? '' : 's'} sent to this patient.
                </p>
              )}
            </form>

            {/* Pre-visit Voice Note Card */}
            <div className="bg-[#F5F9FF]/80 backdrop-blur-md p-6 rounded-[2rem] border border-[#E0F2FE] shadow-[0_8px_30px_rgba(0,0,0,0.03)] hover:shadow-md transition-shadow">
              <h3 className="text-sm font-bold text-[#172033] mb-4 tracking-tight">Pre-visit Voice Note</h3>
              {notePlaybackUrl ? (
                <audio
                  ref={audioRef}
                  controls
                  preload="metadata"
                  src={notePlaybackUrl}
                  onPlay={() => setNotePlaybackError(null)}
                  onError={() => setNotePlaybackError('This recording could not be played. Ask the patient to record it again.')}
                  className="w-full"
                />
              ) : noteUrl && !notePlaybackError ? (
                <p className="text-sm font-semibold text-[#64748B]">
                  {noteUrl ? 'Loading patient voice note...' : 'No Pre-visit Note Recorded'}
                </p>
              ) : !noteUrl ? (
                <p className="text-sm font-semibold text-[#64748B]">No Pre-visit Note Recorded</p>
              ) : null}
              {noteUrl && (
                <p className="text-[11px] text-[#64748B] mt-2">
                  Playback is local and does not require the AI backend.
                </p>
              )}
              {noteUrl && (
                <button
                  onClick={handleGenerateSummary}
                  disabled={isGeneratingSummary}
                  className="w-full flex items-center justify-center mt-3 p-3.5 bg-[#4F46E5] text-white rounded-xl text-sm font-bold shadow-sm hover:bg-[#4338CA] disabled:opacity-60 disabled:cursor-wait transition-colors"
                >
                  {isGeneratingSummary ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4 mr-2" />
                  )}
                  {isGeneratingSummary ? 'Generating summary...' : 'Generate AI Summary'}
                </button>
              )}
              {summaryError && (
                <p role="alert" className="text-xs text-red-600 mt-3">
                  {summaryError}
                </p>
              )}
              {notePlaybackError && (
                <p role="alert" className="text-xs text-red-600 mt-3">
                  {notePlaybackError}
                </p>
              )}
              {patientSummary && (
                <div className="mt-4 p-4 bg-white/90 rounded-xl border border-[#E0F2FE] text-left">
                  <h4 className="text-sm font-bold text-[#172033]">Patient-reported summary</h4>
                  {patientSummary.chiefComplaint ? (
                    <p className="text-sm text-[#334155] mt-2">{patientSummary.chiefComplaint}</p>
                  ) : (
                    <p className="text-sm text-[#64748B] mt-2">
                      No clear main concern was extracted. Review the transcript with the patient.
                    </p>
                  )}
                  {patientSummary.symptoms.length > 0 && (
                    <ul className="list-disc pl-5 mt-2 space-y-1 text-xs text-[#475569]">
                      {patientSummary.symptoms.map((symptom, index) => (
                        <li key={`${symptom.name || 'symptom'}-${index}`}>
                          {[symptom.name, symptom.duration, symptom.severity]
                            .filter(Boolean)
                            .join(' - ')}
                        </li>
                      ))}
                    </ul>
                  )}
                  {patientSummary.segments.length > 0 && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-semibold text-[#4F46E5]">
                        Review original-language transcript
                      </summary>
                      <div className="mt-2 space-y-2 text-xs text-[#475569]">
                        {patientSummary.segments.map((segment, index) => (
                          <p key={`${segment.start}-${index}`}>
                            <span className="font-semibold">{segment.speaker}: </span>
                            {segment.text}
                          </p>
                        ))}
                      </div>
                    </details>
                  )}
                  <p className="text-[11px] text-[#64748B] mt-3">
                    AI-generated from the patient’s voice note. Confirm details with the patient.
                  </p>
                </div>
              )}
              {!noteUrl && (
                <p className="flex items-center justify-center text-[11px] font-medium text-[#64748B] mt-3">
                  <Info className="w-3.5 h-3.5 mr-1.5" />
                  Recorded on the patient's booking screen (demo, stored locally).
                </p>
              )}
            </div>

            <DocumentViewer documents={patient.documents || []} />
          </div>

          {/* ========================================= */}
          {/* RIGHT SIDEBAR (HISTORY)                   */}
          {/* ========================================= */}
          <div className="col-span-2 bg-white/95 backdrop-blur-xl p-8 rounded-[2rem] border border-white shadow-[0_10px_40px_rgba(0,0,0,0.03)]">
            <h3 className="text-2xl font-extrabold text-[#172033] mb-8 tracking-tight">Patient History & Reports</h3>
            <HistoryTimeline reports={reports} />
          </div>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{__html: `
        @keyframes pulse-slow {
          0%, 100% { opacity: 0.6; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.05); }
        }
        .animate-pulse-slow { animation: pulse-slow 6s ease-in-out infinite; }
        @keyframes shimmer { 100% { transform: translateX(300%) skewX(-12deg); } }
        .animate-shimmer { animation: shimmer 1.5s infinite; }
      `}} />
    </div>
  );
}