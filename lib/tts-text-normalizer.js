/**
 * Audio-only TTS text normalizer for Higgs Audio v3.
 * Never mutates displayText or captions.srt — strictly adjusts spoken input text
 * to reduce robotic sentence-start emphasis and awkward grammar-comma pauses.
 */

const PROPER_NOUN_LIST = [
  // Platforms, companies & products
  "Google", "Antigravity", "GitHub", "GitLab", "YouTube", "HyperFrames", "Blender",
  "FFmpeg", "Whisper", "Higgs", "OpenAI", "Anthropic", "Claude", "Gemini", "HeyGen",
  "Supabase", "Stripe", "Cloudflare", "Vercel", "Docker", "Kubernetes", "Redis",
  "Postgres", "PostgreSQL", "SQLite", "MongoDB", "Node", "Python", "Rust", "React",
  "Vue", "Svelte", "Next", "Electron", "Chromium", "Chrome", "Firefox", "Safari",
  "Windows", "Linux", "Ubuntu", "Debian", "Android", "Apple", "Microsoft", "Amazon",
  "Nvidia", "Vulkan", "Metal", "PowerShell", "Bash", "Markdown", "Context", "Infinity",
  "Studio", "CapCut", "JianYing", "TikTok", "Instagram", "Reddit", "Discord", "Slack",
  // Days & months
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
  "January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December",
  // Acronyms & initialisms
  "API", "CLI", "URL", "MCP", "TTS", "STT", "GPU", "CPU", "RAM", "VRAM", "SSD",
  "JSON", "HTML", "CSS", "SQL", "SSH", "HTTP", "HTTPS", "OK", "AI", "ML", "LLM",
  "UI", "UX", "ID", "OS", "SDK", "PR", "CI", "CD", "SRT", "ASS", "WAV", "MP3", "MP4",
  "FPS", "LUFS", "WPM", "DP", "GGUF", "BF16", "Q8"
];

export const DEFAULT_PROPER_NOUNS = new Set(PROPER_NOUN_LIST.map((w) => w.toLowerCase()));

const INTRO_COMMA_RE =
  /(^|[.!?]\s+)(today|now|plus|next|first|second|third|finally|instead|still|here|also|actually|basically|honestly|overall|otherwise|meanwhile|in fact|by default|for example|for instance|even better|in short|of course|as a result),\s+/gi;

const SENTENCE_START_RE = /(^|[.!?]["')\]]*\s+)(["'(\[]*)([A-Z][A-Za-z0-9'-]*)/g;
const MID_SENTENCE_CAP_RE = /(?<=[a-z0-9,;:]\s+)([A-Z][a-z]{1,})\b/g;

function normalizeProperNounSet(properNouns) {
  if (!properNouns) return new Set();
  const entries = properNouns instanceof Set ? Array.from(properNouns) : Array.isArray(properNouns) ? properNouns : [];
  return new Set(entries.map((item) => String(item).trim().toLowerCase()).filter(Boolean));
}

function collectMidSentenceProperNouns(text) {
  const found = new Set();
  let match;
  MID_SENTENCE_CAP_RE.lastIndex = 0;
  while ((match = MID_SENTENCE_CAP_RE.exec(text)) !== null) {
    found.add(match[1].toLowerCase());
  }
  return found;
}

function isAcronymOrMixedCase(word) {
  if (/^[A-Z]{2,}$/.test(word)) return true;
  if (/[A-Z]/.test(word.slice(1))) return true;
  return false;
}

function isSingleLetterPronounI(word) {
  return word === "I" || /^I'(?:m|ve|d|ll)$/i.test(word);
}

function nextWordStartsUppercase(text, offsetAfterWord) {
  const tail = text.slice(offsetAfterWord);
  const nextMatch = /^\s+([A-Z][A-Za-z0-9'-]*)/.exec(tail);
  if (!nextMatch) return false;
  return true;
}

function countWords(snippet) {
  const trimmed = String(snippet ?? "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function trimShortOxfordCommas(text) {
  // Remove Oxford comma before "and"/"or" in brief lists ("red, blue, and green" -> "red, blue and green")
  return text.replace(
    /([^.!?\n]+?),\s+([^,.!?\n]+?),\s+(and|or)\s+([^,.!?\n]+)/gi,
    (full, beforeFirstComma, middleItem, conj, afterConj) => {
      const leftWords = countWords(beforeFirstComma);
      const midWords = countWords(middleItem);
      const rightWords = countWords(afterConj);
      if (leftWords >= 7 && rightWords >= 7) return full;
      if (midWords > 3 || rightWords > 4) return full;
      // Preserve number-formatting commas like "1,084"
      if (/\d$/.test(beforeFirstComma.trim()) && /^\d/.test(middleItem.trim())) return full;
      return `${beforeFirstComma}, ${middleItem} ${conj} ${afterConj}`;
    }
  );
}

function trimIntroCommas(text) {
  return text.replace(INTRO_COMMA_RE, (_full, prefix, phrase) => `${prefix}${phrase} `);
}

const POLISH_VERB_RE =
  /\bPolish(?=\s+(?:the|your|my|his|her|its|our|their|this|that|these|those|a|an|it|them|up|off|out)\b)/g;
const POLISH_PROPER_NOUN_RE =
  /^\s+(?:language|speakers|users|translation|text|UI|labels|screenshots|version)\b/i;

function lowercaseEligibleSentenceStarts(text, properNounSet) {
  const prepared = text.replace(POLISH_VERB_RE, "polish");
  const midSentenceCaps = collectMidSentenceProperNouns(prepared);
  return prepared.replace(SENTENCE_START_RE, (full, prefix, openingQuote, word, matchIndex) => {
    if (isSingleLetterPronounI(word)) return full;
    if (isAcronymOrMixedCase(word)) return full;
    const endOfWord = matchIndex + full.length;
    if (word === "Polish" && POLISH_PROPER_NOUN_RE.test(prepared.slice(endOfWord))) return full;
    const base = word.replace(/'s$/i, "").toLowerCase();
    if (properNounSet.has(base) || properNounSet.has(word.toLowerCase())) return full;
    if (midSentenceCaps.has(base)) return full;
    if (nextWordStartsUppercase(prepared, endOfWord)) return full;
    return `${prefix}${openingQuote}${word[0].toLowerCase()}${word.slice(1)}`;
  });
}

/**
 * Normalize spoken TTS text (audio-only) to avoid stiff sentence-initial stress
 * and awkward pauses on short introductory or Oxford commas.
 */
export function normalizeTtsText(
  text,
  {
    properNouns = DEFAULT_PROPER_NOUNS,
    trimStructuralCommas = true,
    lowercaseSentenceStarts = true
  } = {}
) {
  if (typeof text !== "string") {
    throw new TypeError("normalizeTtsText requires text to be a string");
  }
  if (!text.trim()) return text;

  const properNounSet = normalizeProperNounSet(properNouns);
  let out = text;

  if (trimStructuralCommas) {
    out = trimIntroCommas(out);
    out = trimShortOxfordCommas(out);
  }
  if (lowercaseSentenceStarts) {
    out = lowercaseEligibleSentenceStarts(out, properNounSet);
  }

  return out;
}
