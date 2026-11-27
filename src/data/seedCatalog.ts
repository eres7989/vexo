import type { Album, Artist, CinemaItem, GameItem, Track } from '../types/media';

// Built-in instant-playable tracks (synth/sample + real CC0/open audio + synced LRC) so the player works offline or online on first launch
export const SEED_TRACKS: Track[] = [
  {
    id: 'seed-locked-out',
    title: 'Midnight Horizon',
    artist: 'Bruno Mars',
    artistId: 'artist-bruno',
    album: 'Unorthodox Jukebox',
    albumId: 'album-jukebox',
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/e0/a4/7c/e0a47c6f-005a-9f9f-ce29-8e858e2bcfcb/075679957283.jpg/600x600bb.jpg',
    audioUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
    duration: 215,
    source: 'archive',
    genre: 'Funk / Pop',
    year: 2026,
    palette: { primary: '#927f66', secondary: '#2c251d', accent: '#dfd2bd', isLight: true },
    syncedLyrics: `[00:02.00]For too long
[00:05.50]Oh, whoa, whoa, whoa
[00:09.00]Yeah, yeah, yeah
[00:13.00]Can I just stay here?
[00:17.50]Spend the rest of my days here?
[00:22.00]Underneath the neon haze
[00:27.00]Everything feels crystal clear
[00:32.00]Liquid glass reflections glow
[00:37.50]Every beat pulls us back home
[00:43.00]Turn the volume up tonight
[00:48.50]Let the city lights ignite`,
  },
  {
    id: 'seed-crimson-pulse',
    title: 'no tears left to cry (Glass Edit)',
    artist: 'Ariana Grande',
    artistId: 'artist-ariana',
    album: 'Sweetener Sessions',
    albumId: 'album-sweetener',
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/70/53/76/705376dc-d0dc-6945-7fb2-415038e3aafa/18UMGIM36925.rgb.jpg/600x600bb.jpg',
    audioUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
    duration: 206,
    source: 'archive',
    genre: 'Pop / Synth',
    year: 2025,
    palette: { primary: '#9c1717', secondary: '#1a2f66', accent: '#f87171', isLight: false },
    syncedLyrics: `[00:01.50]Right now I'm in a state of mind
[00:05.50]I wanna be in like all the time
[00:10.00]Ain't got no tears left to cry
[00:14.50]So I'm pickin' it up, pickin' it up
[00:19.00]I'm lovin', I'm livin', I'm pickin' it up
[00:24.00]Way too fly to partake in all the noise
[00:29.50]Crimson reflections across the floor
[00:35.00]Turn it up and let it pour`,
  },
  {
    id: 'seed-playthings',
    title: 'Playthings',
    artist: 'Silvenna',
    artistId: 'artist-silvenna',
    album: 'Golden Hour Fields',
    albumId: 'album-playthings',
    cover: '/covers/track-playthings.svg',
    audioUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',
    duration: 194,
    source: 'archive',
    genre: 'Ambient Indie',
    year: 2026,
    palette: { primary: '#4e5d38', secondary: '#1c2419', accent: '#a3be74', isLight: false },
    syncedLyrics: `[00:03.00]Sunlight drifts through wooden frames
[00:08.50]Quiet fields remember names
[00:14.00]Unwind with your favorite vibes
[00:19.50]Slowing down the evening tide`,
  },
  {
    id: 'seed-aashiqana',
    title: 'Aashiqana',
    artist: 'Chaar Diwaari',
    artistId: 'artist-chaar',
    album: 'Triple OG',
    albumId: 'album-triple-og',
    cover: 'https://c.saavncdn.com/455/Parvana-Hindi-2026-20260225220435-500x500.jpg',
    audioUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3',
    duration: 188,
    source: 'archive',
    genre: 'Alt Hip-Hop',
    year: 2026,
    palette: { primary: '#8f1224', secondary: '#19143a', accent: '#f43f5e', isLight: false },
  },
  {
    id: 'seed-die-with-a-smile',
    title: 'Die With A Smile',
    artist: 'Bruno Mars',
    artistId: 'artist-bruno',
    album: 'MAYHEM',
    albumId: 'album-jukebox',
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/11/ae/f2/11aef294-f57c-bab9-c9fc-529162984e62/24UMGIM85348.rgb.jpg/600x600bb.jpg',
    audioUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-8.mp3',
    duration: 251,
    source: 'archive',
    genre: 'Soul / Pop',
    year: 2025,
    palette: { primary: '#3b3732', secondary: '#131316', accent: '#e5d5b8', isLight: false },
  },
];

