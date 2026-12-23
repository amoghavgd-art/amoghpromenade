import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Shared Gemini client with required AI Studio User-Agent header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Free-tier, text-only models (no paid grounding tools attached)
const TEXT_MODEL_CHAIN = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;

interface GroundedPlace {
  name?: string;
  url: string;
  reviewSnippets: string[];
}

interface IncomingPlace {
  id?: string;
  name?: string;
  category?: string;
  etaLabel?: string;
  address?: string;
  rating?: number;
  userRatingCount?: number;
  isOpenNow?: boolean | null;
  editorialSummary?: string;
  primaryTypeLabel?: string;
  googleMapsURI?: string;
  distFromStartMeters?: number;
  dwellMinutes?: number;
}

interface SdkErrorShape {
  status?: number;
  statusCode?: number;
  message?: string;
  code?: string;
  data$?: {
    error?: {
      message?: string;
      code?: string;
    };
  };
}

function getApiErrorPayload(err: unknown): { status: number; message: string; isRetryable: boolean } {
  const errObj = (err ?? {}) as SdkErrorShape;
  const statusCode = errObj.statusCode ?? errObj.status ?? 500;
  const nestedMessage = errObj.data$?.error?.message;
  const nestedCode = errObj.data$?.error?.code;
  const rawMessage =
    (typeof nestedMessage === 'string' && nestedMessage.trim()) ||
    (typeof errObj.message === 'string' && errObj.message.trim()) ||
    'Unable to reach the walking guide AI service.';

  const upper = `${rawMessage} ${nestedCode ?? ''} ${errObj.code ?? ''}`.toUpperCase();
  const isAuth =
    statusCode === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED');
  const isQuota =
    statusCode === 429 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('TOO_MANY_REQUESTS') ||
    upper.includes('EXCEEDED YOUR CURRENT QUOTA');
  const isTemp = statusCode === 503 || statusCode === 500 || statusCode === 504;

  if (isAuth) {
    return {
      status: 403,
      message: 'Please check your Gemini API key in Settings > Secrets.',
      isRetryable: false,
    };
  }
  if (isQuota) {
    return {
      status: 429,
      message: 'The free AI text quota is busy right now. Please try again in a moment.',
      isRetryable: true,
    };
  }
  return {
    status: statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    message: rawMessage,
    isRetryable: isTemp,
  };
}

function normalizeForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function formatPlaceLine(p: IncomingPlace, index?: number): string {
  const prefix = index != null ? `${index + 1}. ` : '- ';
  const idPart = typeof p?.id === 'string' && p.id ? `[id=${p.id}] ` : '';
  const name = typeof p?.name === 'string' ? p.name : 'Place';
  const bits: string[] = [];
  if (typeof p?.category === 'string' && p.category) bits.push(p.category);
  if (typeof p?.primaryTypeLabel === 'string' && p.primaryTypeLabel) bits.push(p.primaryTypeLabel);
  if (typeof p?.etaLabel === 'string' && p.etaLabel) bits.push(`arrives ${p.etaLabel}`);
  if (typeof p?.dwellMinutes === 'number') bits.push(`${p.dwellMinutes}m stop`);
  if (typeof p?.rating === 'number') {
    bits.push(
      `rating ${p.rating.toFixed(1)}${typeof p.userRatingCount === 'number' ? ` (${p.userRatingCount} reviews)` : ''}`
    );
  }
  if (typeof p?.distFromStartMeters === 'number' && Number.isFinite(p.distFromStartMeters)) {
    bits.push(`${Math.round(p.distFromStartMeters)}m from start`);
  }
  if (p?.isOpenNow === true) bits.push('open now');
  if (p?.isOpenNow === false) bits.push('closed now');
  const meta = bits.length > 0 ? ` (${bits.join(', ')})` : '';
  const addr = typeof p?.address === 'string' && p.address ? ` — ${p.address}` : '';
  const summary =
    typeof p?.editorialSummary === 'string' && p.editorialSummary
      ? ` About: ${p.editorialSummary}`
      : '';
  return `${prefix}${idPart}${name}${meta}${addr}${summary}`;
}

