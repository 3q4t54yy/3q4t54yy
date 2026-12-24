import { useCallback, useEffect, useRef, useState } from 'react';

export interface ScreenFramePayload {
  mimeType: 'image/jpeg' | 'image/png';
  data: string;
}

export function useScreenVision() {
  const [isSharing, setIsSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopSharing = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setIsSharing(false);
  }, []);

  const attachPreviewElement = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      void el.play().catch(() => {});
    }
  }, []);

  const startSharing = useCallback(async (): Promise<boolean> => {
    setError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setError('Браузер не поддерживает трансляцию экрана.');
      return false;
    }
    if (streamRef.current) {
      setIsSharing(true);
      return true;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 8, max: 15 },
          width: { max: 1920 },
          height: { max: 1080 },
        },
        audio: false,
      });

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopSharing();
        });
      }

      streamRef.current = stream;

      if (!videoRef.current) {
        const hiddenVideo = document.createElement('video');
        hiddenVideo.muted = true;
        hiddenVideo.playsInline = true;
        videoRef.current = hiddenVideo;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => {});

      setIsSharing(true);
      return true;
    } catch (err) {
      const name = (err as { name?: string })?.name || '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        setError('Не удалось включить показ экрана.');
      }
      return false;
    }
  }, [stopSharing]);

  const captureFrame = useCallback((maxWidth = 1280, quality = 0.72): ScreenFramePayload | null => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!stream || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }

    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
    }
    const canvas = canvasRef.current;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const base64 = dataUrl.slice(commaIdx + 1);
    if (!base64 || base64.length < 100) return null;

    return { mimeType: 'image/jpeg', data: base64 };
  }, []);

  useEffect(() => {
    return () => {
      stopSharing();
    };
  }, [stopSharing]);

  return {
    isSharing,
    error,
    streamRef,
    startSharing,
    stopSharing,
    captureFrame,
    attachPreviewElement,
    clearError: () => setError(null),
  };
}