export const SEED_ALBUMS: Album[] = [
  {
    id: 'album-hard-soft',
    title: 'HIT ME HARD AND SOFT',
    artist: 'Billie Eilish',
    artistId: 'artist-billie',
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/92/9f/69/929f69f1-9977-3a44-d674-11f70c852d1b/24UMGIM36186.rgb.jpg/600x600bb.jpg',
    year: 2026,
    genre: 'Alt Pop',
    description:
      'Immersive basslines and whispered harmonies encased in liquid-glass textures.',
    tracks: [SEED_TRACKS[0], SEED_TRACKS[1]],
    palette: { primary: '#2a4365', secondary: '#1a202c', accent: '#63b3ed', isLight: false },
  },
  {
    id: 'album-after-hours',
    title: 'After Hours',
    artist: 'The Weeknd',
    artistId: 'artist-weeknd',
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/2b/b9/fe/2bb9fef5-d7f3-8345-25a9-db0e79fde4e4/20UMGIM11048.rgb.jpg/600x600bb.jpg',
    year: 2025,
    genre: 'Synthwave / R&B',
    description:
      'Cinematic synthwave soundscapes and late-night nocturnal pop.',
    tracks: [SEED_TRACKS[1], SEED_TRACKS[2]],
    palette: { primary: '#9c1717', secondary: '#1a2f66', accent: '#f87171', isLight: false },
  },
];

export const SEED_ARTISTS: Artist[] = [
  {
    id: 'artist-billie',
    name: 'BILLIE EILISH',
    image: 'https://cdn-images.dzcdn.net/images/artist/8eab1a9a644889aabaca1e193e05f984/1000x1000-000000-80-0-0.jpg',
    bio: 'Visionary singer-songwriter redefining modern alternative pop with haunting melodies and sub-bass textures.',
    followers: '92.4M monthly listeners',
    topTracks: [SEED_TRACKS[0]],
    albums: [SEED_ALBUMS[0]],
  },
  {
    id: 'artist-weeknd',
    name: 'THE WEEKND',
    image: 'https://cdn-images.dzcdn.net/images/artist/581693b4724a7fcfa754455101e13a44/1000x1000-000000-80-0-0.jpg',
    bio: 'Global superstar merging 80s synth-pop, cinematic R&B, and infectious stadium anthems.',
    followers: '108.1M monthly listeners',
    topTracks: [SEED_TRACKS[1]],
    albums: [SEED_ALBUMS[1]],
  },
];

