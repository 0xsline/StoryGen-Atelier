# StoryGen Atelier
[English](README_en.md) | [中文](README_CN.md)

Create and edit storyboards, preview stills, render individual shots, and assemble MP4 files with optional narration and music.

![All Styles](exampleImg/all.png)

## Workflow

1. Open 示例项目 for a 20-second, four-shot lighthouse story or a landscape sequence with 2–12 shots. Both work without keys. You can also write a script or generate a structured shot list. Invalid lists get one repair attempt. Missing images must be replaced or regenerated before rendering.
2. Add character, scene and prop references from disk or saved boards. The app accepts up to four references for Gemini, Grok and MiniMax H3-Image, or one character for image-01. Edit prompts, replace images, compare the previous image, and lock shot settings. Locks preserve stills. Changing an adjacent frame can still invalidate an interpolated clip.
3. Choose first/last-frame interpolation, a standalone shot, a local still hold or MiniMax H3 reference generation. Preview the timing locally. The optional estimate uses selected [MiniMax output rates](https://platform.minimax.io/docs/pricing/overview) from 2026-12-16.
4. Render one clip or assemble the entire film. The board is saved before submission. After an interruption, load the same gallery item and resume. Completed clips are reused, and recorded operation IDs are polled before resubmitting. Duplicate work is coalesced within one backend process. Check the provider dashboard if a connection drops before its task ID is received. Clearing logs does not clear the cache.
5. Optionally submit a compressed clip, its opening reference and motion description to Gemini for a timestamped review. This can incur fees. Mix voice and music on the assembled file using MP3 or WAV tracks up to 32 MiB each, both starting at zero. Save a separate mix. Portable v2 JSON includes the current stills, references and script up to 128 MiB. Keep audio, videos, alternate stills and task history separately.

## Editing a project

Use 继续编辑 to reopen the recent project, or search by title in 项目库. Select the project title to rename it. The editor opens on the board. Use the arrow keys, Home and End on the filmstrip, drag the playhead, or open 网格视图 for the full grid. Edit individual lines in 配音 and check previous exports in 成片.

Save a new project with Ctrl+S or ⌘S. Subsequent shot edits sync to the project library. If a save fails, leave the tab open and retry when the connection returns. The editor prompts before discarding unsaved changes.

## Scripts, local models and voice

- Enable manual mode (手写分镜), write 2–12 lines and upload the frames. Each nonempty line creates one shot. This works without credentials. Each shot defaults to a local hold. A line can include a speaker and dialogue, as in `Two people at the lighthouse | narrator | A letter arrived.` Use `silent` for a silent shot.
- For local planning, start Ollama, run `ollama pull qwen3:4b-instruct`, set `LLM_PROVIDER=ollama` in `backend/.env`, then restart StoryGen. Override `OLLAMA_URL` and `OLLAMA_MODEL` as needed. Keep the motion prompt when using a text-only model. Automatic analysis of adjacent images requires a vision model. See [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs).
- Give each character a unique name and identifying traits. A short story can expand into a board. Matching the requested number of shots with one line or sentence per shot preserves the event order. Review the draft, cast, camera, dialogue and timing before requesting paid images. Planning uses 4/6/8-second slots. The preview reflects any provider-specific rounding. Scene, cast and large scale changes trigger cuts when interpolation could cause artifacts.
- Select voices and generate a timed WAV and SRT. The default on macOS uses Mandarin system voices via `say`. Other platforms default to disabled. Set `TTS_PROVIDER=off` to disable it or explicitly choose `minimax` with `MINIMAX_API_KEY` and `MINIMAX_SPEECH_MODEL`. The paid option sends lines to [MiniMax](https://platform.minimax.io/docs/api-reference/speech-t2a-http) when selected. Open the assembled video and save a separate mix with the generated voice, a selectable subtitle track and optional music. Regenerate speech after editing dialogue or timing.
- Run `npm run eval:director` in the backend for an optional 12-script Ollama check. The report at `backend/data/director-eval.json` covers timing, ordering, cast and cuts. No images or videos are generated. The server listens on loopback by default. Configure `HOST` and `FRONTEND_ORIGIN` for non-loopback use behind access controls.

## Optional ComfyUI image generation

Set `IMAGE_PROVIDER=comfyui`, `COMFYUI_URL=http://127.0.0.1:8188` and `COMFYUI_WORKFLOW` to a trusted server-side API-format JSON path. Include `{{prompt}}` in positive prompt text and optionally use `"{{seed}}"` for an integer seed. For references, optionally supply `COMFYUI_REFERENCE_WORKFLOW` with one Load Image input per selected image, using `"{{image1}}"` through `"{{image4}}"` in order. Include a Save Image node. The first saved output is used. [Server routes](https://docs.comfy.org/development/comfyui-server/comms_routes)

## Upgrading

Install dependencies in both packages under Node.js 22+ and restart. Vertex submission and polling share `VERTEX_VEO_MODEL`, with `VERTEX_VEO_MODEL_ID` accepted for older installations. Known retired model IDs are mapped at runtime. See [Gemini deprecations](https://ai.google.dev/gemini-api/docs/deprecations) and [Vertex changes](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/release-notes). The default `VIDEO_CONCURRENCY` is 2 (1–6). Local assets are stored under `backend/data` or `STORYGEN_DATA_DIR`. Set `PUBLIC_API_ORIGIN` without the API path when overriding the server origin. Keep this single-user app on a trusted local network. Run `npm test` in backend and `npm run lint` and `npm run build` in frontend.

## Browser tests

After installing both app packages, run `npm ci` inside `e2e`. Set `CHROMIUM_PATH` to a system browser executable or run `npx playwright install chromium`. Use `npm test` for script entry, image uploads, local assembly, project import/export, cache reuse, keyboard navigation, touch layouts, save recovery and a mocked AI draft. Set `TEST_OLLAMA=1` for the additional live model test. The suite uses ports 15305 and 15818 and stores fixtures under `e2e/.data`. It does not load the backend .env. You can pass `OLLAMA_URL` and `OLLAMA_MODEL` as environment variables.

## Tech Stack
- **Frontend**: React, Vite, Mantine UI (Component Library)
- **Backend**: Node.js (Express), better-sqlite3 (High-performance data storage), FFmpeg (Video stitching)
- **AI services** include Gemini, Vertex AI Veo, MiniMax, Grok, Ollama and ComfyUI

## Directory Structure
```
backend/    Node.js + Express API, calls Gemini/Vertex, manages logs & data
frontend/   React + Vite + Mantine UI
guide/      Prompt guides
exampleImg/ Example storyboard frames for README (exported from local data)
backend.log / frontend.log Runtime logs
```

## Requirements
- Node.js 22+, npm
- ffmpeg
- **Google Cloud Project**: For Veo, enable **Vertex AI API** (Veo model used for video generation)
- **Gemini API Key (optional)** for Gemini scripting, images and review
- **MiniMax API Key (optional)**: Switch text, frames, or clips to MiniMax-M3.1-Flash / image-01 / MiniMax-H3

## Environment Variables
Configure in `backend/.env` (copy from `.env.example`):
```
PORT=3005
GEMINI_API_KEY=your_gemini_api_key
GEMINI_TEXT_MODEL=gemini-3.8-flash
GEMINI_TRANSITION_MODEL=gemini-3.5-flash-lite
GEMINI_IMAGE_MODEL=gemini-3-pro-image
GEMINI_REVIEW_MODEL=gemini-3.8-flash
# Vertex AI (Veo only)
VERTEX_PROJECT_ID=
VERTEX_LOCATION=us-central1
VERTEX_VEO_MODEL=veo-3.1-generate-001

# MiniMax (optional text / image / video provider)
MINIMAX_API_KEY=
MINIMAX_API_REGION=global_en   # global_en -> api.minimax.io, cn_zh -> api.minimaxi.com
LLM_PROVIDER=                  # "minimax" routes storyboard + transition text to MiniMax
MINIMAX_TEXT_MODEL=MiniMax-M3.1-Flash
MINIMAX_TEXT_THINKING=
MINIMAX_TEXT_REASONING_EFFORT=max
IMAGE_PROVIDER=                # "minimax" uses image-01 for storyboard frames
MINIMAX_IMAGE_MODEL=image-01
VIDEO_PROVIDER=                # "minimax" generates clips with MiniMax-H3 instead of Vertex Veo
MINIMAX_VIDEO_MODEL=MiniMax-H3
MINIMAX_VIDEO_RESOLUTION=2K
```

With `LLM_PROVIDER=minimax`, text defaults to `MiniMax-M3.1-Flash`. Explicit model selections are preserved. Flash uses adaptive thinking with `MINIMAX_TEXT_REASONING_EFFORT` set to low, medium, high, xhigh or max (default). M3 still accepts `MINIMAX_TEXT_THINKING=disabled`. M4 ignores that legacy value. See [MiniMax text models](https://platform.minimax.io/docs/guides/text-generation).

Setting `MINIMAX_API_KEY` selects MiniMax for images and video unless those providers are explicitly set. See `backend/.env.example` for all options.

## Optional Grok API

Set `XAI_API_KEY` in `backend/.env`, select only the stages you want, and restart the backend. The key alone does not change the active providers. Each enabled stage sends its input text or images to xAI and may incur charges. Review your draft before generating media.

| Setting | Purpose | Default model |
| --- | --- | --- |
| `LLM_PROVIDER=grok` | [Structured storyboards and transition analysis](https://docs.x.ai/developers/model-capabilities/text/structured-outputs) | `grok-4.7` |
| `IMAGE_PROVIDER=grok` | [Image generation and edits](https://docs.x.ai/developers/model-capabilities/images/multi-image-editing) with up to four references per shot | `grok-imagine-image-2.0` |
| `VIDEO_PROVIDER=grok` | [Single-frame or first/last-frame video](https://docs.x.ai/developers/model-capabilities/video/generation) | `grok-imagine-video-1.5` |

Use 720p or 480p for first/last-frame shots. See `backend/.env.example` for model, resolution and audio options. Retrying the same shot resumes a recorded job ID. If the initial submission failed before returning an ID, check the provider dashboard first. This integration uses the API only and never launches Grok Build CLI or reads CLI login credentials.

## Optional ImagineArt API

Set `IMAGINE_API_KEY` in `backend/.env`, select only the stages you want, and restart the backend. The key alone does not change the active providers. Each enabled stage sends its prompt and images to ImagineArt and may incur charges. Review your draft before generating media.

| Setting | Purpose | Default model |
| --- | --- | --- |
| `IMAGE_PROVIDER=imagineart` | [Storyboard frames](https://platform.imagine.art/docs), switching to the edit model when a shot has references (up to three per shot) | `imagineart-2.0` / `imagineart-2.0-edit` |
| `VIDEO_PROVIDER=imagineart` | Single-frame or first/last-frame clips | `seedance-2.5-frames` |

ImagineArt URL inputs must be public, so local frames and references are uploaded to ImagineArt as assets before generation. See `backend/.env.example` for model and resolution options. Retrying the same shot resumes a recorded job ID. If the initial submission failed before returning an ID, check the provider dashboard first.

## Quick Start (Recommended)
No need to start backend and frontend separately. Run from the root directory:
```bash
# Grant execution permission (only needed once)
chmod +x start_servers.sh
# Start servers
./start_servers.sh
```
On macOS you can also double-click **`start_macos.command`** (run `chmod +x` once). The script will:
1. Check Node.js 22+ / npm (and warn when ffmpeg is missing)
2. Install backend + frontend dependencies automatically on the first run
3. Start the backend API on port **3005** and the frontend on port **5180**
4. Wait until both ports answer before printing the URL; logs go to `backend.log` / `frontend.log`

On failure it prints the reason plus the tail of the failing log and keeps the window open — the old script backgrounded both servers and exited, so a missing dependency surfaced only as a window that flashed and closed (`Cannot find module 'express'` stayed hidden in the log).

## Manual Install & Start
Backend:
```bash
cd backend
npm install
cp .env.example .env  # And fill in real keys
npm run dev           # Or npm start
```
Frontend (Default port 5180):
```bash
cd frontend
npm install
npm run dev
```
Build:
```bash
cd frontend && npm run build
```

## Examples
- Storyboard Style Examples:
   - Anime Style Example：![Anime](exampleImg/Anime.png)

https://github.com/user-attachments/assets/a70279b0-80f7-4b9a-96fb-173e5912d43a

 - <img width="1198" height="1242" alt="image" src="https://github.com/user-attachments/assets/f78a1b54-2490-4d51-80c9-6bb8d41b0b49" />

https://github.com/user-attachments/assets/66bbe81e-34f1-44dd-b648-2a8cb84e5eba

  - Cyberpunk Example：![Cyberpunk](exampleImg/Cyberpunk.png)  

https://github.com/user-attachments/assets/ad56e3c8-c14e-48fb-8366-ad22c4e8ea60

    
  - Ghibli Style Example：![Ghibli Style](exampleImg/GhibliStyle.png)  

https://github.com/user-attachments/assets/fe6c57fa-0bb5-4c81-8efb-1c7c52011948



  - Realism Example：![Realism](exampleImg/Realism.png)

https://github.com/user-attachments/assets/2ca41cbf-2765-4e6b-8e85-8ba0e8e191f5


  - Chinese Ink Example：![Chinese Ink](exampleImg/ChineseInk.png)  

https://github.com/user-attachments/assets/99305353-a348-45ca-add7-f9692bccdc95
