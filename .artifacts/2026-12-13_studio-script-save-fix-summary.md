# Summary: Studio Inline Script "Save (mark stale)" Fix

## Root Cause
When both `.vct/storyboard.json` and `.vct/script.json` existed, `collectStoryboardAndQaSection` (`lib/studio-media.js`) omitted `id` and `segmentId` from each normalized shot, causing `mergeTimelineScenes` (`sidecars/studio/script-view.js`) to assign synthetic IDs such as `"seg_01"` instead of the script segment's true `id` (e.g., `"scene_01_hook"`). Clicking **Save (mark stale)** then posted `segmentId: "seg_01"` to `POST /api/script/segment`, resulting in an HTTP 404 (`Script segment "seg_01" not found`).

## Changes Made
- [lib/studio-media.js](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/lib/studio-media.js#L371-L380): Preserved normalized `id` and `segmentId` fields on storyboard shots returned by `collectStoryboardAndQaSection`.
- [sidecars/studio/script-view.js](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/script-view.js#L58-L63) & [L282-L309](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/script-view.js#L282-L309): Updated `mergeTimelineScenes` to match script segments first and prefer `s?.id` as the scene's `id` (falling back to `item.segmentId || item.id || seg_NN`) while checking voiceover entries against both IDs; guarded empty narration submissions client-side and parsed JSON `error` messages from non-OK responses.
- [package.json](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/package.json), [plugin.json](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/plugin.json), [README.md](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/README.md), and [CHANGELOG.md](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/CHANGELOG.md): Bumped version to `1.1.1`, moved the fix entry from `## [1.1.0]` to `## [1.1.1]`, and updated Studio Timeline inline editing documentation.
- [tests/test_vct_alignment_and_studio_actions.js](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/tests/test_vct_alignment_and_studio_actions.js#L360-L370) & [tests/test_sidecar_ui.js](file:///C:/GitHub/antigravity-plugin-video-creation-toolkit/tests/test_sidecar_ui.js#L510-L618): Added regression tests for `segmentId` preservation and inline Edit -> **Save (mark stale)** submission.
- Synced updated `lib/studio-media.js`, `sidecars/studio/script-view.js`, and `CHANGELOG.md` to `C:\Users\domus\.gemini\config\plugins\video-creation-toolkit`.

## Verification
- `npm test` in `C:\GitHub\antigravity-plugin-video-creation-toolkit`: 174 passed, 0 failed (`Logs/studio-script-save-test.log`).
- Headless Chrome SidecarApp E2E test against synced `C:\Users\domus\.gemini\config\plugins\video-creation-toolkit\sidecars\studio\server.mjs` and a copy of `c:\GitHub\plugin-shorts\.vct`: confirmed clicking **Edit** -> **Save (mark stale)** updates `.vct/script.json`, sets `stale: true`, and renders `1 stale` in the UI.