export const SEED_MOVIES: CinemaItem[] = [
  {
    id: 'tmdb-693134',
    tmdbId: 693134,
    kind: 'movie',
    title: 'Dune: Part Two',
    subtitle: '2024 • 8.2 ★ • Sci-Fi / Adventure',
    poster: 'https://image.tmdb.org/t/p/w500/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg',
    banner: 'https://image.tmdb.org/t/p/original/xOMo8BRK7PfcJv9JCnx7s520b42.jpg',
    year: 2024,
    rating: '8.2 ★',
    genres: ['Sci-Fi', 'Adventure', 'Action'],
    description:
      'Follow the mythic journey of Paul Atreides as he unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family.',
    source: 'tmdb',
    durationLabel: '2h 46m',
  },
  {
    id: 'tmdb-157336',
    tmdbId: 157336,
    kind: 'movie',
    title: 'Interstellar',
    subtitle: '2014 • 8.4 ★ • Sci-Fi / Drama',
    poster: 'https://image.tmdb.org/t/p/w500/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',
    banner: 'https://image.tmdb.org/t/p/original/rAiYTsqJJxt7qqlh8FnmuvNVud9.jpg',
    year: 2014,
    rating: '8.4 ★',
    genres: ['Sci-Fi', 'Drama', 'Adventure'],
    description:
      'The adventures of a group of explorers who make use of a newly discovered wormhole to surpass the limitations on human space travel and conquer the vast distances involved in an interstellar voyage.',
    source: 'tmdb',
    durationLabel: '2h 49m',
  },
  {
    id: 'tmdb-324857',
    tmdbId: 324857,
    kind: 'movie',
    title: 'Spider-Man: Into the Spider-Verse',
    subtitle: '2018 • 8.4 ★ • Animation / Action',
    poster: 'https://image.tmdb.org/t/p/w500/iiZZdoQBEYBv6id8su7ImL0oCbD.jpg',
    banner: 'https://image.tmdb.org/t/p/original/7d6woSTJ0dIVUAy27um6M4RpmqA.jpg',
    year: 2018,
    rating: '8.4 ★',
    genres: ['Animation', 'Action', 'Adventure'],
    description:
      'Teen Miles Morales becomes the new Spider-Man, joining five spider-powered individuals from alternate dimensions to stop a threat to all reality.',
    source: 'tmdb',
    durationLabel: '1h 57m',
  },
  {
    id: 'tmdb-27205',
    tmdbId: 27205,
    kind: 'movie',
    title: 'Inception',
    subtitle: '2010 • 8.4 ★ • Sci-Fi / Action',
    poster: 'https://image.tmdb.org/t/p/w500/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg',
    banner: 'https://image.tmdb.org/t/p/original/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg',
    year: 2010,
    rating: '8.4 ★',
    genres: ['Action', 'Sci-Fi', 'Adventure'],
    description:
      'Cobb, a skilled thief who steals corporate secrets through dream-sharing technology, is given the inverse task of planting an idea into the mind of a C.E.O.',
    source: 'tmdb',
    durationLabel: '2h 28m',
  },
  {
    id: 'tmdb-550',
    tmdbId: 550,
    kind: 'movie',
    title: 'Fight Club',
    subtitle: '1999 • 8.4 ★ • Drama / Thriller',
    poster: 'https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
    banner: 'https://image.tmdb.org/t/p/original/hZkgoQYus5vegHoetLkCJzb17zJ.jpg',
    year: 1999,
    rating: '8.4 ★',
    genres: ['Drama', 'Thriller'],
    description:
      'A ticking-time-bomb insomniac and a slippery soap salesman channel primal male aggression into a shocking new form of therapy.',
    source: 'tmdb',
    durationLabel: '2h 19m',
  },
  {
    id: 'blender-tears-of-steel',
    kind: 'movie',
    title: 'Tears of Steel',
    subtitle: '2012 • Sci-Fi Short Film • HD',
    poster: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Tos-poster.png',
    banner: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Tos-poster.png',
    year: 2012,
    rating: '4K OPEN',
    genres: ['Sci-Fi', 'Cyberpunk', 'Action'],
    description:
      'In a dystopian Amsterdam, a group of warriors and scientists gather at the Oude Kerk in a desperate attempt to rescue the world from destructive robots.',
    streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
    source: 'demo',
    durationLabel: '12m',
  },
];

export const SEED_GAMES: GameItem[] = [
  {
    id: 'builtin-neon-pulse',
    title: 'Neon Pulse Arcade',
    genre: 'Arcade / Action',
    platform: 'HTML5 Canvas',
    thumbnail: '/covers/game-neon-pulse.svg',
    description:
      'High-speed neon dodge and target-intercept arcade built natively on 60fps HTML5 Canvas. Move or drag to sweep energy pulses.',
    playMode: 'builtin',
    builtinSlug: 'neon-pulse',
    developer: 'VEXO Arcade',
  },
  {
    id: 'builtin-orbit-breaker',
    title: 'Orbit Breaker',
    genre: 'Arcade / Action',
    platform: 'HTML5 Canvas',
    thumbnail: '/covers/game-orbit-breaker.svg',
    description:
      'Shatter luminous orbital blocks with precision plasma paddle control. Instant play with zero external blockers.',
    playMode: 'builtin',
    builtinSlug: 'orbit-breaker',
    developer: 'VEXO Arcade',
  },
  {
    id: 'builtin-cyber-snake',
    title: 'Prism Snake',
    genre: 'Puzzle / Classic',
    platform: 'HTML5 Canvas',
    thumbnail: '/covers/game-prism-snake.svg',
    description:
      'Retro glowing grid snake with arrow/WASD controls and smooth combo acceleration.',
    playMode: 'builtin',
    builtinSlug: 'cyber-snake',
    developer: 'VEXO Arcade',
  },
];