function buildPlaceLinksFromContext(
  stops: IncomingPlace[],
  nearby: IncomingPlace[],
  responseText: string
): GroundedPlace[] {
  const seen = new Set<string>();
  const out: GroundedPlace[] = [];
  const normText = normalizeForMatch(responseText);

  const tryAdd = (p: IncomingPlace) => {
    if (!p?.googleMapsURI || seen.has(p.googleMapsURI)) return;
    seen.add(p.googleMapsURI);
    out.push({
      name: p.name,
      url: p.googleMapsURI,
      reviewSnippets: [],
    });
  };

  for (const p of [...stops, ...nearby]) {
    if (p?.name && normText.includes(normalizeForMatch(p.name))) {
      tryAdd(p);
    }
  }
  if (out.length === 0) {
    for (const p of stops.slice(0, 6)) tryAdd(p);
  }
  return out.slice(0, 6);
}

/**
 * Calls a free-tier, text-only Gemini model via the Interactions API.
 * Never attaches paid/rate-limited grounding tools. Falls back cleanly
 * from gemini-helium to gemini-3.5-flash-lite if the primary model is busy.
 */
async function runFreeTextAI(params: {
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
  thinkingLevel?: 'minimal' | 'low' | 'medium';
}): Promise<{ text: string; model: string }> {
  const noRetryOptions = { retries: { strategy: 'none' } } as Record<string, unknown>;
  let lastErr: unknown;

  for (let i = 0; i < TEXT_MODEL_CHAIN.length; i++) {
    const model = TEXT_MODEL_CHAIN[i];
    try {
      const generationConfig: Record<string, unknown> = {
        thinking_level:
          model === 'gemini-3.5-flash-lite'
            ? 'minimal'
            : (params.thinkingLevel ?? 'low'),
      };

      const requestBody: Record<string, unknown> = {
        model,
        system_instruction: params.systemInstruction,
        input: params.input,
        generation_config: generationConfig,
        store: false,
      };

      if (params.jsonSchema) {
        requestBody.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema: params.jsonSchema,
        };
      }

      const interaction = await ai.interactions.create(
        requestBody as any,
        noRetryOptions as any
      );

      const text = interaction.output_text?.trim() || '';
      if (!text) {
        throw new Error(`Empty response received from ${model}`);
      }
      return { text, model };
    } catch (err) {
      lastErr = err;
      const parsed = getApiErrorPayload(err);
      if (parsed.isRetryable && i < TEXT_MODEL_CHAIN.length - 1) {
        console.warn(`${model} unavailable (${parsed.status}); switching to ${TEXT_MODEL_CHAIN[i + 1]}.`);
        continue;
      }
      throw err;
    }
  }

  throw lastErr ?? new Error('Unable to reach the free text AI service.');
}

function describeSettings(body: Record<string, unknown>): string {
  const totalMinutes = typeof body.totalMinutes === 'number' ? body.totalMinutes : 180;
  const pace = typeof body.pace === 'string' ? body.pace : 'standard';
  const startTimeLabel = typeof body.startTimeLabel === 'string' ? body.startTimeLabel : '10:00 AM';
  const openOnly = Boolean(body.openOnly);
  const inc = body.includeCategories as Record<string, boolean> | undefined;
  const enabledCats = inc
    ? Object.entries(inc)
        .filter(([, on]) => Boolean(on))
        .map(([k]) => `${k}s`)
        .join(', ')
    : 'landmarks, cafes, viewpoints';

  return [
    `Available time: ${totalMinutes} minutes`,
    `Walking pace: ${pace}`,
    `Start time: ${startTimeLabel}`,
    `Categories allowed: ${enabledCats || 'landmarks, cafes, viewpoints'}`,
    `Prefer open now: ${openOnly ? 'yes' : 'no'}`,
  ].join(' | ');
}

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

/**
 * AI Walk Curator: Uses free text-only Gemini to read all user settings and the
 * real verified nearby Google Maps places, then chooses the best sequence,
 * dwell durations, and fun emotional/scenery storytelling for the walk.
 */
