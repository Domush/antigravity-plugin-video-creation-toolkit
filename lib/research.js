import http from "node:http";
import https from "node:https";
import {
  DEFAULT_TARGET_AUDIENCE,
  buildUnicodePhraseRegex,
  detectAudienceJargon,
  getAudienceProfile,
  isEnglishContext,
  normalizeLanguageCode,
  normalizeTargetAudience,
  segmentSentences,
  segmentWords
} from "./script-linter.js";

const MAX_HTTP_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const XML_NAMED_ENTITIES = {
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  amp: "&"
};

const AI_CLICHE_PATTERNS = [
  /\bin today'?s fast[- ]paced world\b/gi,
  /\bwithout further ado\b/gi,
  /\bgame[- ]?changer\b/gi,
  /\bunlock the power of\b/gi,
  /\bdelve into\b/gi,
  /\bstrap in\b/gi,
  /\blet'?s dive right in\b/gi,
  /\bimagine a world where\b/gi,
  /\brevolutionize\b/gi,
  /\bseamless(?:ly)?\b/gi
];

/**
 * Extract an 11-character YouTube video ID from a URL or bare ID.
 */
export function extractYouTubeVideoId(input) {
  if (typeof input !== "string" || input.trim().length === 0) {
    return null;
  }
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const seg = parsed.pathname.split("/").filter(Boolean)[0];
      return seg && /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const vParam = parsed.searchParams.get("v");
      if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live")) {
        return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function requestText(
  url,
  { method = "GET", headers = {}, body = null, timeoutMs = 15000, maxRedirects = MAX_HTTP_REDIRECTS, redirectCount = 0 } = {}
) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(new TypeError(`Invalid URL "${String(url)}": ${err.message}`));
      return;
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      reject(new Error(`Unsupported URL protocol "${parsed.protocol}" for ${url}`));
      return;
    }

    const transport = parsed.protocol === "http:" ? http : https;
    const req = transport.request(
      parsed,
      { method, headers, timeout: timeoutMs },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirectCount >= maxRedirects) {
            reject(new Error(`Exceeded maximum redirects (${maxRedirects}) requesting ${url}`));
            return;
          }
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, parsed).toString();
          } catch (locErr) {
            reject(new Error(`Invalid redirect Location "${res.headers.location}" from ${url}: ${locErr.message}`));
            return;
          }
          const preserveMethod = res.statusCode === 307 || res.statusCode === 308;
          requestText(nextUrl, {
            method: preserveMethod ? method : "GET",
            headers,
            body: preserveMethod ? body : null,
            timeoutMs,
            maxRedirects,
            redirectCount: redirectCount + 1
          }).then(resolve, reject);
          return;
        }
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} ${res.statusMessage || ""}`.trim()));
          return;
        }
        const chunks = [];
        let total = 0;
        let settled = false;
        const fail = (err) => {
          if (settled) return;
          settled = true;
          res.destroy();
          req.destroy();
          reject(err);
        };
        res.on("error", fail);
        res.on("data", (chunk) => {
          if (settled) return;
          total += chunk.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            fail(new Error(`Response exceeded maximum size of ${MAX_RESPONSE_BYTES} bytes for ${url}`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve(Buffer.concat(chunks).toString("utf8"));
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timed out"));
    });
    if (body) req.write(body);
    req.end();
  });
}

function decodeXmlEntities(str) {
  return str.replace(/&(#[xX][0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (match, entity) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return XML_NAMED_ENTITIES[entity] ?? match;
  });
}

/**
 * Parse caption XML returned by YouTube into timestamped segments and plain text.
 */
export function parseCaptionXml(xmlText) {
  if (typeof xmlText !== "string" || !xmlText.trim()) {
    return { segments: [], text: "" };
  }
  const segments = [];
  const textTagRegex = /<(?:text|p)\b([^>]*)>([\s\S]*?)<\/(?:text|p)>/gi;
  let match;
  while ((match = textTagRegex.exec(xmlText)) !== null) {
    const attrs = match[1] || "";
    const inner = match[2].replace(/<[^>]+>/g, " ");
    const clean = decodeXmlEntities(inner).replace(/\s+/g, " ").trim();
    if (!clean) continue;

    const startMatch = /\bstart="([\d.]+)"/i.exec(attrs);
    const tMatch = /\bt="(\d+)"/i.exec(attrs);
    const startSec = startMatch
      ? Number.parseFloat(startMatch[1])
      : tMatch
        ? Number.parseInt(tMatch[1], 10) / 1000
        : null;

    segments.push({ startSec, text: clean });
  }
  return {
    segments,
    text: segments.map((s) => s.text).join(" ")
  };
}

/**
 * Fetch YouTube video metadata and caption transcript via Innertube player endpoint.
 */
export async function fetchYouTubeVideo(urlOrId, { lang = "en", fetcher = requestText } = {}) {
  if (typeof lang !== "string" || lang.trim().length === 0) {
    throw new TypeError("fetchYouTubeVideo requires a non-empty lang string");
  }
  if (typeof fetcher !== "function") {
    throw new TypeError("fetchYouTubeVideo requires a fetcher function");
  }
  const normalizedLang = lang.trim().toLowerCase();
  const videoId = extractYouTubeVideoId(urlOrId);
  if (!videoId) {
    throw new Error(`Invalid YouTube URL or video ID: ${String(urlOrId)}`);
  }

  const playerJsonText = await fetcher("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14)"
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: "ANDROID",
          clientVersion: "20.10.38"
        }
      },
      videoId
    })
  });

  const data = JSON.parse(playerJsonText);
  const details = data.videoDetails || {};
  const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  let selectedTrack = null;
  if (tracks.length > 0) {
    selectedTrack =
      tracks.find((t) => typeof t.languageCode === "string" && t.languageCode.toLowerCase().startsWith(normalizedLang)) ||
      tracks[0];
  }

  let transcript = { segments: [], text: "" };
  if (selectedTrack?.baseUrl) {
    const xml = await fetcher(selectedTrack.baseUrl, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0" }
    });
    transcript = parseCaptionXml(xml);
  }

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: details.title || null,
    author: details.author || null,
    channelId: details.channelId || null,
    lengthSeconds: details.lengthSeconds ? Number.parseInt(details.lengthSeconds, 10) : null,
    viewCount: details.viewCount ? Number.parseInt(details.viewCount, 10) : null,
    description: details.shortDescription || "",
    availableCaptionLanguages: tracks.map((t) => t.languageCode).filter(Boolean),
    transcriptLanguage: selectedTrack?.languageCode || null,
    transcriptText: transcript.text,
    transcriptSegments: transcript.segments
  };
}

/**
 * Analyze a spoken video script for pacing, hook tightness, run-on sentences, clichés, and audience clarity.
 */
export function analyzeScript(
  text,
  {
    wpm = 150,
    forbiddenPhrases = [],
    targetAudience = DEFAULT_TARGET_AUDIENCE,
    language = null,
    maxSentenceWords = 40,
    jargonTerms = undefined
  } = {}
) {
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new TypeError("analyzeScript requires a non-empty script string");
  }
  if (typeof wpm !== "number" || !Number.isFinite(wpm) || wpm <= 0) {
    throw new TypeError("analyzeScript requires wpm to be a positive finite number");
  }
  if (forbiddenPhrases !== undefined && forbiddenPhrases !== null) {
    if (!Array.isArray(forbiddenPhrases) || forbiddenPhrases.some((p) => typeof p !== "string")) {
      throw new TypeError("analyzeScript requires forbiddenPhrases to be an array of strings");
    }
  }
  if (maxSentenceWords !== undefined && maxSentenceWords !== null) {
    if (typeof maxSentenceWords !== "number" || !Number.isFinite(maxSentenceWords) || maxSentenceWords < 0) {
      throw new TypeError("analyzeScript requires maxSentenceWords to be a non-negative finite number or null");
    }
  }
  const resolvedAudience = normalizeTargetAudience(targetAudience, "analyzeScript targetAudience");
  const resolvedLanguage = normalizeLanguageCode(language, "analyzeScript language");
  const effectiveMaxSentenceWords = maxSentenceWords && maxSentenceWords > 0 ? Math.round(maxSentenceWords) : null;

  const normalized = text.replace(/\r\n|\r/g, "\n").trim();
  const words = segmentWords(normalized, resolvedLanguage);
  const wordCount = words.length;
  const estimatedSeconds = Math.round((wordCount / Math.max(80, wpm)) * 60);
  const english = isEnglishContext(resolvedLanguage, normalized);

  const sentences = segmentSentences(normalized, resolvedLanguage);

  const longSentences = [];
  if (effectiveMaxSentenceWords !== null) {
    for (let i = 0; i < sentences.length; i += 1) {
      const sWords = segmentWords(sentences[i], resolvedLanguage);
      if (sWords.length > effectiveMaxSentenceWords) {
        const chars = Array.from(sentences[i]);
        longSentences.push({
          index: i + 1,
          wordCount: sWords.length,
          preview: chars.length > 110 ? `${chars.slice(0, 107).join("")}...` : sentences[i]
        });
      }
    }
  }

  const clichesFound = [];
  if (english) {
    for (const regex of AI_CLICHE_PATTERNS) {
      const matches = normalized.match(regex);
      if (matches) {
        for (const m of matches) {
          if (!clichesFound.includes(m.toLowerCase())) {
            clichesFound.push(m.toLowerCase());
          }
        }
      }
    }
  }

  const forbiddenFound = [];
  for (const rawPhrase of forbiddenPhrases || []) {
    const phrase = rawPhrase.trim();
    if (!phrase) continue;
    const regex = buildUnicodePhraseRegex(phrase);
    const matches = normalized.match(regex);
    if (matches) {
      const lower = phrase.toLowerCase();
      if (!forbiddenFound.includes(lower)) {
        forbiddenFound.push(lower);
      }
      if (!clichesFound.includes(lower)) {
        clichesFound.push(lower);
      }
    }
  }

  const hookWords = words.slice(0, 35).join(words.some((w) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) ? "" : " ");
  const hookCharCount = Array.from(hookWords).length;
  const hookWarnings = [];
  if (english && /^(hey guys|hi everyone|hello everyone|welcome back)/i.test(hookWords)) {
    hookWarnings.push("Weak greeting opener detected ('hey guys / welcome back'); consider opening directly with the stakes or core hook.");
  }
  if (clichesFound.length > 0) {
    hookWarnings.push(`Found ${clichesFound.length} AI cliché phrase(s): ${clichesFound.join(", ")}.`);
  }
  if (forbiddenFound.length > 0) {
    hookWarnings.push(`Found ${forbiddenFound.length} profile forbidden phrase(s): ${forbiddenFound.join(", ")}.`);
  }
  if (longSentences.length > 0) {
    hookWarnings.push(
      `Found ${longSentences.length} sentence(s) over ${effectiveMaxSentenceWords} words; check spoken breathability while preserving natural grammar.`
    );
  }

  const jargonFound = detectAudienceJargon(normalized, resolvedAudience, { language: resolvedLanguage, jargonTerms });
  if (jargonFound.length > 0) {
    const label = getAudienceProfile(resolvedAudience).label;
    hookWarnings.push(
      `Found technical terms (${jargonFound.join(", ")}) for target audience "${label}"; consider defining them or using everyday wording if viewers are unfamiliar with them.`
    );
  }

  return {
    wordCount,
    sentenceCount: sentences.length,
    wpm,
    estimatedSeconds,
    language: resolvedLanguage,
    targetAudience: resolvedAudience,
    maxSentenceWords: effectiveMaxSentenceWords,
    hookPreview: hookWords,
    hookCharCount,
    longSentences,
    clichesFound,
    forbiddenPhrasesFound: forbiddenFound,
    jargonFound,
    warnings: hookWarnings
  };
}

/**
 * Produce concise per-axis takeaway prompts for video or channel research results.
 */
export function buildResearchAxisTakeaways({ mode, video = null, channel = null } = {}) {
  if (mode === "channel") {
    const videos = Array.isArray(channel?.videos) ? channel.videos : [];
    const top = videos.slice(0, 3).map((v) => v.title).filter(Boolean);
    return {
      format: "Check dominant upload aspect ratios, target durations, and frame rates of top outlier videos.",
      theme: "Compare thumbnail/frame contrast and palette consistency across outlier hits before locking a theme.",
      medium: "Identify repeating visual mediums (talking-head, motion UI, 3D, collage) in top performers.",
      editorial: top.length > 0
        ? `Study hook framing and cut cadence across top outliers: ${top.join(" | ")}.`
        : "Study opening 3-second hook framing, spoken WPM, and cut cadence across top outliers."
    };
  }
  const hasStream = Boolean(video?.width && video?.height);
  const ratioHint = hasStream
    ? `${video.width}x${video.height}${video.fps ? ` @ ${video.fps} fps` : ""}`
    : "unknown stream dimensions";
  return {
    format: `Observed format: ${ratioHint}${video?.lengthSeconds ? `, ~${video.lengthSeconds}s` : ""}.`,
    theme: video?.contactSheetPath
      ? `Inspect contact sheet (${video.contactSheetPath}) for dominant palette, contrast, and typography.`
      : "Download with includeContactSheet: true or probe locally via vct_brand(action: \"clone_style\") to extract palette.",
    medium: "Classify primary visual medium & motion grammar (cuts, kinetic type, UI demo, 3D, or talking-head).",
    editorial: video?.transcriptText
      ? "Analyze opening hook, sentence cadence, vocabulary level, and estimated WPM from the extracted transcript."
      : "Fetch transcript or run style_probe to evaluate hook framing, cut cadence, and dialogue loudness."
  };
}
