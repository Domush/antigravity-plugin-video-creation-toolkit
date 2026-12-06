import { findBrowserBinary, resolvePythonCommand, runDoctor } from "./doctor.js";
import { fetchYouTubeVideo } from "./research.js";
import { execBinary } from "./media.js";
import { createBrandTools } from "./tools-brand.js";
import { createResearchTools } from "./tools-research.js";
import { createMediaTools } from "./tools-media.js";
import { createPipelineTools } from "./tools-pipeline.js";
import { createScriptTools } from "./tools-script.js";
import { createVoiceoverTools } from "./tools-voiceover.js";
import { ttsDaemon as defaultTtsDaemon } from "./tts-daemon.js";

/**
 * Create all vct_* MCP tool handlers bound to VctStore and active context.
 */
export function createTools({
  store,
  getCwd = () => process.cwd(),
  getSessionId = () => "ephemeral",
  doctorRunner = runDoctor,
  binaryRunner = execBinary,
  youtubeFetcher = fetchYouTubeVideo,
  pythonRunner = null,
  nodeRunner = null,
  pythonResolver = resolvePythonCommand,
  browserFinder = findBrowserBinary,
  ttsDaemon = defaultTtsDaemon
}) {
  if (!store) {
    throw new TypeError("createTools requires a VctStore instance");
  }

  return {
    ...createBrandTools({
      store,
      getCwd,
      getSessionId,
      pythonRunner,
      nodeRunner,
      binaryRunner,
      pythonResolver
    }),
    ...createResearchTools({
      store,
      getCwd,
      getSessionId,
      doctorRunner,
      youtubeFetcher,
      pythonRunner,
      binaryRunner,
      pythonResolver
    }),
    ...createMediaTools({
      store,
      getCwd,
      getSessionId,
      binaryRunner,
      nodeRunner,
      browserFinder
    }),
    ...createPipelineTools({
      store,
      getCwd,
      getSessionId,
      doctorRunner,
      pythonRunner,
      nodeRunner,
      binaryRunner,
      pythonResolver,
      browserFinder,
      ttsDaemon
    }),
    ...createScriptTools({
      store,
      getCwd,
      getSessionId
    }),
    ...createVoiceoverTools({
      store,
      getCwd,
      getSessionId,
      ttsDaemon,
      binaryRunner,
      pythonRunner,
      pythonResolver
    })
  };
}
