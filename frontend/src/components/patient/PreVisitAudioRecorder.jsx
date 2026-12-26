import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Download, Trash2, CheckCircle2 } from 'lucide-react';
import useAudioRecorder from '../../hooks/useAudioRecorder';
import { getPrevisitNote, setPrevisitNote } from '../../services/patientStore';

export default function PreVisitAudioRecorder({ patientId }) {
  const [noteUrl, setNoteUrl] = useState(null);
  const [playbackUrl, setPlaybackUrl] = useState(null);
  const [savedForDoctor, setSavedForDoctor] = useState(false);
  const [playbackError, setPlaybackError] = useState(null);
  const [storageError, setStorageError] = useState(null);
  const audioRef = useRef(null);
  const isLegacyRecording = Boolean(noteUrl && !/^data:audio\/wav(?:;|,)/i.test(noteUrl));

  // Scope the voice note to this patient only. Without a patientId the note
  // is not persisted anywhere (prevents cross-patient contamination).
  useEffect(() => {
    if (!patientId) {
      setNoteUrl(null);
      return;
    }
    setNoteUrl(getPrevisitNote(patientId));
  }, [patientId]);

  const saveNoteToStorage = (blob) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string' || !patientId) {
          throw new Error('The recording could not be saved for this patient.');
        }
        setPrevisitNote(patientId, reader.result);
        setNoteUrl(reader.result);
        setStorageError(null);
        setSavedForDoctor(true);
        setTimeout(() => setSavedForDoctor(false), 2500);
      } catch (error) {
        console.error('Pre-visit audio could not be saved.', error);
        setStorageError('The recording could not be saved in this browser. Clear some site storage and try again.');
      }
    };
    reader.onerror = () => {
      setStorageError('The recording could not be read. Please record it again.');
    };
    reader.readAsDataURL(blob);
  };

  const {
    isRecording,
    inputLevel,
    startRecording,
    stopRecording,
    error: recordingError,
  } = useAudioRecorder({ onStop: saveNoteToStorage });

  useEffect(() => {
    let cancelled = false;
    let objectUrl;
    setPlaybackUrl(null);
    setPlaybackError(null);
    if (!noteUrl) return undefined;
    if (!/^data:audio\/wav(?:;|,)/i.test(noteUrl)) {
      setPlaybackError('This older recording cannot be played reliably. Clear it and record a new note.');
      return undefined;
    }

    fetch(noteUrl)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the saved recording.');
        return response.blob();
      })
      .then((blob) => {
        if (!blob.size) throw new Error('The saved recording is empty.');
        objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
        } else {
          setPlaybackUrl(objectUrl);
        }
      })
      .catch((error) => {
        console.error('Pre-visit audio could not be prepared for playback.', error);
        if (!cancelled) {
          setPlaybackError('This recording could not be loaded. Please clear it and record again.');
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

  const handleDownload = () => {
    if (!noteUrl) return;
    const link = document.createElement('a');
    link.href = noteUrl;
    const mimeType = noteUrl.match(/^data:([^;,]+)/)?.[1] || 'audio/wav';
    const extension = mimeType.includes('wav') ? 'wav' : mimeType.includes('mp4') ? 'm4a' : 'webm';
    link.download = `pre-visit-note.${extension}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClear = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    if (patientId) setPrevisitNote(patientId, null);
    setNoteUrl(null);
  };

  return (
    <div className="bg-white/95 backdrop-blur-xl border border-white rounded-[2rem] p-8 shadow-[0_10px_40px_rgba(0,0,0,0.03)] ring-1 ring-white/50 text-center relative overflow-hidden transition-all duration-300 hover:shadow-[0_15px_40px_rgba(79,70,229,0.06)] h-full flex flex-col items-center justify-center">

      {isRecording && (
        <div className="absolute inset-0 flex items-center justify-center z-0 pointer-events-none">
          <div className="w-[300px] h-[300px] bg-red-500/10 rounded-full blur-[50px] animate-pulse"></div>
        </div>
      )}

      <div className="relative z-10 flex flex-col items-center w-full">
        <h3 className="text-lg font-extrabold text-[#172033] mb-2 tracking-tight">Voice Note (Optional)</h3>
        <p className="text-sm font-medium text-[#64748B] mb-6 max-w-sm">
          Describe symptoms in Hindi, English, Marathi, or another language. Speak close to the microphone for a clear recording your doctor can summarize.
        </p>

        <div className="flex justify-center mb-2">
          <div className="relative">
            {isRecording && (
              <>
                <div className="absolute inset-0 bg-red-400 opacity-30 rounded-full animate-ping"></div>
                <div className="absolute -inset-4 border border-red-200 rounded-full animate-pulse"></div>
              </>
            )}

            <button
              onClick={isRecording ? stopRecording : startRecording}
              className={`relative z-10 w-24 h-24 rounded-[2rem] flex items-center justify-center transition-all duration-300 shadow-md border ${
                isRecording
                  ? 'bg-white text-[#DC2626] border-[#FEE2E2] shadow-[0_10px_30px_rgba(220,38,38,0.2)] scale-105'
                  : 'bg-gradient-to-br from-[#EEF2FF] to-[#E0F2FE] text-[#4F46E5] border-white hover:scale-105 hover:shadow-[0_12px_25px_rgba(79,70,229,0.2)]'
              }`}
            >
              {isRecording ? <Square className="w-10 h-10" fill="currentColor" /> : <Mic className="w-10 h-10" />}
            </button>
          </div>
        </div>

        {isRecording && (
          <div
            role="meter"
            aria-label="Microphone input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(inputLevel * 100)}
            className="w-40 h-2 mt-2 overflow-hidden rounded-full bg-slate-100"
          >
            <div
              className="h-full rounded-full bg-emerald-500 transition-[width]"
              style={{ width: `${Math.round(inputLevel * 100)}%` }}
            />
          </div>
        )}

        <div className="h-8 mt-4 flex items-center justify-center">
          {isRecording ? (
            <span className="flex items-center text-sm font-bold text-[#DC2626] animate-pulse bg-red-50 px-4 py-1.5 rounded-full border border-red-100">
              <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] mr-2"></span>
              Recording...
            </span>
          ) : noteUrl ? (
            <span className="flex items-center text-xs font-semibold text-[#16A34A] bg-[#DCFCE7] px-4 py-1.5 rounded-full border border-[#BBF7D0]">
              <CheckCircle2 className="w-4 h-4 mr-2" />
              {isLegacyRecording ? 'Re-record required' : savedForDoctor ? 'Saved for doctor' : 'Note recorded'}
            </span>
          ) : (
            <span className="text-sm font-semibold text-[#4F46E5] opacity-0 transition-opacity">Recording...</span>
          )}
        </div>

        {recordingError && (
          <p role="alert" className="text-xs font-medium text-red-600 mt-2 max-w-sm">
            {recordingError}
          </p>
        )}
        {storageError && (
          <p role="alert" className="text-xs font-medium text-red-600 mt-2 max-w-sm">
            {storageError}
          </p>
        )}
        {playbackError && (
          <p role="alert" className="text-xs font-medium text-red-600 mt-2 max-w-sm">
            {playbackError}
          </p>
        )}

        {noteUrl && !isRecording && (
          <div className="mt-2 flex items-center space-x-2">
            {!isLegacyRecording && (
              <audio
                ref={audioRef}
                controls
                preload="metadata"
                src={playbackUrl || undefined}
                onPlay={() => setPlaybackError(null)}
                onError={() => setPlaybackError('This recording could not be played. Please clear it and record again.')}
                className="h-9 max-w-[220px]"
              />
            )}
            <button
              onClick={handleDownload}
              className="flex items-center text-xs font-bold text-[#3B82F6] bg-white px-3 py-2 rounded-xl border border-[#E0F2FE] hover:bg-[#E0F2FE] transition-colors"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" /> Download
            </button>
            <button
              onClick={handleClear}
              className="flex items-center text-xs font-bold text-[#DC2626] bg-white px-3 py-2 rounded-xl border border-[#FEE2E2] hover:bg-[#FEF2F2] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Clear
            </button>
          </div>
        )}
      </div>
    </div>
  );
}