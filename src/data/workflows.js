export const ONBOARDING_STEPS = [
  {
    step: '01',
    title: 'Install once globally',
    command: 'npx antigravity-plugin-video-creation-toolkit install',
    desc: 'Registers the 12 vct_* MCP tools, 6 workflow skills, lifecycle hooks, and always-on production gates.',
  },
  {
    step: '02',
    title: 'Open any Antigravity folder',
    command: 'Empty folder or existing clips (.mp4, .wav, .md)',
    desc: 'Start from scratch or drop in raw footage and music beds. SessionStart runs vct_doctor automatically.',
  },
  {
    step: '03',
    title: 'Describe your video in plain English',
    command: 'No manual Python, Whisper, or FFmpeg commands needed',
    desc: 'Antigravity interviews your brand, routes the engine, inspects storyboard stills, smoke-tests 7–10s, and audits QA.',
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
    badge: 'Remotion ShotCraft / HyperFrames',
    formatMeta: '20s • 16:9 (1920×1080) @ 60fps',
    primaryEngine: 'remotion',
    brandTemplates: ['tech-promo'],
    stylePresets: ['opus-saas-glassmorphism'],
    shotPresets: ['word-screen', 'browser-tour', 'kinetic-chart'],
    skills: ['brand-griller', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['README.md', 'screenshots/studio-pane.png', 'benchmarks.json'],
    goal: '20s developer launch promo showing terminal install, live UI preview, and key metrics (16:9 @ 60fps).',
    starterPrompt:
      'Create a 20-second developer launch promo for our Antigravity plugin in 16:9 at 60fps. Open with a bold hook, show the npx install command, pan through screenshots/studio-pane.png in a 2.5D browser frame, animate our benchmarks, and export a CapCut/JianYing draft too.',
    stages: [
      {
        stage: '1. Brand Lock',
        userSays: 'Pick the SaaS & Product Launch preset (obsidian #09090B, indigo #6366F1, cyan #24C1E0, 60fps).',
        pluginRuns: 'brand-griller -> vct_brand(action: "init", templateId: "tech-promo", activeEngine: "remotion")',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md'],
      },
      {
        stage: '2. Engine & Presets',
        userSays: 'Approve Remotion ShotCraft (or automatic HyperFrames fallback if Remotion is not installed).',
        pluginRuns:
          'vct_route -> remotion (fallback: hyperframes) with opus-saas-glassmorphism; shots: word-screen, browser-tour, kinetic-chart',
        artifacts: ['.vct/remotion/src/Root.tsx'],
      },
      {
        stage: '3. Storyboard Gate',
        userSays: 'Inspect the 4-shot contact sheet (hook, terminal install, 2.5D UI tour, metric chart).',
        pluginRuns: 'vct_storyboard(action: "save_shots") -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/storyboard.json', '.vct/STORYBOARD.md', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '4. Smoke Test -> Render',
        userSays: 'Verify the 8s smoke test, then run the full launch render with JianYing draft export.',
        pluginRuns:
          'vct_render(engine: "remotion", previewSeconds: 8) -> vct_render(engine: "remotion", outPath: ".vct/renders/release-promo.mp4", exportJianying: true)',
        artifacts: ['.vct/renders/remotion_smoke.mp4', '.vct/renders/release-promo.mp4', '.vct/renders/release-promo.jianying/'],
      },
      {
        stage: '5. Visual & Audio QA',
        userSays: 'Check text contrast, cursor spotlight framing, and output resolution/fps.',
        pluginRuns: 'vct_qa(videoPath: ".vct/renders/release-promo.mp4", sampleCount: 4)',
        artifacts: ['.vct/qa_frames/qa_frame_1.png'],
      },
    ],
    revisionExample: {
      timestamp: '0:11',
      note: 'At 0:11 slow down the terminal typing and enlarge the npx command.',
      pluginAction:
        'visual-qa-learner edits only the terminal shot component timing and font scale, keeps unaffected shots intact, and records a rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "layout", timestamp: "0:11", rule: "Render CLI install commands at >=42px monospace with slower typing cadence so viewers can read npx flags.")',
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
    title: 'Latest Gemini Models (Benchmark Explainer + 9:16 Short)',
    badge: 'Script Lint + Data Motion + Cutdown',
    formatMeta: '16:9 @ 60fps + 9:16 Shorts Cutdown',
    primaryEngine: 'hyperframes',
    brandTemplates: ['tech-promo', 'shorts-vertical'],
    stylePresets: ['lemo-cyber-telemetry', 'opus-kinetic-editorial'],
    shotPresets: ['kinetic-chart', 'split-versus', 'quote-card', 'word-screen'],
    skills: ['yt-research', 'brand-griller', 'motion-director', 'visual-qa-learner'],
    workspaceFiles: ['gemini-benchmarks.csv', 'narration.md', 'voiceover.wav'],
    goal: 'Fast-paced AI release explainer comparing benchmarks, context windows, and pricing with a 9:16 Shorts cutdown (16:9 @ 60fps + 9:16 cutdown).',
    starterPrompt:
      'Build a fast-paced explainer on the latest Gemini models from narration.md and gemini-benchmarks.csv in 16:9 at 60fps, plus a 9:16 Shorts cutdown. Lint the script for pacing and AI-slop clichés, use cyber-telemetry benchmark charts and versus cards, and audit the final MP4s.',
    stages: [
      {
        stage: '1. Script Pacing & Slop Lint',
        userSays: 'Check narration.md WPM, hook clarity, and generic AI phrasing before building scenes.',
        pluginRuns: 'yt-research -> vct_research(mode: "script_check", scriptPath: "narration.md")',
        artifacts: ['Inline JSON analysis (no file written)'],
      },
      {
        stage: '2. Dual Brand Setup',
        userSays: 'Lock tech-promo (16:9 @ 60fps) for YouTube and shorts-vertical (9:16) for the cutdown.',
        pluginRuns:
          'brand-griller -> vct_brand(action: "init", templateId: "tech-promo") + shorts-vertical profile',
        artifacts: ['.vct/brand-design-system.json', '.vct/BRAND.md'],
      },
      {
        stage: '3. Telemetry & Kinetic Routing',
        userSays: 'Approve the telemetry HUD style and chart/versus shot sequence.',
        pluginRuns:
          'vct_route -> hyperframes / remotion (lemo-cyber-telemetry, opus-kinetic-editorial; kinetic-chart, split-versus, quote-card, word-screen)',
        artifacts: ['.vct/scenes/gemini-explainer.html'],
      },
      {
        stage: '4. Storyboard Gate',
        userSays: 'Inspect chart legibility and safe margins for both 16:9 and 9:16 stills.',
        pluginRuns: 'vct_storyboard(action: "save_shots") -> vct_storyboard(action: "contact_sheet")',
        artifacts: ['.vct/storyboard.json', '.vct/STORYBOARD.md', '.vct/storyboard_contact_sheet.png'],
      },
      {
        stage: '5. Smoke Test -> Render & QA',
        userSays: 'Run an 8s smoke test, then render the 16:9 master and 9:16 Shorts cutdown.',
        pluginRuns:
          'vct_render(previewSeconds: 8) -> vct_render(outPath: ".vct/renders/gemini-explainer.mp4") -> vct_render(outPath: ".vct/renders/gemini-shorts.mp4", resolution: "1080x1920") -> vct_qa(videoPath: ".vct/renders/gemini-explainer.mp4")',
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
      note: 'At 0:18 highlight the 1M context window bar in cyan.',
      pluginAction:
        'visual-qa-learner patches only the 0:18 kinetic-chart dataset highlight to #24C1E0 cyan, re-renders the affected segment, and persists a chart rule via vct_learn.',
      learnedRule:
        'vct_learn(action: "add", scope: "project", category: "layout", timestamp: "0:18", rule: "Highlight flagship context-window bars in brand accent cyan (#24C1E0) with a peak KPI callout badge.")',
    },
  },
];