app.post('/api/curate-walk', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cityLabel = typeof body.cityLabel === 'string' ? body.cityLabel.trim() : '';
    const startFromUserLocation = Boolean(body.startFromUserLocation);
    const totalMinutes = typeof body.totalMinutes === 'number' ? body.totalMinutes : 180;
    const pace = typeof body.pace === 'string' ? body.pace : 'standard';
    const availablePlaces: IncomingPlace[] = Array.isArray(body.availablePlaces)
      ? body.availablePlaces.slice(0, 28)
      : [];

    if (availablePlaces.length === 0) {
      res.status(400).json({ error: 'Wait for nearby spots to load before asking AI to plan your walk.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'The Gemini API key is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const placeById = new Map<string, IncomingPlace>();
    for (const p of availablePlaces) {
      if (typeof p.id === 'string' && p.id) {
        placeById.set(p.id, p);
      }
    }

    const catalog = availablePlaces.map((p) => formatPlaceLine(p)).join('\n');
    const settingsLine = describeSettings(body);

    const targetStopCount =
      totalMinutes <= 90 ? '3' : totalMinutes <= 120 ? '3 to 4' : totalMinutes <= 180 ? '4 to 5' : '5 to 6';

    const input = [
      `Area: ${cityLabel || 'Current neighborhood'}${startFromUserLocation ? ' (starting right from the walker’s doorstep)' : ''}`,
      `User settings: ${settingsLine}`,
      `Ideal stop count for this time budget: ${targetStopCount} stops.`,
      `Verified real places available nearby (ONLY pick placeId values from this list):\n${catalog}`,
      `Design the most fun, scenic, memorable walkable route using those exact settings! Make sure to spotlight a well-known iconic spot (favor high review counts & ratings), celebrate the scenery, and tell the walker how this walk will actually feel from start to finish.`,
    ].join('\n\n');

    const schema: Record<string, unknown> = {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short catchy walk title (4-7 words) capturing the mood.',
        },
        feelingSummary: {
          type: 'string',
          description: 'Warm, lively 2-3 sentence description of how taking this walk will feel emotionally and sensorily from start to finish.',
        },
        settingsNote: {
          type: 'string',
          description: 'One friendly sentence explaining how the route and stop times fit the user time budget, pace, and start time.',
        },
        iconicSpot: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Exact name of the best-known spot included in the walk.' },
            whyFamous: { type: 'string', description: '1-2 crisp, exciting sentences on why it is well known and worth seeing.' },
          },
          required: ['name', 'whyFamous'],
        },
        sceneryHighlight: {
          type: 'string',
          description: '1-2 vivid sentences describing the most amazing scenery, views, light, or atmosphere along this walk.',
        },
        whatToLookFor: {
          type: 'array',
          items: { type: 'string' },
          description: '3 fun, vivid, specific things to notice while walking (views, street energy, architecture, photo angles, cafe vibe).',
        },
        stops: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              placeId: { type: 'string', description: 'Exact [id=...] value from the provided list.' },
              dwellMinutes: { type: 'integer', description: 'Recommended minutes to spend at this stop (15 to 60).' },
              note: { type: 'string', description: 'One lively, short sentence on why this stop makes the walk fun and how it feels.' },
              lookFor: { type: 'string', description: 'One crisp visual cue (max 12 words) on what to look for here.' },
            },
            required: ['placeId', 'dwellMinutes', 'note', 'lookFor'],
          },
        },
      },
      required: [
        'title',
        'feelingSummary',
        'settingsNote',
        'iconicSpot',
        'sceneryHighlight',
        'whatToLookFor',
        'stops',
      ],
    };

    const { text } = await runFreeTextAI({
      systemInstruction:
        'You are Promenade, an upbeat, warm, observant local friend who makes going for a city walk feel like the best part of the day. You MUST only select placeId values from the provided real Google Maps list—never invent venue names, ratings, or opening hours. Respect the user’s allowed categories, open-now preference, start time of day, pace, and time budget (reserve walking buffer so total stop dwell times leave room to stroll comfortably). Favor including at least one genuinely well-known iconic spot (lots of reviews + high rating), a scenic viewpoint when allowed, and a fun cafe break when cafes are allowed. Keep prose joyful, concrete, vivid, and easy to skim.',
      input,
      jsonSchema: schema,
      thinkingLevel: 'low',
    });

    const parsed = JSON.parse(text) as {
      title?: string;
      feelingSummary?: string;
      settingsNote?: string;
      iconicSpot?: { name?: string; whyFamous?: string };
      sceneryHighlight?: string;
      whatToLookFor?: string[];
      stops?: Array<{
        placeId?: string;
        dwellMinutes?: number;
        note?: string;
        lookFor?: string;
      }>;
    };

    const seen = new Set<string>();
    const chosenStops: Array<{
      placeId: string;
      dwellMinutes: number;
      note: string;
      lookFor: string;
    }> = [];
    const chosenPlaces: IncomingPlace[] = [];

    for (const s of Array.isArray(parsed.stops) ? parsed.stops : []) {
      const pid = typeof s?.placeId === 'string' ? s.placeId.trim() : '';
      if (!pid || seen.has(pid) || !placeById.has(pid)) continue;
      seen.add(pid);
      const rawDwell = typeof s.dwellMinutes === 'number' ? Math.round(s.dwellMinutes) : 25;
      const clampedDwell = Math.min(90, Math.max(10, Math.round(rawDwell / 5) * 5));
      chosenStops.push({
        placeId: pid,
        dwellMinutes: clampedDwell,
        note: typeof s.note === 'string' ? s.note.trim() : '',
        lookFor: typeof s.lookFor === 'string' ? s.lookFor.trim() : '',
      });
      chosenPlaces.push(placeById.get(pid)!);
    }

    if (chosenStops.length === 0) {
      res.status(502).json({
        error: 'The AI returned no valid nearby stops. Please try again.',
      });
      return;
    }

    const places: GroundedPlace[] = chosenPlaces
      .filter((p) => Boolean(p.googleMapsURI))
      .slice(0, 6)
      .map((p) => ({
        name: p.name,
        url: p.googleMapsURI!,
        reviewSnippets: [],
      }));

    res.json({
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : `${cityLabel || 'Local'} Scenic Stroll`,
      feelingSummary: typeof parsed.feelingSummary === 'string' ? parsed.feelingSummary.trim() : '',
      settingsNote:
        typeof parsed.settingsNote === 'string'
          ? parsed.settingsNote.trim()
          : `Tailored for a ${totalMinutes}-minute ${pace} walk.`,
      iconicSpot:
        parsed.iconicSpot &&
        typeof parsed.iconicSpot.name === 'string' &&
        parsed.iconicSpot.name.trim()
          ? {
              name: parsed.iconicSpot.name.trim(),
              whyFamous:
                typeof parsed.iconicSpot.whyFamous === 'string'
                  ? parsed.iconicSpot.whyFamous.trim()
                  : '',
            }
          : undefined,
      sceneryHighlight: typeof parsed.sceneryHighlight === 'string' ? parsed.sceneryHighlight.trim() : '',
      whatToLookFor: Array.isArray(parsed.whatToLookFor)
        ? parsed.whatToLookFor
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim())
            .slice(0, 4)
        : [],
      stops: chosenStops,
      places,
    });
  } catch (err) {
    const { status, message } = getApiErrorPayload(err);
    console.error(`Error in /api/curate-walk (${status}): ${message}`);
    res.status(status).json({ error: message });
  }
});

