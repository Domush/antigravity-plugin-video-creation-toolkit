export const ONBOARDING_STEPS = [
  {
    step: '01',
    title: 'Install once globally',
    command: 'npx antigravity-plugin-video-creation-toolkit install',
    desc: 'Registers the 14 vct_* MCP tools, 6 workflow skills, lifecycle hooks, and always-on production gates.',
  },
  {
    step: '02',
    title: 'Open any Antigravity folder',
    command: 'Empty folder or existing clips (.mp4, .wav, .md)',
    desc: 'Start from scratch or drop in raw footage, voice samples, and music beds. SessionStart runs vct_doctor automatically.',
  },
  {
    step: '03',
    title: 'Describe your video in plain English',
    command: 'No manual Python, Whisper, or FFmpeg commands needed',
    desc: 'Antigravity locks your brand, authors timed scripts, synthesizes local neural voiceovers, inspects storyboard stills, smoke-tests 7–10s, and audits QA.',
  },
];

export const EXAMPLE_WORKFLOWS = [
  {
    id: 'indie-game-teaser',
    shortLabel: 'Indie Game Teaser',
    title: 'Indie Game Teaser (15s Retro Pixel Reveal)',
    badge: 'p5 / PixelFX + Beat Sync',
    formatMeta: '15s • 16:9 (1920×1080) @ 60fps',
    primaryEngine: 'p5',
    brandTemplates: ['tech-promo', 'creator'],
    stylePresets: ['pixelfx-arcade-crt', 'pixelfx-glitch-hud'],
    shotPresets: ['particle-reveal', 'beat-montage', 'word-screen'],
    skills: ['brand-griller', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['trailer_synth.wav', 'sprites/hero-ship.png', 'logo-pixel.svg'],
    goal: '15s high-energy retro pixel-art / kinetic reveal synced to a synth trailer track (16:9 @ 60fps).',
    starterPrompt:
      'Make a 15-second 16:9 60fps indie game teaser synced to trailer_synth.wav. Use a retro arcade CRT and glitch HUD vibe with a pixel particle logo reveal, beat-locked montage cuts, and bold kinetic release text.',
    stages: [
      {
        stage: '1. Brand Lock',
        userSays: 'Answer the 2-round brand-griller choices (customized tech-promo palette, 16:9 @ 60fps, crunchy 8-bit sfx).',
        pluginRuns: 'brand-griller -> vct_brand(action: "init", templateId: "tech-promo")',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md'],
      },
      {
        stage: '2. Audio Beat Sync',
        userSays: 'Confirm trailer_synth.wav as the master audio bed.',
        pluginRuns: 'motion-director -> vct_beat_sync(audioPath: "trailer_synth.wav", fps: 60)',
        artifacts: ['.vct/beat_sync/trailer_synth_beat_sync.json'],
      },
      {
        stage: '3. Engine & Presets',
        userSays: 'Approve the recommended p5 PixelFX scene plan.',
        pluginRuns:
          'vct_route -> p5 (pixelfx-arcade-crt, pixelfx-glitch-hud; shots: particle-reveal, beat-montage, word-screen)',
        artifacts: ['.vct/scenes/teaser-p5.html'],
      },
      {
        stage: '4. Storyboard Gate',
        userSays: 'Review the labeled contact sheet PNG in chat and confirm framing.',
        pluginRuns: 'vct_storyboard(action: "save_shots") -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/storyboard.json', '.vct/STORYBOARD.md', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '5. Smoke Test -> Render',
        userSays: 'Approve the 7-second smoke test before the full 15s encode.',
        pluginRuns:
          'vct_render(engine: "p5", previewSeconds: 7) -> vct_render(engine: "p5", outPath: ".vct/renders/teaser.mp4")',
        artifacts: ['.vct/renders/p5_smoke.mp4', '.vct/renders/teaser.mp4'],
      },
      {
        stage: '6. Visual & Audio QA',
        userSays: 'Verify the extracted QA frames and loudness report.',
        pluginRuns: 'vct_qa(videoPath: ".vct/renders/teaser.mp4", sampleCount: 4)',
        artifacts: ['.vct/qa_frames/qa_frame_1.png'],
      },
    ],
    revisionExample: {
      timestamp: '0:06',
      note: 'At 0:06 snap the title glitch to the beat drop and boost CRT scanlines.',
      pluginAction:
        'visual-qa-learner patches only shot S02 (0:06 beat drop frame) in the p5 scene, re-renders, and saves a dated rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "pacing", timestamp: "0:06", rule: "Align pixelfx-glitch-hud title bursts to nearest librosa downbeat with stronger CRT scanline contrast.")',
    },
  },
  {
    id: 'antigravity-plugin-release',
    shortLabel: 'Antigravity Plugin Release',
    title: 'Antigravity Plugin Release (20s Developer Launch)',
    badge: 'Voice Cloning + Remotion + Auto-Mux',
    formatMeta: '20s • 16:9 (1920×1080) @ 60fps',
    primaryEngine: 'remotion',
    brandTemplates: ['tech-promo'],
    stylePresets: ['opus-saas-glassmorphism'],
    shotPresets: ['word-screen', 'browser-tour', 'kinetic-chart'],
    skills: ['brand-griller', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['README.md', 'founder-voice.wav', 'screenshots/studio-pane.png', 'benchmarks.json'],
    goal: '20s developer launch promo with zero-shot cloned founder narration, terminal install, live UI preview, and key metrics (16:9 @ 60fps).',
    starterPrompt:
      'Create a 20-second developer launch promo for our Antigravity plugin in 16:9 at 60fps. Write a punchy spoken script, clone my voice from founder-voice.wav, sync shot timings to the voiceover, pan through screenshots/studio-pane.png in a 2.5D browser frame, and export a CapCut/JianYing draft too.',
    stages: [
      {
        stage: '1. Brand & Voice Profile Lock',
        userSays: 'Pick tech-promo (60fps) and attach founder-voice.wav + verbatim transcript for zero-shot cloning.',
        pluginRuns: 'brand-griller -> vct_brand(action: "init", templateId: "tech-promo", activeEngine: "remotion")',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md'],
      },
      {
        stage: '2. Script & Cloned Voiceover',
        userSays: 'Review the 4 timed beats, then synthesize local Audio8_TTS narration in your cloned voice.',
        pluginRuns:
          'vct_script(action: "save") -> vct_voiceover(action: "synthesize", modelVariant: "0.6b", referenceAudio: "founder-voice.wav") -> vct_script(action: "to_storyboard")',
        artifacts: ['.vct/script.json', '.vct/voiceover/voiceover.wav', '.vct/voiceover/captions.srt', '.vct/voiceover/manifest.json'],
      },
      {
        stage: '3. Engine Routing & Storyboard Sync',
        userSays: 'Approve Remotion ShotCraft (or HyperFrames fallback) and inspect the duration-synced 4-shot contact sheet.',
        pluginRuns:
          'vct_route -> remotion (opus-saas-glassmorphism) -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/remotion/src/Root.tsx', '.vct/storyboard.json', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '4. Smoke Test -> Auto-Mux Render & QA',
        userSays: 'Verify the 8s smoke test, then render with voiceover & captions auto-attached plus JianYing draft export.',
        pluginRuns:
          'vct_render(engine: "remotion", previewSeconds: 8) -> vct_render(engine: "remotion", outPath: ".vct/renders/release-promo.mp4", exportJianying: true) -> vct_qa',
        artifacts: ['.vct/renders/remotion_smoke.mp4', '.vct/renders/release-promo.mp4', '.vct/renders/release-promo.jianying/', '.vct/qa_frames/qa_frame_1.png'],
      },
    ],
    revisionExample: {
      timestamp: '0:11',
      note: 'At 0:11 tighten the terminal narration line, re-synthesize just that segment, and enlarge the npx command.',
      pluginAction:
        'visual-qa-learner runs vct_script(action: "patch_segment", segmentId: "seg_02") and vct_voiceover(action: "synthesize_segment", segmentId: "seg_02") (keeping cached segments untouched), enlarges the CLI font, and records a rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "layout", timestamp: "0:11", rule: "Render CLI install commands at >=42px monospace with concise synced narration so viewers can read npx flags.")',
    },
  },
  {
    id: 'gta6-review',
    shortLabel: 'GTA 6 Review',
    title: 'GTA 6 Review (8–12m YouTube Gaming Essay)',
    badge: 'Research + Whisper Cut + HyperFrames',
    formatMeta: '8–12 min • 16:9 (1920×1080) @ 30fps',
    primaryEngine: 'hyperframes',
    brandTemplates: ['creator'],
    stylePresets: ['lemo-neo-noir', 'lemo-golden-editorial'],
    shotPresets: ['talking-head-callout', 'lower-third', 'split-versus', 'quote-card'],
    skills: ['yt-research', 'brand-griller', 'talking-head-cut', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['cam-a-review.mp4', 'gta6-trailer-clips.mp4', 'script-draft.md'],
    goal: '8–12 min YouTube gaming essay combining webcam commentary, trailer breakdowns, and side-by-side frame comparisons (16:9 @ 30fps).',
    starterPrompt:
      'Turn cam-a-review.mp4 and gta6-trailer-clips.mp4 into an 8–12 minute YouTube GTA 6 review essay. Check top gaming essay hooks first, lint script-draft.md, remove silences and repeated takes with Whisper, and overlay noir chapter lower-thirds and side-by-side trailer comparisons.',
    stages: [
      {
        stage: '1. Research & Script Lint',
        userSays: 'Paste 1–2 reference gaming essay channels and your draft script.',
        pluginRuns:
          'yt-research -> vct_research(mode: "channel", url: "https://youtube.com/@reference-channel", days: 90, save: true) + vct_research(mode: "script_check", scriptPath: "script-draft.md")',
        artifacts: ['.vct/research/channel_<slug>.json'],
      },
      {
        stage: '2. Brand / Style Clone',
        userSays: 'Choose creator template or clone colors/pacing from 1–3 reference essays.',
        pluginRuns: 'brand-griller -> vct_brand(action: "clone_style" | "init", templateId: "creator")',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md'],
      },
      {
        stage: '3. Whisper Rough Cut',
        userSays: 'Let local Whisper trim dead air and repeated takes from cam-a-review.mp4.',
        pluginRuns: 'talking-head-cut -> vct_transcribe(inputPath: "cam-a-review.mp4", detectSilences: true, detectRetakes: true)',
        artifacts: [
          '.vct/transcripts/cam-a-review/words.json',
          '.vct/transcripts/cam-a-review/cuts.json',
          '.vct/transcripts/cam-a-review/transcript.srt',
        ],
      },
      {
        stage: '4. Motion Routing & Storyboard',
        userSays: 'Inspect chapter overlays and split comparisons on the contact sheet.',
        pluginRuns:
          'vct_route -> hyperframes (lemo-neo-noir, lemo-golden-editorial; talking-head-callout, lower-third, split-versus, quote-card) -> vct_storyboard(action: "save_shots") -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/storyboard.json', '.vct/STORYBOARD.md', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '5. Smoke Test -> Render & QA',
        userSays: 'Preview 10s first, then export the full essay and verify -16 dB voice loudness.',
        pluginRuns:
          'vct_render(engine: "hyperframes", previewSeconds: 10) -> vct_render(engine: "hyperframes", outPath: ".vct/renders/gta6-review.mp4") -> vct_qa(videoPath: ".vct/renders/gta6-review.mp4", sampleCount: 4)',
        artifacts: ['.vct/renders/hyperframes_smoke.mp4', '.vct/renders/gta6-review.mp4', '.vct/qa_frames/qa_frame_1.png'],
      },
    ],
    revisionExample: {
      timestamp: '0:42',
      note: 'At 0:42 punch in 15% on the split comparison and add a chapter lower-third.',
      pluginAction:
        'visual-qa-learner updates only the 0:42 split-versus and lower-third shot block without re-rendering untouched chapters, and saves the rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "b-roll", timestamp: "0:42", rule: "Apply 1.15x punch-in crop on split-versus game frame comparisons with a chapter lower-third above subtitles.")',
    },
  },
  {
    id: 'latest-gemini-models',
    shortLabel: 'Latest Gemini Models',
    title: 'Latest Gemini Models (Script + Neural Voiceover + 9:16 Short)',
    badge: 'vct_script + Audio8_TTS + Auto-Mux',
    formatMeta: '16:9 @ 60fps + 9:16 Shorts Cutdown',
    primaryEngine: 'hyperframes',
    brandTemplates: ['tech-promo', 'shorts-vertical'],
    stylePresets: ['lemo-cyber-telemetry', 'opus-kinetic-editorial'],
    shotPresets: ['kinetic-chart', 'split-versus', 'quote-card', 'word-screen'],
    skills: ['yt-research', 'brand-griller', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['gemini-benchmarks.csv', 'research-notes.md'],
    goal: 'Fast-paced AI release explainer authored from a brand-locked script, voiced locally with Audio8_TTS, synced to storyboard shot durations, and rendered in 16:9 + 9:16 Shorts (auto-muxed voiceover & Whisper captions).',
    starterPrompt:
      'Build a fast-paced explainer on the latest Gemini models from gemini-benchmarks.csv and research-notes.md in 16:9 at 60fps, plus a 9:16 Shorts cutdown. Write a concise brand-locked script, generate a local neural voiceover with aligned captions, sync shot durations automatically, and render cyber-telemetry benchmark charts.',
    stages: [
      {
        stage: '1. Brand & Script Authoring',
        userSays: 'Lock tech-promo (16:9 @ 60fps) + shorts-vertical (9:16), then save structured beats with WPM & cliché checks.',
        pluginRuns:
          'vct_brand(action: "init", templateId: "tech-promo") -> vct_script(action: "save", targetWpm: 155)',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md', '.vct/script.json'],
      },
      {
        stage: '2. Neural Voiceover & Duration Sync',
        userSays: 'Synthesize local Audio8_TTS narration (0.6b), generate Whisper captions, and sync storyboard timings.',
        pluginRuns:
          'vct_voiceover(action: "synthesize", modelVariant: "0.6b", targetLufs: -16, autoTranscribe: true, syncStoryboard: true) -> vct_script(action: "to_storyboard")',
        artifacts: [
          '.vct/voiceover/voiceover.wav',
          '.vct/voiceover/captions.srt',
          '.vct/voiceover/manifest.json',
          '.vct/storyboard.json',
        ],
      },
      {
        stage: '3. Telemetry Routing & Storyboard Gate',
        userSays: 'Approve the telemetry HUD style and inspect chart legibility on the duration-synced contact sheet.',
        pluginRuns:
          'vct_route -> hyperframes / remotion (lemo-cyber-telemetry, opus-kinetic-editorial) -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/scenes/gemini-explainer.html', '.vct/STORYBOARD.md', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '4. Smoke Test -> Auto-Mux Render & QA',
        userSays: 'Run an 8s smoke test, then render 16:9 + 9:16 with voiceover.wav & captions.srt auto-attached.',
        pluginRuns:
          'vct_render(previewSeconds: 8) -> vct_render(outPath: ".vct/renders/gemini-explainer.mp4") -> vct_render(outPath: ".vct/renders/gemini-shorts.mp4", resolution: "1080x1920") -> vct_qa',
        artifacts: [
          '.vct/renders/hyperframes_smoke.mp4',
          '.vct/renders/gemini-explainer.mp4',
          '.vct/renders/gemini-shorts.mp4',
          '.vct/qa_frames/qa_frame_1.png',
        ],
      },
    ],
    revisionExample: {
      timestamp: '0:18',
      note: 'At 0:18 update the 1M context narration line, re-synth only that beat, and highlight the bar in cyan.',
      pluginAction:
        'visual-qa-learner calls vct_script(action: "patch_segment", segmentId: "seg_03") and vct_voiceover(action: "synthesize_segment", segmentId: "seg_03") (reusing SHA-256 cached beats for all other segments), highlights the #24C1E0 bar, and persists a rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "layout", timestamp: "0:18", rule: "Highlight flagship context-window bars in brand accent cyan (#24C1E0) with synced segment voiceover callouts.")',
    },
  },
];
