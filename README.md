# Bench · EEG and camera workbench for design reviews

Which prototype did a thumbs-up refer to? Bench combines desk-camera positions,
a left/right estimate from a Muse headband and gesture votes in a design log.
A FastAPI server streams the events over WebSockets. An agent can query the log.

**[Open the Bench project site](https://jim4226.github.io/bench-eeg-camera-workbench/)**
· [Try the decision log](https://jim4226.github.io/bench-eeg-camera-workbench/record.html)
· [Watch the captioned hardware recording](https://jim4226.github.io/bench-eeg-camera-workbench/#hardware)
· [Run the tests](#reproduce-the-simulation)
· [Inspect the scoring code](backend/eeg/metrics.py)

**Result and limit.** In offline tests, a low score led the agent to question
a change and a high score led it to merge a change in the demo log. The score
combines blink rate, alpha power and stillness. **We have not validated it as a
measure of mental workload.** The [recording](web/live-demo.mp4) shows a
hardware session. It provides no ground truth for effort or gaze.

**Who built it.** At the July 2026 Founders Inc hackathon, Alper Sametoglu
implemented the [gesture module](https://github.com/jim4226/bench-eeg-camera-workbench/commit/72ee47fbb58a1d6dc3549ff00e8a13e4e5b4ce2d)
(except `mock_votes.py`) and the [reject flow](https://github.com/jim4226/bench-eeg-camera-workbench/commit/7af6acfe919ad58d011998d0352171104d1bda73).
Jaron Mohammed [integrated Bench](https://github.com/jim4226/bench-eeg-camera-workbench/commit/e4376b2e2596d432f06a5b9931eaf5d2b9653312)
and [describes building the remaining components with AI assistance](https://github.com/jim4226/bench-eeg-camera-workbench/blob/20cabe54c76c3e8a87b966859bf60ddd3458590d/README.md).
Git credits Claude as the author of the [EEG pipeline](https://github.com/jim4226/bench-eeg-camera-workbench/commit/b47f2df1d7e776618686a4cec49e44e928d18512),
[phone camera](https://github.com/jim4226/bench-eeg-camera-workbench/commit/a6c2e24b2cd3f97e1327196f10131a7bb3f4dc1a)
and [mock votes](https://github.com/jim4226/bench-eeg-camera-workbench/commit/00f32d5ef7306a64e230be00b48ac0755f18aed2). This hackathon project is separate from [Jaron’s research](https://jaronm.com/research).

## Run the project site

The [GitHub Pages site](https://jim4226.github.io/bench-eeg-camera-workbench/) serves the static files in [docs](docs/). It runs without a headset, camera or application server. In **Timing test**, let the shells cross and vote before the new attention sample arrives. The original vote stays unresolved in the guarded version. Get a fresh reading and vote again to approve the new target.

Open `docs/index.html` directly or serve that folder locally. The recording is the original hardware session with navigation and English captions. [The decision log](docs/record.html) uses the public offline demo's score rule and scripted replies. All changes in this browser demo disappear on refresh.

```sh
node scripts/build-record.cjs --check
python -m http.server 8080 --bind 127.0.0.1 --directory docs
```

To refresh the log after changing the simulator, run `node scripts/build-record.cjs`. With Playwright and Chromium available, `node tests/pages.cjs` checks the approval and timing paths, caption seeking, three log outcomes and navigation at five widths. Pass `--axe` with axe-core installed for automated accessibility checks. To check the deployed site, set `BENCH_SITE` to its full URL with a trailing slash.

## Try the offline record

With Git and Node.js 20+ you can make a single HTML file. It uses the project's
real display code with simulated scores and responses. No npm install, Python
server, camera, headset or network connection is needed after cloning.

```bash
git clone -b fix/guard-stale-approvals https://github.com/jim4226/bench-eeg-camera-workbench.git
cd bench-eeg-camera-workbench
node scripts/export-demo.cjs
```

Open `bench-demo.html` in a browser. Submit the same wall change with **20**,
**50** and **85**. The statuses should be **challenged**, **proposed** and **merged**.
Ask about the decisions and check that asking did not add another vote. Refresh
to start over. No CAD file or shared project changes. The exporter refuses to
overwrite an existing file. To choose a different name, pass it as an argument.

## Reproduce the simulation

Use Python 3.12, Git and about 1.3 GB for the environment. The commands below
use a POSIX shell. They run offline after installation, without a headset,
camera, dataset or API key.

```bash
git clone -b fix/guard-stale-approvals https://github.com/jim4226/bench-eeg-camera-workbench.git
cd bench-eeg-camera-workbench
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
unset ANTHROPIC_API_KEY
export EEG_SOURCE=sim
python -m pytest
python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000
```

**Try one decision three ways.** On this branch, open
[the simulated project record](http://127.0.0.1:8000/project?demo=1) after starting the
server. Pick 20, 50, then 85 for the same wall thickness change. The log should show
`challenged`, `proposed` and `merged`. Those buttons only affect this browser's
simulation. Refresh to start over. The public site above follows a separate deployment.

Open [the control view](http://127.0.0.1:8000/?live=1). Check for the `sim`
source and allow about 10 seconds for calibration. Outside the text box,
use ← / → to move the simulated gaze and ↑ / ↓ to change the score. Wait
for the score to settle. Submit a change below 35 and again at 65 or above,
without flagging either. Compare the entries in the
[project record](http://127.0.0.1:8000/project?live=1). Merges affect the
in-memory log only. Restarting resets it.

> **Network safety.** The command above binds the app to loopback. The separate
> camera and vote services and the `python -m backend.server` launcher listen on
> all network interfaces without general authentication. Use an isolated,
> trusted network for those. See [hardening proposal #14](https://github.com/jim4226/bench-eeg-camera-workbench/pull/14).

![Simulated EEG control view with a synthetic desk and scripted votes](docs/control-view.png)

*The screenshot uses the Python simulator, a synthetic desk and scripted votes.*

## What if a thumb goes up between frames?

The attention estimator runs eight times a second. A desk frame can show that
two shells crossed before the next attention reading arrives. In that interval,
both shells are still visible, so a check for a missing ID alone misses the error.

The server checks the last sightline against the new positions. It leaves the
vote unresolved if the nearest shell changed, two shells tied, or confidence
fell below the required threshold. Small shifts that preserve a clear target
keep the vote usable. Changing cameras, losing calibration or losing the desk
feed for 2.5 seconds also clears the current target. A new, confident reading
must arrive before the next vote can affect the record. A session without
camera frames can still use the simulator's original desk positions.

Run `python -m pytest tests/test_decisions.py -q` to repeat the scripted
crossings, pauses and recovery checks. These exercise routing with supplied
sensor readings. They do not measure gaze accuracy in people.

## What the tests establish

- [34 decision tests](tests/test_decisions.py) exercise both thresholds, missing readings,
  deliberate flags, crossed objects, occlusions and archived designs. The desk labels
  the full initial row from left to right. After that it follows each camera's track
  IDs. If a camera loses all tracks, present both objects in their original order again.
- [Browser checks](tests/replay.cjs) run the static record at 375 and 1280 pixels with
  network traffic intercepted. They also check a mocked HTTPS bench with its live
  socket. Run `node tests/replay.cjs` with Playwright 1.48+ and Chromium installed.
- [13 smoke tests](tests/test_smoke.py) cover page and API responses, WebSocket
  events, offline decisions and synthetic signals. Two simulated inputs must
  score ≥65 and <35 respectively. The agent test injects scores directly.
- The [original simulator checks](https://github.com/jim4226/bench-eeg-camera-workbench/blob/7bc17cfacc66a05d4dfa45aa1004369a3b5925d5/README.md#simulator-checks)
  reported 94/100 at 6 blinks/min and 20/100 at 28 blinks/min, with four of
  four scripted left/right zones identified. These are examples from a
  simulated run. The generator adds random noise, and the tests do not
  reproduce those exact values or estimate accuracy in people.
- The hosted [browser simulator](web/demo.js) generates events directly,
  bypassing the Python signal processing. Each page has its own demo state.
  Use `?demo=1` to force it on the control, desk or project page. On a local
  server, `?live=1` disables this fallback even when the Python source is
  simulated. [Netlify](netlify.toml) serves `web/` as static files with no
  build command.

## How a vote reaches the record

1. [Desk vision](backend/vision.py) detects foreground objects against an
   empty desk. [Zone mapping](backend/desk.py) matches their horizontal
   positions to the example designs. Lighting changes and occlusion can
   disrupt tracking.
2. [The left/right estimator](backend/eeg/attention.py) blends the AF7–AF8
   voltage difference with relative alpha power at TP9 and TP10. The
   server records time assigned to a zone. This estimate can be wrong even
   when someone is looking directly at an object.
3. [The score](backend/eeg/metrics.py) weights blink rate at 60%, alpha
   power (8–13 Hz) at 25% and headband stillness at 15%. Before the alpha
   baseline is ready, blink rate gets 85%. Eye state, contact quality and
   movement can affect the score. “Focused” and “diffuse” label score ranges.
4. [The server](backend/server.py) requires a target with confidence above
   0.35. Below a score of 35 or without a score, it holds a vote for review.
   From 35 to below 65, it stages a proposal without changing the design.
   At 65 or above, approval promotes a design and rejection sends it back
   for revision. These rules provide no physical safety interlock.
5. [The agent](backend/agent.py) uses the score for change requests. A recent
   flag can override a low score on the Python server. Questions leave the log
   unchanged. Offline replies use templates. Setting `ANTHROPIC_API_KEY`
   enables requests to Claude with project history and the prompt. Set
   `AGENT_MODEL` to select a model. The [Boxic adapter](backend/boxic.py)
   exports JSON at `/api/boxic/export` without writing to Boxic.

## Optional inputs and hardware

Use separate terminals in the repository root with the same virtual environment
active. Observe the network warning above.

| Input | How to run it |
|---|---|
| Synthetic desk | `python desk/desk_server.py --synthetic --headless` supplies two objects. Open [the desk view](http://127.0.0.1:8000/desk?live=1). |
| Scripted votes | `python gesture/mock_votes.py --script` alternates approve and reject every eight seconds. Omit `--script` for keyboard input with `a`, `r` and `q`. |
| Webcam votes | Follow the [gesture setup](gesture/README.md) for the MediaPipe model, then run `python gesture/gesture_server.py`. Use Python 3.12 for the pinned MediaPipe version. |
| Overhead webcam | Run `python desk/desk_server.py --camera 1` and press `c` with the desk empty. Camera 0 defaults to gestures. Recalibrate if lighting changes. |
| Phone camera | Replace the Uvicorn command with `python -m backend.server --https`. This requires OpenSSL for the self-signed certificate. Pair on the same trusted LAN using the QR code and tap **Capture empty desk**. `BENCH_HOST` sets the advertised address. `BENCH_PAIR_TOKEN` pins the pairing token. |
| Muse headband | Change `EEG_SOURCE` before starting the app. Use `osc` for Mind Monitor over UDP or `brainflow` for Bluetooth with the appropriate `MUSE_BOARD_ID`. See [source configuration](backend/eeg/sources.py). |

Optional MediaPipe hand landmarks add an estimate of handling time separate
from zone dwell. For either camera, download the model into `desk/`. Headless
Linux may also need `libgles2` and `libegl1`.

```bash
curl -fL -o desk/hand_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
```

## Citation and license

For a software citation, credit Jaron Mohammed and Alper Sametoglu, *Bench*
(2026), [source repository](https://github.com/jim4226/bench-eeg-camera-workbench),
and include the revision from `git rev-parse HEAD`. The repository specifies
no license. Contact the authors for reuse permission.
