import React, { useEffect, useRef, useState } from 'react';

const FALLBACK_SRC = '/covers/cover-fallback.svg';

interface ResilientImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  fallbackSrc?: string;
}

/**
 * Image component with automatic retry + /api/proxy-image fallback before falling back to placeholder.
 */
export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  fallbackSrc = FALLBACK_SRC,
  alt = '',
  onError,
  ...rest
}) => {
  const cleanSrc = (src || '').trim() || fallbackSrc;
  const [currentSrc, setCurrentSrc] = useState(cleanSrc);
  const [attempt, setAttempt] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setAttempt(0);
    setCurrentSrc((src || '').trim() || fallbackSrc);
  }, [src, fallbackSrc]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleError: React.ReactEventHandler<HTMLImageElement> = (e) => {
    if (currentSrc === fallbackSrc) {
      onError?.(e);
      return;
    }

    const nextAttempt = attempt + 1;
    if (nextAttempt === 1) {
      // Retry 1: try /api/proxy-image for external http(s) URLs, or cache-bust local proxy
      setAttempt(1);
      timerRef.current = window.setTimeout(() => {
        if (cleanSrc.startsWith('http://') || cleanSrc.startsWith('https://')) {
          setCurrentSrc(`/api/proxy-image?url=${encodeURIComponent(cleanSrc)}`);
        } else {
          const sep = cleanSrc.includes('?') ? '&' : '?';
          setCurrentSrc(`${cleanSrc}${sep}_r=1`);
        }
      }, 550);
      return;
    }

    if (nextAttempt === 2) {
      // Retry 2: direct retry after backoff
      setAttempt(2);
      timerRef.current = window.setTimeout(() => {
        const sep = cleanSrc.includes('?') ? '&' : '?';
        setCurrentSrc(`${cleanSrc}${sep}_r=2`);
      }, 1300);
      return;
    }

    setCurrentSrc(fallbackSrc);
    onError?.(e);
  };

  return (
    <img
      {...rest}
      src={currentSrc}
      alt={alt}
      decoding={rest.decoding || 'async'}
      onError={handleError}
    />
  );
};
