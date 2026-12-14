# Plan: Fix Studio Inline Script "Save (mark stale)" Segment ID Mismatch

## Goal
Resolve the HTTP 404 failure when clicking **Save (mark stale)** in the Video Creation Studio Timeline Scene Strip (`sidecars/studio/script-view.js`).

## Root Cause
1. `collectStoryboardAndQaSection` (`lib/studio-media.js`) stripped `segmentId` and `id` when normalizing `storyboard.json` shots into `storyboard.shots`.
2. `mergeTimelineScenes` (`sidecars/studio/script-view.js`) iterated `storyboard.shots` when present, derived `segId` before resolving the matching script segment by index, and assigned `id: segId` (e.g. fallback `"seg_01"` instead of the script segment's true `id`, `"scene_01_hook"`).
3. Submitting **Save (mark stale)** posted `{ segmentId: "seg_01", text }` to `POST /api/script/segment`, causing `patchScriptSegmentInline` (`lib/studio-actions.js`) to throw `404: Script segment "seg_01" not found`.
4. `script-view.js` also discarded the JSON `error` message from non-OK responses and did not guard against empty textarea input before submission.

## Steps
1. Preserve `segmentId` and `id` (trimmed non-empty strings or `null`) on normalized shots in `collectStoryboardAndQaSection` (`lib/studio-media.js`).
2. Update `mergeTimelineScenes` (`sidecars/studio/script-view.js`) to match the script segment via `item.segmentId || item.id` or positional fallback `scriptSegs[idx]`, and prefer `s?.id` as the authoritative `scene.id` (falling back to `item.segmentId || item.id || seg_NN`), and match voiceover entries against both `segId` and `candidateId`.
3. Harden the inline edit form submit handler in `sidecars/studio/script-view.js` to reject empty/whitespace narration before submitting and surface JSON error messages from failed API responses.
4. Add unit/regression tests covering `collectStoryboardAndQaSection` `segmentId` preservation and `VctStudioScript.renderUnifiedTimeline` inline edit submission with both mapped and unmapped storyboard shots.
5. Verify with `npm test` (logged to `Logs/studio-script-save-test.log`), headless Chromium SidecarApp UI verification, `CHANGELOG.md` update, sync to installed plugin directory, and `.artifacts/` summary.

## Edge Cases
- Storyboard shots carrying `segmentId` vs `id` vs omitting both while `script.json` has custom IDs (e.g. `scene_01_hook`).
- Storyboard existing without `script.json` (retains fallback `seg_NN` ID and surfaces clear HTTP 404 detail from backend).
- Empty/whitespace textarea submission blocked client-side without locking the Save button.

## Verification Strategy
- `npm test` in `C:\GitHub\antigravity-plugin-video-creation-toolkit` (log saved to `Logs/studio-script-save-test.log`).
- Playwright headless Chromium test clicking **Edit** -> typing new text -> clicking **Save (mark stale)** against SidecarApp mode with a copy of `c:\GitHub\plugin-shorts\.vct`.
