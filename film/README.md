# Printer Simulator launch film

[Watch with captions](https://chengboonrong.github.io/printer-simulator/#film) · [Download the film](../docs/media/intro.mp4) · [Read the edit map](edit.json)

The 23-second film follows one fictional bakery order. The receipt, label, paper settings, error message and successful retry come from a fresh local simulator. Camera moves, highlights, the pointer, paper movement and the two width calculations are editorial graphics. All printing is simulated.

## Rebuild

Run from the repository root. The reference render uses macOS with Helvetica Neue, Node.js 24, npm, Python 3, Playwright Chromium and FFmpeg with libx264. Camera and cursor coordinates assume a 1280 × 820 viewer at 2× resolution.

```sh
npm ci --prefix film --ignore-scripts
python3 -m pip install playwright
python3 -m playwright install chromium
python3 film/capture.py
node film/artwork.mjs
node film/render.mjs --proxy
node film/render.mjs
```

[Capture](capture.py) starts an isolated viewer and printer on temporary loopback ports. It writes the paper and printer layers to `docs/media/` and saves the UI plates and geometry in the ignored `film/work/` directory. [Artwork](artwork.mjs) regenerates the cover images and editor crop. The app icon is checked in and is refreshed from [the desktop build](../desktop/icon.swift) when available.

[Render](render.mjs) writes `film/work/proxy.mp4` at half size or `film/work/intro.mp4` at 1920 × 1080, 60 progressive frames per second. It copies the finished stereo mix from the distributed film. No external audio service or private recording is needed to rebuild the picture. To replace the mix, set `AUDIO` to an absolute path to a 23-second stereo AAC file in an M4A or MP4 container.

```sh
STILLS=64,410,600,891,1290 node film/render.mjs
RANGE=265,516 OUTPUT=work/handoff.mp4 node film/render.mjs --proxy
```

The range is in frames, inclusive at the start and exclusive at the end. Local fonts, Chromium versions, timestamps and temporary port numbers can vary. Review the result before replacing the site video. Regenerate the poster and update [captions](../docs/media/intro.vtt) if you change the edit.

```sh
cp film/work/intro.mp4 docs/media/intro.mp4
ffmpeg -y -ss 7.1 -i docs/media/intro.mp4 -frames:v 1 -q:v 2 -vf scale=1440:-2 docs/media/poster.jpg
```

## Production notes

- Cinetic Studio guided the direction, pacing and final quality checks. The application, [synthetic order](../samples/generate.swift) and Mac icon supply the imagery.
- The original electronic score and printer effects were generated with OpenAI Sound for this film. The feed leads into the score at one second. Cutter accents land near 1.06, 6.25 and 18.10 seconds. The published source includes the final mix in the MP4. Separate audio takes and generation metadata are excluded.
- The master uses H.264, limited-range Rec. 709, square pixels and 48 kHz stereo AAC. The cut ends on a stationary app signature. There is no speech.
