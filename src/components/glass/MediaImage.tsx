import React, { useState } from 'react';
import { hashPalette } from '../../utils/colorExtract';

const FALLBACK_COVER = '/covers/cover-fallback.svg';

export const MediaImage: React.FC<{
  src?: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className = '' }) => {
  const [prevSrc, setPrevSrc] = useState(src);
  const [step, setStep] = useState<'direct' | 'proxy' | 'svgFallback' | 'textFallback'>('direct');

  if (src !== prevSrc) {
    setPrevSrc(src);
    setStep('direct');
  }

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
        onError={() => setStep('textFallback')}
        className={className}
      />
    );
  }

  const resolvedSrc =
    step === 'proxy' && !isLocal && src.startsWith('http')
      ? `/api/proxy-image?url=${encodeURIComponent(src)}`
      : src;

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      onError={() => {
        if (step === 'direct' && !isLocal && src.startsWith('http')) {
          setStep('proxy');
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
