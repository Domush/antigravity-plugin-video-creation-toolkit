/**
 * CLI handler for `vct patch-captions`.
 *
 * Burns SRT/words.json subtitles on top of an already-rendered MP4 (use a clean
 * base MP4 without prior burned-in captions for replacement) and/or swaps the
 * audio track using `-c:v copy` (zero re-encode) when captions are omitted or
 * `--no-burn` is passed.
 */
import { parseArgs } from "node:util";
import { patchVideoCaptionsAndAudio } from "../../lib/caption-patch.js";

function optionalFlag(raw, name, cmd) {
  if (raw === undefined) return null;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new TypeError(`${cmd} --${name} must be a non-empty string`);
  }
  return raw.trim();
}

function optionalIntFlag(raw, name, cmd, { allowZero = false } = {}) {
  const cleaned = optionalFlag(raw, name, cmd);
  if (cleaned === null) return null;
  const parsed = Number(cleaned);
  const min = allowZero ? 0 : 1;
  if (!Number.isSafeInteger(parsed) || parsed < min) {
    throw new TypeError(`${cmd} --${name} must be an integer >= ${min} (received "${raw}")`);
  }
  return parsed;
}

export async function handlePatchCaptions(rest) {
  const cmd = "patch-captions";
  const { values } = parseArgs({
    args: rest,
    options: {
      input: { type: "string" },
      output: { type: "string" },
      captions: { type: "string" },
      words: { type: "string" },
      audio: { type: "string" },
      "no-burn": { type: "boolean", default: false },
      font: { type: "string" },
      "font-size": { type: "string" },
      "margin-v": { type: "string" },
      "primary-color": { type: "string" },
      "highlight-color": { type: "string" }
    },
    strict: true
  });

  const inputVideoPath = optionalFlag(values.input, "input", cmd);
  const outputVideoPath = optionalFlag(values.output, "output", cmd);
  if (!inputVideoPath) throw new TypeError("patch-captions requires --input <mp4>");
  if (!outputVideoPath) throw new TypeError("patch-captions requires --output <mp4>");

  const options = {
    inputVideoPath,
    outputVideoPath,
    captionsPath: optionalFlag(values.captions, "captions", cmd),
    wordsPath: optionalFlag(values.words, "words", cmd),
    audioPath: optionalFlag(values.audio, "audio", cmd),
    burnCaptions: !values["no-burn"]
  };
  const fontFamily = optionalFlag(values.font, "font", cmd);
  const fontSize = optionalIntFlag(values["font-size"], "font-size", cmd);
  const marginV = optionalIntFlag(values["margin-v"], "margin-v", cmd, { allowZero: true });
  const primaryColor = optionalFlag(values["primary-color"], "primary-color", cmd);
  const highlightColor = optionalFlag(values["highlight-color"], "highlight-color", cmd);
  if (fontFamily !== null) options.fontFamily = fontFamily;
  if (fontSize !== null) options.fontSize = fontSize;
  if (marginV !== null) options.marginV = marginV;
  if (primaryColor !== null) options.primaryColor = primaryColor;
  if (highlightColor !== null) options.highlightColor = highlightColor;

  const res = await patchVideoCaptionsAndAudio(options);
  process.stdout.write(JSON.stringify(res, null, 2) + "\n");
}
