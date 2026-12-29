/**
 * backend/src/services/gemmaService.js
 * ------------------------------------
 * Genuine multimodal civic-issue image analysis using Google Gemma 4
 * (`gemma-4-31b-it` default, or `gemma-4-26b-a4b-it`) through the official
 * Google GenAI SDK (`@google/genai`).
 *
 * STRICT GUARANTEES:
 * - Never falls back to Gemini Flash / Gemini Pro.
 * - Never returns fake, mock, or hardcoded AI responses.
 * - Never exposes API keys to the frontend.
 */
import { GoogleGenAI } from '@google/genai';
import { assertValidGemma4Model } from '../config.js';
import { ALLOWED_CATEGORIES, ALLOWED_PRIORITIES } from '../utils/validators.js';
import { findNearbyOpenComplaints } from '../../../database/collections/complaints.js';
import { haversineMeters, keywordSimilarity } from '../utils/geo.js';

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeGemmaSuggestion(parsed, modelUsed) {
  const rawCategory = String(parsed.category || 'Other').trim();
  const category = ALLOWED_CATEGORIES.includes(rawCategory) ? rawCategory : 'Other';

  const rawSeverity = String(parsed.severity || parsed.priority || 'medium')
    .trim()
    .toLowerCase();
  const severity = ALLOWED_PRIORITIES.includes(rawSeverity) ? rawSeverity : 'medium';

  const confNum = Number(parsed.confidence);
  const confidence = Number.isFinite(confNum)
    ? Math.max(0, Math.min(1, Math.round(confNum * 100) / 100))
    : null;

  return {
    model: modelUsed,
    issue_detected: Boolean(parsed.issue_detected ?? true),
    title: String(parsed.title || '').trim().slice(0, 140),
    category,
    description: String(parsed.description || '').trim().slice(0, 2000),
    severity,
    priority: severity,
    confidence,
    reasoning: String(parsed.reasoning || '').trim().slice(0, 500),
    observed_hazards: Array.isArray(parsed.observed_hazards)
      ? parsed.observed_hazards.map((h) => String(h).trim().slice(0, 120)).filter(Boolean).slice(0, 6)
      : [],
    recommended_action: String(parsed.recommended_action || '').trim().slice(0, 300),
    is_suggestion_only: true,
    analyzed_at: new Date().toISOString(),
  };
}

async function lookupPossibleDuplicates({ title, description, category, latitude, longitude }) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
  const nearby = await findNearbyOpenComplaints({
    latitude,
    longitude,
    latDelta: 0.004,
    lngDelta: 0.004,
    limit: 30,
  });

  const queryText = `${title} ${description}`;
  const matches = [];
  for (const item of nearby) {
    const dist = haversineMeters(latitude, longitude, Number(item.latitude), Number(item.longitude));
    if (dist > 250) continue;

    const sameCategory = item.category === category;
    const sim = keywordSimilarity(queryText, `${item.title || ''} ${item.description || ''}`);
    const score =
      (sameCategory ? 0.45 : 0) + Math.max(0, 1 - dist / 250) * 0.35 + sim * 0.4;

    if (score >= 0.48 || (sameCategory && dist <= 75)) {
      matches.push({
        complaint_id: item.complaint_id,
        title: item.title,
        category: item.category,
        status: item.status,
        distance_meters: Math.round(dist * 10) / 10,
        similarity_score: Math.round(Math.min(score, 0.99) * 100) / 100,
      });
    }
  }
  matches.sort((a, b) => b.similarity_score - a.similarity_score);
  return matches.slice(0, 5);
}

export async function analyzeCivicImageWithGemma4(
  config,
  { imageBuffer, mimeType, userHint = '', latitude = null, longitude = null, aiClient = null }
) {
  const modelName = assertValidGemma4Model(config.gemmaModel);

  const client =
    aiClient ||
    (() => {
      if (!config.googleApiKey) {
        const err = new Error(
          'Google API key (GEMINI_API_KEY) is not configured on the backend. Real Gemma 4 analysis cannot run without a valid key.'
        );
        err.statusCode = 503;
        err.expose = true;
        throw err;
      }
      return new GoogleGenAI({ apiKey: config.googleApiKey });
    })();

  const categoriesList = ALLOWED_CATEGORIES.join(', ');
  const severitiesList = ALLOWED_PRIORITIES.join(', ');

  const prompt = `You are a civic infrastructure inspection analyst for CivicLens.
Carefully inspect the attached photograph for any real public/municipal grievance.
Citizen hint (may be empty): "${String(userHint || '').slice(0, 300)}"

Respond with ONLY a valid JSON object (no markdown fences, no commentary outside JSON) containing these exact keys:
- "issue_detected": boolean (true ONLY if a real civic/municipal issue is visible in the photo; false if unrelated/unclear)
- "title": concise 4-9 word complaint title describing what is visibly present
- "category": MUST be exactly one of [${categoriesList}]
- "description": objective 2-3 sentence municipal complaint description grounded strictly in what is visible in the image
- "severity": MUST be exactly one of [${severitiesList}] (critical = immediate danger to life, open manhole, deep flood, exposed live wire; high = major hazard, large deep pothole, active burst pipe; medium = notable civic nuisance; low = minor cosmetic issue)
- "confidence": number between 0.0 and 1.0 reflecting visual clarity and certainty
- "reasoning": brief 1-sentence justification for the category and preliminary severity assessment
- "observed_hazards": array of 0-5 short strings describing visible hazards (e.g. "standing water", "sharp pavement edge")
- "recommended_action": brief 1-sentence suggested municipal first response`;

  let response;
  try {
    response = await client.models.generateContent({
      model: modelName,
      contents: [
        {
          inlineData: {
            mimeType,
            data: imageBuffer.toString('base64'),
          },
        },
        prompt,
      ],
      config: {
        temperature: 0.2,
      },
    });
  } catch (apiErr) {
    const err = new Error(
      `Gemma 4 (${modelName}) API request failed: ${apiErr?.message || 'upstream error'}. No fallback or fake response was generated.`
    );
    err.statusCode = 502;
    err.expose = true;
    throw err;
  }

  const rawText = response?.text ?? '';
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    const err = new Error(
      `Gemma 4 (${modelName}) returned an unparseable response. Please try again with a clearer image or fill the form manually.`
    );
    err.statusCode = 502;
    err.expose = true;
    throw err;
  }

  const suggestion = normalizeGemmaSuggestion(parsed, modelName);

  if (latitude !== null && longitude !== null) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      suggestion.possible_duplicates = await lookupPossibleDuplicates({
        title: suggestion.title,
        description: suggestion.description,
        category: suggestion.category,
        latitude: lat,
        longitude: lng,
      });
    } else {
      suggestion.possible_duplicates = [];
    }
  } else {
    suggestion.possible_duplicates = [];
  }

  return suggestion;
}
