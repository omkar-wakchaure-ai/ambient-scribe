import { useEffect, useRef, useState } from 'react';

const OUTPUT_SAMPLE_RATE = 16000;

const createWavBlob = (chunks, sourceSampleRate) => {
  const sourceLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
  if (!sourceLength) throw new Error('No audio frames were captured. Please record again.');

  const sourceSamples = new Float32Array(sourceLength);
  let sourceOffset = 0;
  chunks.forEach((chunk) => {
    sourceSamples.set(chunk, sourceOffset);
    sourceOffset += chunk.length;
  });

  const outputLength = Math.floor(sourceLength * OUTPUT_SAMPLE_RATE / sourceSampleRate);
  const samples = new Float32Array(outputLength);
  const sampleRatio = sourceSampleRate / OUTPUT_SAMPLE_RATE;
  let peak = 0;
  for (let i = 0; i < outputLength; i += 1) {
    const sourcePosition = i * sampleRatio;
    const leftIndex = Math.floor(sourcePosition);
    const rightIndex = Math.min(leftIndex + 1, sourceLength - 1);
    const fraction = sourcePosition - leftIndex;
    const sample = sourceSamples[leftIndex] * (1 - fraction) + sourceSamples[rightIndex] * fraction;
    samples[i] = sample;
    peak = Math.max(peak, Math.abs(sample));
  }

  if (peak < 0.001) {
    throw new Error('No microphone sound was detected. Check the selected microphone and record again.');
  }

  const gain = Math.min(12, 0.9 / peak);
  const dataSize = samples.length * 2;
  const wav = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wav);
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, OUTPUT_SAMPLE_RATE, true);
  view.setUint32(28, OUTPUT_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i += 1) {
    const normalized = Math.max(-1, Math.min(1, samples[i] * gain));
    view.setInt16(44 + i * 2, normalized < 0 ? normalized * 0x8000 : normalized * 0x7fff, true);
  }

  return new Blob([wav], { type: 'audio/wav' });
};

const releaseCapture = ({ stream, context, source, processor, silentGain }) => {
  if (processor) {
    processor.onaudioprocess = null;
    processor.disconnect();
  }
  source?.disconnect();
  silentGain?.disconnect();
  stream?.getTracks().forEach((track) => track.stop());
  if (context && context.state !== 'closed') {
    context.close().catch((error) => {
      console.error('Could not close the audio capture context.', error);
    });
  }
};

export default function useAudioRecorder({ onStop } = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [inputLevel, setInputLevel] = useState(0);
  const [audioBlob, setAudioBlob] = useState(null);
  const [error, setError] = useState(null);
  const captureRef = useRef(null);
  const startingRef = useRef(false);
  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;

  const startRecording = async () => {
    if (captureRef.current || startingRef.current) return;
    startingRef.current = true;
    let stream;
    let context;
    let source;
    let processor;
    let silentGain;

    try {
      setError(null);
      setAudioBlob(null);
      setInputLevel(0);
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Audio recording is not supported in this browser.');
      }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: false },
          noiseSuppression: { ideal: false },
          autoGainControl: { ideal: true },
        },
      });
      if (!stream.getAudioTracks().some((track) => track.enabled && track.readyState === 'live')) {
        throw new Error('The selected microphone has no live audio input.');
      }

      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextConstructor) {
        throw new Error('This browser does not support microphone audio capture.');
      }

      context = new AudioContextConstructor();
      await context.resume();
      if (context.state !== 'running' || typeof context.createScriptProcessor !== 'function') {
        throw new Error('This browser could not start microphone audio capture.');
      }

      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      silentGain = context.createGain();
      silentGain.gain.value = 0;
      const chunks = [];
      processor.onaudioprocess = (event) => {
        const samples = event.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(samples));
        let peak = 0;
        for (let i = 0; i < samples.length; i += 1) {
          peak = Math.max(peak, Math.abs(samples[i]));
        }
        setInputLevel(Math.min(1, peak * 4));
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(context.destination);
      captureRef.current = { stream, context, source, processor, silentGain, chunks };
      setIsRecording(true);
    } catch (error) {
      releaseCapture({ stream, context, source, processor, silentGain });
      setIsRecording(false);
      setError(
        error.name === 'NotAllowedError'
          ? 'Microphone access is blocked. Allow microphone access in your browser settings.'
          : error.message || 'Could not start recording. Check your microphone.'
      );
      console.error('Microphone recording failed.', error);
    } finally {
      startingRef.current = false;
    }
  };

  const stopRecording = () => {
    const capture = captureRef.current;
    if (!capture) return;

    captureRef.current = null;
    setIsRecording(false);
    setInputLevel(0);
    try {
      const blob = createWavBlob(capture.chunks, capture.context.sampleRate);
      setAudioBlob(blob);
      releaseCapture(capture);
      if (onStopRef.current) onStopRef.current(blob);
    } catch (error) {
      releaseCapture(capture);
      setAudioBlob(null);
      setError(error.message || 'No audio was captured. Check your microphone and try again.');
    }
  };

  useEffect(() => () => {
    const capture = captureRef.current;
    captureRef.current = null;
    if (capture) releaseCapture(capture);
  }, []);

  return {
    isRecording,
    inputLevel,
    startRecording,
    stopRecording,
    audioBlob,
    setAudioBlob,
    error,
  };
}
