/**
 * Fetches YouTube transcripts without any server: React Native's fetch is not
 * subject to browser CORS rules, so we can call YouTube's own endpoints
 * directly from the phone.
 */

export interface TranscriptSegment {
  /** Start time in seconds */
  start: number;
  text: string;
}

export interface TranscriptResult {
  videoId: string;
  title: string;
  channel: string;
  language: string;
  segments: TranscriptSegment[];
  fullText: string;
}

// Public InnerTube web API key embedded in every YouTube page — not a secret.
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';

export function extractVideoId(input: string): string | null {
  const trimmed = input.trim();
  // A bare 11-character video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const patterns = [
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtube\.com\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m) return m[1];
  }
  return null;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string; // "asr" = auto-generated
  name?: { simpleText?: string; runs?: { text: string }[] };
}

interface PlayerResponse {
  videoDetails?: { title?: string; author?: string };
  captions?: {
    playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] };
  };
  playabilityStatus?: { status?: string; reason?: string };
}

async function fetchPlayerResponse(videoId: string): Promise<PlayerResponse> {
  const res = await fetch(
    `https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 30,
            hl: 'en',
          },
        },
        videoId,
      }),
    },
  );
  if (!res.ok) throw new Error(`YouTube player API returned ${res.status}`);
  return (await res.json()) as PlayerResponse;
}

/** Fallback: scrape the watch page for the embedded player response. */
async function fetchPlayerResponseFromWatchPage(
  videoId: string,
): Promise<PlayerResponse> {
  const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: {
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    },
  });
  if (!res.ok) throw new Error(`YouTube watch page returned ${res.status}`);
  const html = await res.text();
  const m = html.match(/var ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:\s*var|\s*<\/script>)/s);
  if (!m) throw new Error('Could not locate player data in the watch page');
  return JSON.parse(m[1]) as PlayerResponse;
}

function pickTrack(tracks: CaptionTrack[]): CaptionTrack {
  // Prefer manually-authored English, then any English, then any manual, then whatever exists.
  return (
    tracks.find((t) => t.languageCode.startsWith('en') && t.kind !== 'asr') ??
    tracks.find((t) => t.languageCode.startsWith('en')) ??
    tracks.find((t) => t.kind !== 'asr') ??
    tracks[0]
  );
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => HTML_ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

interface Json3Event {
  tStartMs?: number;
  segs?: { utf8?: string }[];
}

async function fetchTrackSegments(track: CaptionTrack): Promise<TranscriptSegment[]> {
  const sep = track.baseUrl.includes('?') ? '&' : '?';
  const res = await fetch(`${track.baseUrl}${sep}fmt=json3`);
  if (!res.ok) throw new Error(`Caption download failed (${res.status})`);
  const body = await res.text();

  const segments: TranscriptSegment[] = [];

  if (body.trimStart().startsWith('{')) {
    const data = JSON.parse(body) as { events?: Json3Event[] };
    for (const ev of data.events ?? []) {
      const text = (ev.segs ?? [])
        .map((s) => s.utf8 ?? '')
        .join('')
        .replace(/\n/g, ' ')
        .trim();
      if (text) segments.push({ start: (ev.tStartMs ?? 0) / 1000, text });
    }
  } else {
    // XML timedtext fallback: <text start="12.3" dur="4.5">...</text>
    const re = /<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const text = decodeEntities(m[2]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text) segments.push({ start: parseFloat(m[1]), text });
    }
  }

  return segments.map((s) => ({ ...s, text: decodeEntities(s.text) }));
}

export function formatTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export async function fetchTranscript(url: string): Promise<TranscriptResult> {
  const videoId = extractVideoId(url);
  if (!videoId) {
    throw new Error('That does not look like a YouTube link or video ID.');
  }

  let player: PlayerResponse;
  try {
    player = await fetchPlayerResponse(videoId);
    if (!player.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length) {
      // The API client sometimes omits captions; try the watch page before giving up.
      player = await fetchPlayerResponseFromWatchPage(videoId);
    }
  } catch {
    player = await fetchPlayerResponseFromWatchPage(videoId);
  }

  const tracks =
    player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  if (tracks.length === 0) {
    const reason = player.playabilityStatus?.reason;
    throw new Error(
      reason
        ? `No transcript available: ${reason}`
        : 'This video has no captions/transcript. Use "Paste transcript" mode instead.',
    );
  }

  const track = pickTrack(tracks);
  const segments = await fetchTrackSegments(track);
  if (segments.length === 0) {
    throw new Error('The caption track was empty. Try "Paste transcript" mode.');
  }

  return {
    videoId,
    title: player.videoDetails?.title ?? 'Untitled video',
    channel: player.videoDetails?.author ?? '',
    language: track.languageCode,
    segments,
    fullText: segments.map((s) => s.text).join(' '),
  };
}