/**
 * Fun, feeling-first walking guide chat powered strictly by free text-only Gemini.
 */
app.post('/api/tour-guide', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    const cityLabel = typeof body.cityLabel === 'string' ? body.cityLabel.trim() : '';
    const stops: IncomingPlace[] = Array.isArray(body.stops)
      ? body.stops.slice(0, 12)
      : [];
    const nearbyPlaces: IncomingPlace[] = Array.isArray(body.nearbyPlaces)
      ? body.nearbyPlaces.slice(0, 18)
      : [];
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

    if (!question) {
      res.status(400).json({ error: 'Please enter a question about your walk.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'The Gemini API key is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const stopSummary =
      stops.length > 0
        ? stops.map((s, i) => formatPlaceLine(s, i)).join('\n')
        : 'No stops scheduled yet.';

    const nearbySummary =
      nearbyPlaces.length > 0
        ? nearbyPlaces.map((p) => formatPlaceLine(p)).join('\n')
        : 'None.';

    const recentHistory = history
      .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.text === 'string')
      .map((m: any) => `${m.role === 'user' ? 'Walker' : 'Guide'}: ${m.text.slice(0, 500)}`)
      .join('\n');

    const input = [
      cityLabel ? `Area: ${cityLabel}` : '',
      `Current settings: ${describeSettings(body)}`,
      `Current walkable itinerary:\n${stopSummary}`,
      `Other verified nearby Google Maps places on the map:\n${nearbySummary}`,
      recentHistory ? `Recent conversation:\n${recentHistory}` : '',
      `Walker question: ${question}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { text } = await runFreeTextAI({
      systemInstruction:
        'You are Promenade, an upbeat, warm local friend who makes taking a walk feel genuinely fun, exciting, and restorative. Talk vividly about how the walk will feel (energy, light at the user’s chosen start time, rhythm at their pace), highlight amazing scenery and what to look for, and celebrate the well-known iconic spots on their route. Base any venue names, ratings, addresses, and open/closed status strictly on the provided live Google Maps list—do not invent new venues, fake hours, or fake prices. Keep responses friendly, lively, and scannable (under 200 words unless asked for more).',
      input,
      thinkingLevel: 'low',
    });

    const places = buildPlaceLinksFromContext(stops, nearbyPlaces, text);
    res.json({ text, places });
  } catch (err) {
    const { status, message } = getApiErrorPayload(err);
    console.error(`Error in /api/tour-guide (${status}): ${message}`);
    res.status(status).json({ error: message });
  }
});

/**
 * Fun route vibe briefing powered strictly by free text-only Gemini.
 */
app.post('/api/briefing', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cityLabel = typeof body.cityLabel === 'string' ? body.cityLabel.trim() : '';
    const stops: IncomingPlace[] = Array.isArray(body.stops)
      ? body.stops.slice(0, 12)
      : [];
    const nearbyPlaces: IncomingPlace[] = Array.isArray(body.nearbyPlaces)
      ? body.nearbyPlaces.slice(0, 10)
      : [];
    const distanceKm = typeof body.distanceKm === 'number' ? body.distanceKm : 0;

    if (stops.length === 0) {
      res.status(400).json({ error: 'Add at least one stop before generating a walking briefing.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'The Gemini API key is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const stopSummary = stops.map((s, i) => formatPlaceLine(s, i)).join('\n');
    const settingsLine = describeSettings(body);

    const input = [
      `Area: ${cityLabel || 'Current neighborhood'} | Distance: ~${distanceKm.toFixed(1)} km`,
      `Settings: ${settingsLine}`,
      `Stops in order:\n${stopSummary}`,
      `Write a fun, feel-good walking briefing! Start with a bold 1-sentence mood headline, then 1 vivid short paragraph on how this walk will feel given the time of day, pace, and flow between stops (spotlight the best-known iconic spot!), then 3 crisp bullets covering: Amazing scenery, What to look for, and a Pacing/fun tip.`,
    ].join('\n\n');

    const { text } = await runFreeTextAI({
      systemInstruction:
        'You are Promenade, an enthusiastic urban walking storyteller who makes strolling through a city feel magical and fun. Only reference venues, ratings, open/closed status, and addresses present in the provided stop list—never invent new spots, fake hours, or fake prices. Keep it crisp, warm, vivid, and under 175 words.',
      input,
      thinkingLevel: 'low',
    });

    const places = buildPlaceLinksFromContext(stops, nearbyPlaces, text);
    res.json({ text, places });
  } catch (err) {
    const { status, message } = getApiErrorPayload(err);
    console.error(`Error in /api/briefing (${status}): ${message}`);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Promenade server listening on http://localhost:${PORT}`);
  });
}

void startServer();
