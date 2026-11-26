import React from 'react';
import { HardDrive } from 'lucide-react';

export interface ProviderIconProps {
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Clean 24x24 Spotify mark (three curved acoustic waves inside circle).
 */
export const SpotifyIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <circle cx="12" cy="12" r="10" fill="#1DB954" />
    <path
      d="M7.2 9.4C10.5 8.4 14.3 8.6 17.2 10.2"
      stroke="#09090c"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <path
      d="M8 12.4C10.7 11.6 13.8 11.8 16.2 13.1"
      stroke="#09090c"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
    <path
      d="M8.8 15.2C11 14.6 13.4 14.8 15.2 15.8"
      stroke="#09090c"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * Clean 24x24 YouTube Music circular play ring mark.
 */
export const YouTubeMusicIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <circle cx="12" cy="12" r="10" fill="#FF0033" />
    <circle cx="12" cy="12" r="6.2" stroke="#ffffff" strokeWidth="1.25" strokeOpacity="0.92" />
    <path d="M10.3 9.2L15.1 12L10.3 14.8V9.2Z" fill="#ffffff" />
  </svg>
);

/**
 * Clean 24x24 JioSaavn 320K Hi-Fi emerald wave emblem.
 */
export const JioSaavnIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <circle cx="12" cy="12" r="10" fill="#2BC5B4" />
    <path
      d="M7.5 14.4C7.5 15.6 8.5 16.5 9.8 16.5C11.1 16.5 12 15.6 12 14.2V8.2C12 7.6 12.5 7.2 13.1 7.3L16.5 8.1"
      stroke="#081615"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="15.8" cy="14.4" r="1.4" fill="#081615" />
  </svg>
);

/**
 * Clean 24x24 Audius purple-magenta geometric triangle mark.
 */
export const AudiusIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <circle cx="12" cy="12" r="10" fill="#CC0FE0" />
    <path
      d="M12 6.5L17.4 16H14.5L12 11.4L9.5 16H6.6L12 6.5Z"
      fill="#ffffff"
    />
    <path d="M12 13.4L13.5 16H10.5L12 13.4Z" fill="#ffffff" fillOpacity="0.85" />
  </svg>
);

/**
 * Clean 24x24 Archive / Hi-Fi columns emblem.
 */
export const ArchiveIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <circle cx="12" cy="12" r="10" fill="#334155" />
    <path d="M6.5 9.2L12 6.4L17.5 9.2H6.5Z" fill="#e2e8f0" />
    <path
      d="M8.2 10.8V15.5M10.7 10.8V15.5M13.3 10.8V15.5M15.8 10.8V15.5"
      stroke="#e2e8f0"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path d="M6.5 17.2H17.5" stroke="#e2e8f0" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/**
 * Clean 24x24 TMDB cinema frame emblem.
 */
export const TmdbIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <rect x="2" y="2" width="20" height="20" rx="6" fill="#0d253f" />
    <rect x="6" y="7.5" width="12" height="3.2" rx="1.6" fill="#01b4e4" />
    <rect x="6" y="13.3" width="8.5" height="3.2" rx="1.6" fill="#90cea1" />
    <circle cx="16.8" cy="14.9" r="1.6" fill="#90cea1" />
  </svg>
);

/**
 * Clean 24x24 AniList geometric 'AL' emblem.
 */
export const AniListIcon: React.FC<ProviderIconProps> = ({ size = 24, className = '', title }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    <rect x="2" y="2" width="20" height="20" rx="6" fill="#152232" />
    <path d="M9.6 7L6 17H8.4L9.1 14.9H11.5L12.2 17H14.6L11 7H9.6ZM9.6 13L10.3 10.6L11 13H9.6Z" fill="#ffffff" />
    <path d="M15.2 7H17.4V15H19.4V17H15.2V7Z" fill="#02A9FF" />
  </svg>
);

export type KnownProviderSource =
  | 'saavn'
  | 'ytmusic'
  | 'audius'
  | 'spotify'
  | 'archive'
  | 'itunes'
  | 'local'
  | 'synth'
  | 'tmdb'
  | 'anilist'
  | string;

const DEFAULT_LABELS: Record<string, string> = {
  saavn: '320K',
  ytmusic: 'YT Music',
  audius: 'AUDIUS',
  spotify: 'SPOTIFY',
  archive: 'HI-FI',
  itunes: 'HI-FI',
  local: 'LOCAL',
  synth: 'HI-FI',
  tmdb: 'TMDB',
  anilist: 'ANILIST',
};

function renderProviderIcon(source: KnownProviderSource, size: number, active = false) {
  switch (source) {
    case 'saavn':
      return <JioSaavnIcon size={size} className="shrink-0" />;
    case 'ytmusic':
      return <YouTubeMusicIcon size={size} className="shrink-0" />;
    case 'audius':
      return <AudiusIcon size={size} className="shrink-0" />;
    case 'spotify':
      return <SpotifyIcon size={size} className="shrink-0" />;
    case 'tmdb':
      return <TmdbIcon size={size} className="shrink-0" />;
    case 'anilist':
      return <AniListIcon size={size} className="shrink-0" />;
    case 'local':
      return (
        <HardDrive
          size={size}
          className={`shrink-0 ${active ? 'text-sky-600' : 'text-sky-300'}`}
          aria-hidden="true"
        />
      );
    case 'archive':
    case 'itunes':
    case 'synth':
    default:
      return <ArchiveIcon size={size} className="shrink-0" />;
  }
}

export const SourceIconBadge: React.FC<{
  source: KnownProviderSource;
  label?: string;
  showLabel?: boolean;
  size?: number;
  className?: string;
  active?: boolean;
}> = ({ source, label, showLabel = true, size = 14, className = '', active = false }) => {
  const resolvedLabel = label !== undefined ? label : DEFAULT_LABELS[source] || source.toUpperCase();

  return (
    <span className={`inline-flex items-center gap-1 leading-none ${className}`}>
      {renderProviderIcon(source, size, active)}
      {showLabel && resolvedLabel && <span>{resolvedLabel}</span>}
    </span>
  );
};
