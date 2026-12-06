import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { slugifyName } from "./media.js";

function toMicros(seconds) {
  return Math.max(0, Math.round(seconds * 1_000_000));
}

function formatRatio(width, height) {
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(width, height) || 1;
  return `${Math.round(width / d)}:${Math.round(height / d)}`;
}

/**
 * Build JianYing / CapCut draft_content.json and draft_meta_info.json payloads.
 */
export function buildJianyingDraft({
  name,
  outDir,
  videoPath,
  width = 1920,
  height = 1080,
  fps = 30,
  durationSec = 5,
  storyboardShots = [],
  captionsPath = null
} = {}) {
  if (typeof name !== "string" || !name.trim()) {
    throw new TypeError("buildJianyingDraft requires a non-empty name");
  }
  if (typeof outDir !== "string" || !outDir.trim()) {
    throw new TypeError("buildJianyingDraft requires a non-empty outDir");
  }
  if (typeof videoPath !== "string" || !videoPath.trim()) {
    throw new TypeError("buildJianyingDraft requires a non-empty videoPath");
  }
  if (typeof width !== "number" || !Number.isSafeInteger(width) || width < 64) {
    throw new TypeError("buildJianyingDraft width must be an integer >= 64");
  }
  if (typeof height !== "number" || !Number.isSafeInteger(height) || height < 64) {
    throw new TypeError("buildJianyingDraft height must be an integer >= 64");
  }
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) {
    throw new TypeError("buildJianyingDraft fps must be a positive number");
  }
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new TypeError("buildJianyingDraft durationSec must be a positive number");
  }

  const slug = slugifyName(name, "vct-draft");
  const resolvedOutDir = path.resolve(outDir);
  const draftDir = path.join(resolvedOutDir, `${slug}.jianying`);
  const resolvedVideo = path.resolve(videoPath);
  const draftId = crypto.randomUUID();
  const videoMaterialId = crypto.randomUUID();
  const trackId = crypto.randomUUID();
  const segmentId = crypto.randomUUID();
  const durationUs = toMicros(durationSec);
  const nowSec = Math.floor(Date.now() / 1000);
  const ratio = formatRatio(width, height);

  const textMaterials = [];
  const textSegments = [];
  let cursorUs = 0;
  if (Array.isArray(storyboardShots)) {
    for (const shot of storyboardShots) {
      if (!shot || typeof shot.title !== "string" || !shot.title.trim()) continue;
      const shotDurUs = toMicros(Number.isFinite(shot.durationSec) && shot.durationSec > 0 ? shot.durationSec : 3);
      const matId = crypto.randomUUID();
      textMaterials.push({
        id: matId,
        type: "text",
        content: shot.title.trim(),
        font_size: 8.0
      });
      textSegments.push({
        id: crypto.randomUUID(),
        material_id: matId,
        target_timerange: { start: cursorUs, duration: shotDurUs }
      });
      cursorUs += shotDurUs;
    }
  }

  const tracks = [
    {
      id: trackId,
      type: "video",
      attribute: 0,
      segments: [
        {
          id: segmentId,
          material_id: videoMaterialId,
          source_timerange: { start: 0, duration: durationUs },
          target_timerange: { start: 0, duration: durationUs },
          speed: 1.0,
          volume: 1.0
        }
      ]
    }
  ];

  if (textSegments.length > 0) {
    tracks.push({
      id: crypto.randomUUID(),
      type: "text",
      attribute: 0,
      segments: textSegments
    });
  }

  const draftContent = {
    id: draftId,
    name: name.trim(),
    version: 360000,
    fps,
    duration: durationUs,
    canvas_config: {
      width,
      height,
      ratio
    },
    materials: {
      videos: [
        {
          id: videoMaterialId,
          type: "video",
          material_name: path.basename(resolvedVideo),
          path: resolvedVideo,
          width,
          height,
          duration: durationUs
        }
      ],
      texts: textMaterials,
      subtitles: captionsPath ? [{ id: crypto.randomUUID(), path: path.resolve(captionsPath) }] : []
    },
    tracks,
    create_time: nowSec,
    update_time: nowSec
  };

  const draftMeta = {
    draft_id: draftId,
    draft_name: name.trim(),
    draft_fold_path: draftDir,
    draft_root_path: resolvedOutDir,
    tm_draft_create: nowSec * 1000,
    tm_draft_modified: nowSec * 1000,
    tm_duration: durationUs,
    draft_materials: [
      {
        type: 0,
        value: [
          {
            id: videoMaterialId,
            extra_info: path.basename(resolvedVideo),
            file_Path: resolvedVideo,
            metetype: "video",
            duration: durationUs,
            width,
            height
          }
        ]
      }
    ]
  };

  return {
    draftDir,
    draftContentPath: path.join(draftDir, "draft_content.json"),
    draftMetaPath: path.join(draftDir, "draft_meta_info.json"),
    draftContent,
    draftMeta
  };
}

/**
 * Generate and write a JianYing / CapCut draft directory to disk.
 */
export function writeJianyingDraft(options) {
  const draft = buildJianyingDraft(options);
  fs.mkdirSync(draft.draftDir, { recursive: true });
  fs.writeFileSync(draft.draftContentPath, JSON.stringify(draft.draftContent, null, 2) + "\n", "utf8");
  fs.writeFileSync(draft.draftMetaPath, JSON.stringify(draft.draftMeta, null, 2) + "\n", "utf8");
  return draft;
}
