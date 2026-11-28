import React, { useEffect, useRef, useState } from 'react';
import { hashPalette } from '../../utils/colorExtract';

const FALLBACK_COVER = '/covers/cover-fallback.svg';

export const MediaImage: React.FC<{
  src?: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className = '' }) => {
  const [prevSrc, setPrevSrc] = useState(src);
  const [step, setStep] = useState<'direct' | 'proxy' | 'retryDirect' | 'svgFallback' | 'textFallback'>('direct');
  const timerRef = useRef<number | null>(null);

  if (src !== prevSrc) {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPrevSrc(src);
    setStep('direct');
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (step === 'textFallback') {
    const palette = hashPalette(alt || 'square');
    return (
      <div
        className={`flex items-center justify-center p-3 text-center select-none ${className}`}
        style={{
          background: `linear-gradient(145deg, ${palette.primary} 0%, ${palette.secondary} 100%)`,
        }}
      >
        <span className="text-xs font-bold text-white/85 line-clamp-2 drop-shadow">{alt}</span>
      </div>
    );
  }

  const isLocal = !src || src.startsWith('/') || src.startsWith('blob:') || src.startsWith('data:');

  if (!src || step === 'svgFallback') {
    return (
      <img
        src={FALLBACK_COVER}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setStep('textFallback')}
        className={className}
      />
    );
  }

  const resolvedSrc =
    step === 'proxy' && !isLocal && src.startsWith('http')
      ? `/api/proxy-image?url=${encodeURIComponent(src)}`
      : step === 'retryDirect'
      ? `${src}${src.includes('?') ? '&' : '?'}_r=2`
      : src;

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (step === 'direct') {
          timerRef.current = window.setTimeout(() => {
            setStep(!isLocal && src.startsWith('http') ? 'proxy' : 'retryDirect');
          }, 550);
        } else if (step === 'proxy') {
          timerRef.current = window.setTimeout(() => setStep('retryDirect'), 1300);
        } else if (src !== FALLBACK_COVER) {
          setStep('svgFallback');
        } else {
          setStep('textFallback');
        }
      }}
      className={className}
    />
  );
};
