import React, { useEffect, useState } from 'react';
import { FileText, Download, Eye, X } from 'lucide-react';
import { getPatientDocument } from '../../services/documentArchive';

export default function DocumentViewer({ documents = [] }) {
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewState, setPreviewState] = useState({ status: 'idle' });
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    if (!previewDoc) return undefined;

    let active = true;
    let objectUrl;
    setPreviewState({ status: 'loading' });

    getPatientDocument(previewDoc.id)
      .then((record) => {
        if (!active) return;
        if (!record) {
          setPreviewState({ status: 'missing' });
          return;
        }
        objectUrl = URL.createObjectURL(record.blob);
        setPreviewState({
          status: 'ready',
          url: objectUrl,
          mimeType: record.type || record.blob.type,
        });
      })
      .catch((error) => {
        console.error('Patient document could not be loaded from the local archive.', error);
        if (active) setPreviewState({ status: 'error' });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewDoc]);

  const handleDownload = async (doc) => {
    setDownloadError('');
    try {
      const record = await getPatientDocument(doc.id);
      if (!record) {
        setDownloadError(`The original file for "${doc.name}" is not available in this browser.`);
        return;
      }

      const link = document.createElement('a');
      link.href = URL.createObjectURL(record.blob);
      link.download = doc.name.split(/[\\/]/).pop() || 'document';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      console.error('Patient document could not be downloaded from the local archive.', error);
      setDownloadError(`Could not download "${doc.name}".`);
    }
  };

  const isPdf = previewState.mimeType === 'application/pdf' || /\.pdf$/i.test(previewDoc?.name || '');
  const isImage = previewState.mimeType?.startsWith('image/')
    || /\.(jpe?g|png|webp|gif)$/i.test(previewDoc?.name || '');

  return (
    <div className="bg-white/95 backdrop-blur-xl rounded-[2rem] border border-white shadow-[0_10px_40px_rgba(0,0,0,0.03)] overflow-hidden">
      
      {/* Header */}
      <div className="p-6 border-b border-[#E5E7EB]/50 bg-gradient-to-b from-[#FAFAFA]/50 to-transparent">
        <h3 className="text-base font-extrabold text-[#172033] flex items-center tracking-tight">
          <div className="w-8 h-8 rounded-lg bg-[#EEF2FF] flex items-center justify-center mr-3 border border-[#E0F2FE]">
            <FileText className="w-4 h-4 text-[#4F46E5]" />
          </div>
          Patient Documents
        </h3>
      </div>
      
      {/* List */}
      <div className="p-3">
        {documents.length === 0 && (
          <p className="px-4 py-8 text-center text-sm font-medium text-[#64748B]">
            No documents uploaded yet.
          </p>
        )}
        {downloadError && (
          <p role="alert" className="px-4 pb-3 text-xs font-medium text-red-600">
            {downloadError}
          </p>
        )}
        {documents.map(doc => (
          <div key={doc.id} className="flex items-center justify-between p-4 hover:bg-[#F5F9FF] rounded-2xl transition-all duration-300 group cursor-pointer border border-transparent hover:border-[#E0F2FE] hover:shadow-sm">
            <div
              className="flex items-center space-x-4 min-w-0"
              onClick={() => setPreviewDoc(doc)}
            >
              <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center shadow-sm group-hover:bg-[#EEF2FF] group-hover:border-[#E0F2FE] transition-colors">
                <FileText className="w-5 h-5 text-[#64748B] group-hover:text-[#4F46E5] transition-colors" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#172033] truncate max-w-[160px] tracking-tight">{doc.name}</p>
                <p className="text-[11px] font-medium text-[#64748B] mt-0.5">{doc.type} • {doc.date}</p>
              </div>
            </div>
            
            {/* Hover Actions */}
            <div className="flex space-x-1.5 opacity-0 group-hover:opacity-100 transition-opacity translate-x-2 group-hover:translate-x-0 duration-300">
              <button
                onClick={() => {
                  setDownloadError('');
                  setPreviewDoc(doc);
                }}
                className="p-2 text-[#3B82F6] bg-white border border-[#E0F2FE] hover:bg-[#E0F2FE] hover:shadow-[0_0_15px_rgba(59,130,246,0.2)] rounded-xl transition-all"
                aria-label={`Preview ${doc.name}`}
              >
                <Eye className="w-4 h-4" />
              </button>
              <button
                onClick={() => handleDownload(doc)}
                className="p-2 text-[#4F46E5] bg-white border border-[#E0F2FE] hover:bg-[#EEF2FF] hover:shadow-[0_0_15px_rgba(79,70,229,0.2)] rounded-xl transition-all"
                aria-label={`Download ${doc.name}`}
              >
                <Download className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Preview panel */}
      {previewDoc && (
        <div className="p-4 mx-3 mb-3 bg-[#F5F9FF]/80 backdrop-blur rounded-2xl border border-[#E0F2FE]">
          <div className="flex items-center justify-between mb-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#172033] truncate">{previewDoc.name}</p>
              <p className="text-[11px] font-medium text-[#64748B]">{previewDoc.type} • {previewDoc.date}</p>
            </div>
            <button
              onClick={() => {
                setPreviewDoc(null);
                setPreviewState({ status: 'idle' });
              }}
              className="p-1.5 text-[#94A3B8] hover:text-[#64748B] hover:bg-white rounded-lg transition-colors"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {previewState.status === 'loading' && (
            <p className="text-xs text-[#64748B] bg-white/90 border border-[#E0F2FE] rounded-xl p-4">
              Loading original document...
            </p>
          )}
          {previewState.status === 'missing' && (
            <p className="text-xs text-[#64748B] bg-white/90 border border-[#E0F2FE] rounded-xl p-4">
              The original file is not available in this browser. Documents uploaded before local file archiving was enabled only have saved details.
            </p>
          )}
          {previewState.status === 'error' && (
            <p role="alert" className="text-xs text-red-600 bg-white/90 border border-red-100 rounded-xl p-4">
              The original document could not be loaded from this browser.
            </p>
          )}
          {previewState.status === 'ready' && isPdf && (
            <iframe
              src={previewState.url}
              title={`Preview of ${previewDoc.name}`}
              className="w-full h-[420px] bg-white border border-[#E0F2FE] rounded-xl"
            />
          )}
          {previewState.status === 'ready' && isImage && (
            <img
              src={previewState.url}
              alt={previewDoc.name}
              className="max-h-[420px] max-w-full mx-auto object-contain bg-white border border-[#E0F2FE] rounded-xl"
            />
          )}
          {previewState.status === 'ready' && !isPdf && !isImage && (
            <p className="text-xs text-[#64748B] bg-white/90 border border-[#E0F2FE] rounded-xl p-4">
              Preview is not available for this file type. Use Download to open the original file.
            </p>
          )}
        </div>
      )}
    </div>
  );
}