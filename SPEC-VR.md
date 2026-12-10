# TandemVR — Specification v0.3

> **TandemVR is a GitHub fork of Tandem** (`riseatlsu/Tandem`). The fork inherits Tandem's `SPEC.md`, `CLAUDE.md` and code, and everything in `SPEC.md` still holds unless this document says otherwise. This file lives at the TandemVR repo root next to `SPEC.md`. §17 explains how the fork stays in sync with Tandem, and it is the most important section to follow while building. All draft choices have been confirmed by the author; §16 records the decisions.

---

## 0. Where the v1 build differs from this draft

| Area | Draft | Built |
|---|---|---|
| Panel library (§8.1) | A 3D UI library (uikit / three-mesh-ui) | A small canvas-texture panel system in `src/xr/ui/panel.ts`: each panel is one canvas on a flat or curved mesh with hit rectangles for ray and poke input, redrawn only when its state key changes. No new runtime dependency, crisp text at Quest resolution, cheap to draw. |
| Desktop prompt (§9.1, V13) | VR prompt addition | `PROMPT_VERSION` is unchanged. The VR section is appended only on the VR platform, and VR agent events carry `vrPrompt: "vr-1"` instead. |
| `session_start` (§17.4) | Log `upstreamSha` and `vrVersion` | Logged on every session, desktop included: it is the one intended change to the desktop event shape. |
| Event fields (§11.2) | `input`, `via`, `speaker`, `pairId` | Stored top-level on each event (not in `data`), plus `participantId` in pairs and `vrPrompt` on VR agent events. |
| STOP in `driverNavigator` (§10.3) | Driver runs | Either person may press STOP at any time; Run, edits and jogging stay with the driver. |
| Transcription request (§9.2) | Multipart upload | The client sends the raw audio body (`Content-Type: audio/webm` or `audio/mp4`); the proxy builds the upstream multipart request and chooses the models (`config/llm.voice`). Audio quotas are counted in estimated seconds (`limits.*.audioSeconds`, `demoDailyAudioSeconds`). |
| VR tour (§11.3) | VR version of the tour | `src/xr/tour/` reuses upstream's practice task, snapshot and `endTour()`; the store's `tour.vr` hides the desktop overlay. In the demo it is offered from the wrist menu (Guided tour) and can be skipped; a desktop demo tour carries on in VR from step 1, and leaving VR ends a demo tour. |
| Pair transport without Firebase | — | A BroadcastChannel transport joins two tabs of one browser, for development and E2E tests. |
| Pair study codes (Q9) | Two linked codes | `CODE-A` / `CODE-B` sharing a `pairId` (`pair-CODE`); `redeemCode` records both members in Firestore `vrSessions/{pairId}`. Study pairs meet in a room derived from the pair id, so nobody types a code. |
| Avatar art (V7) | Modeled from the author's reference image | An original floating robot in the reference's style (`reference/`): glossy white egg body, a separate head with a black visor and glowing eyes, paddle arms, Tandem's blue seam and chest light. It is not a copy of the character in the reference. It always turns to face the user; its eyes glance at what it is thinking about. |
| Hand guiding (§7.1) | Grab the tool to lead the arm | Off by default, as on a real cobot: the pendant's Jog screen (and Settings) choose Off, Position only, or Position and rotation. While off, the tool shows no ring and a grab only explains how to turn it on. The VR tour has a step that turns it on. |
| VR tour guidance (§11.3) | VR version of the tour | Each step is read aloud (demo only, like upstream's voice guide; lines in `src/xr/tour/lines.ts`, recorded to `public/voice/vr/` by `npm run voice:record:vr`, otherwise spoken through the speech endpoint) and shows where to look: a pulsing gold frame around the panel or button, a ring around the robot's tool, a bobbing arrow, and edge-of-view chevrons when the target is out of sight. |
| Handheld pendant, bare hands (§6) | Pendant on the off hand, menu on the inside of the wrist | Bare hands: the pendant appears above the off-hand palm when it is turned toward the face, and the menu appears on the back of the raised hand, so nobody keeps a wrist twisted. Controllers are unchanged. |
| VR block editor look (§8.2) | Large block cards | Drawn like desktop Blockly's zelos renderer (`src/xr/ui/blockShapes.ts`): notched blocks, C-shaped loops and ifs, a hat block, the desktop icons, wording and field pills, a toolbox with category swatches, a flyout and a dotted workspace. |
| Permissions before VR (§6) | — | Everything the session needs is asked for on the 2D page, from the Enter VR press (`src/xr/permissions.ts`): audio is unlocked and the microphone is opened and kept, muted between push-to-talk presses, until VR ends. Nothing inside VR calls `getUserMedia`; if the microphone was refused, voice is off with a message. If answering a prompt used up the click, a "Ready for VR" card asks for one more press. Hand tracking is an optional session feature, which the headset asks about inside VR. |
| Task progress (§8.4) | Level picker | The task panel has the desktop top bar's tracker: numbered bubbles (current blue, finished green); demo levels can be tapped to jump. |
| Upstream sync (§17.3) | Optional weekly PR | `.github/workflows/upstream-sync.yml` opens an issue listing new upstream commits; merging stays manual. |
| `SPEC.md` | — | Left untouched to keep the upstream diff small; VR decisions live here. |

---

## 1. Summary

Tandem VR lets a person put on a Meta Quest headset, open the Tandem link in the Quest browser, press **Enter VR**, and stand inside a robot cell. In VR they can hand-guide the arm by grabbing it, use a handheld virtual teach pendant, build programs with blocks on floating panels, run and grade them, and talk to an embodied AI partner by voice. Two people in the same room can share one robot in one session. Study mode works in VR with the same experiment, logging, resume and export pipeline as desktop.

Because Tandem already renders with Three.js (`src/view/Scene3D.ts`) and the sim is headless and deterministic (`src/sim/`), VR is a new **view and input layer** on top of the same `SimCore`, `ProgramRunner`, agent and logger. The fork keeps all of that upstream code as is and adds VR on top, so Tandem's improvements keep flowing into TandemVR.

## 2. Goals and non-goals

### Goals
1. **Research instrument.** VR is a study platform (a condition in `ExperimentDef`) with the same rigor as desktop: deterministic runs, Grade-based task completion, full event logging, resume.
2. **Zero-install sharing.** Anyone with a Quest can try it from a link. No developer mode, no APK, no store listing.
3. **Teaching realism.** Lead-through (grab the tool and drag it) and a handheld pendant feel like working with a real cobot.
4. **Full workflow in VR.** A user can complete a blocks task start to finish without taking the headset off: teach positions, build the program, run, debug a fault, grade, and get AI help.
5. **Pair programming on one robot.** Two co-located people, each in a headset, share one cell, one robot and one program.

### Non-goals (v0.1)
- Mixed reality or passthrough. The cell is fully virtual.
- Native Quest app (APK) or Meta Horizon Store release.
- Remote multi-user voice chat. Pairs are in the same room and talk out loud.
- Desktop and VR users in the same session.
- Any JavaScript editing in VR (see §8.3).
- Head pose, hand pose or gaze logging (see §11).
- Multi-arm (§21) tasks in VR. Single-arm tasks only in v1; multi-arm comes in a later version.
- Code-editor tasks (`editor: 'code'`) in VR. VR experiments use blocks tasks only (§8.3).

## 3. Decisions

| # | Topic | Decision |
|---|---|---|
| V0 | Repository | **Fork of Tandem** named TandemVR, with Tandem as the `upstream` remote. VR code is kept separate from upstream code so merges stay easy (§17). |
| V1 | Platform | **WebXR** `immersive-vr` session in the forked app, served from TandemVR's own GitHub Pages site. The desktop app stays in the fork as the non-headset fallback and for desktop editing. |
| V2 | Target devices | **Quest 3 and 3S only.** These are the supported and tested devices for demos and studies. Other headsets may work but are not tested or supported. |
| V3 | Environment | **Full VR only.** The existing scenes (`content/scenes/*.json`) sit inside a simple virtual room (floor, walls, soft lighting) that matches Tandem's Frutiger Aero look. |
| V4 | Authoring | **Full UI in VR, blocks only.** Floating panels for the pendant, block editor, generated-JS view, chat, task brief and console. Blocks are the way to program in VR. Code-editor tasks are not available in VR (§8.3). |
| V5 | Interaction | **All of** grab-and-hand-guide, virtual handheld pendant, ray pointer, and hand tracking (controllers and bare hands both supported everywhere). |
| V6 | AI partner | **Voice plus text panel plus embodied 3D avatar.** Push-to-talk voice in, spoken replies out, a chat panel shows the full conversation and proposals. A stylized low-poly 3D character stands in the cell and speaks. |
| V7 | Avatar art | **Simple 3D character built for Tandem**, modeled to match a reference image the author makes in Gemini (Nano Banana). The image is a style guide, not an asset that gets converted. |
| V8 | Multi-user | **Two people share one robot**, co-located, both in VR. One session, one program, one sim. |
| V9 | Control rules | **Configurable per experiment**: `driverNavigator` (one driver edits and runs, the navigator points and highlights, swap by button) or `shared` (both can edit, with per-resource locks). |
| V10 | AI with pairs | **One shared AI.** Either person can talk to it, both hear it and see the same conversation. |
| V11 | Peer voice | **None built in.** Pairs are in the same room. |
| V12 | Extra logging | **Interaction method only.** Every logged action gets an `input` field (§11). |
| V13 | Study parity | VR is its own condition dimension (`platform: 'vr'`). Desktop behavior in the fork stays identical to upstream Tandem at the same commit, including prompt text, so desktop and VR data can be compared. Every session logs the upstream Tandem commit it was built from (§17.4). |
| V14 | Backend | **Share Tandem's Firebase project** (`tandem-cobot`), so desktop and VR study data land in one place and use the same export script. TandemVR adds its own origin, endpoints and rules on top (§12). |

## 4. Architecture

```
            ┌────────────── existing ──────────────┐
            │ SimCore · ProgramRunner · scheduler  │
            │ agent graph · logger · store (zustand)│
            └──────────────┬───────────────────────┘
                           │ same store + host APIs
        ┌──────────────────┴──────────────────┐
  Desktop view (unchanged)            VR layer (new, src/xr/)
  Viewport.tsx · Pendant.tsx          XRSession · input · panels
  Blockly · Monaco · ChatPanel        avatar · voice · multiuser
```

- **New folder `src/xr/`** holds all VR code, lazy-loaded when the user presses Enter VR or opens `?vr`. The landing page must not import it (keep the bundle split the same way Blockly/Monaco are kept off the landing page).
- **Upstream files change as little as possible.** Where VR needs to hook into existing code (the renderer, the render loop, the logger, the experiment schema, the landing page), add a small, clearly marked hook in the upstream file and put the logic in `src/xr/`. Mark each hook with a `// TandemVR:` comment so it is easy to find during merges. §17.2 lists the expected hook points.
- **One renderer.** Reuse the `THREE.WebGLRenderer` and scene graph from `Scene3D`. Enable `renderer.xr.enabled = true` and switch to `renderer.setAnimationLoop` when a session starts. `host.frame` keeps being called from the animation loop, so runs advance exactly as they do on desktop.
- **The store is the contract.** VR panels read and write the same zustand store and call the same host methods (`host.grade()`, run controls, teach, etc.) as the desktop UI. No VR-only copies of program, targets or chat state.
- **`src/sim/` is untouched.** No XR, three or timing imports there. Lint rules stay as they are.
- **Desktop fallback.** If `navigator.xr?.isSessionSupported('immersive-vr')` is false, the Enter VR button is hidden. `?vr` on a non-XR browser shows a short message and continues on desktop.

### Proposed files

| Path | Purpose |
|---|---|
| `src/xr/index.ts` | Entry: `startXR()`, session lifecycle, feature detection |
| `src/xr/session.ts` | Request session (`local-floor`, optional `hand-tracking`), reference space, end/resume |
| `src/xr/room.ts` | Virtual room around the cell, lighting, floor grid, comfort vignette |
| `src/xr/locomotion.ts` | Teleport, snap turn, "recenter on cell", height adjust |
| `src/xr/input/` | Unified input: controllers and hands → `pointer`, `grab`, `poke`, `pinch` events with an `input` tag |
| `src/xr/handGuide.ts` | Grab-the-tool lead-through (§7.1) |
| `src/xr/ui/` | Panel system, theme, widgets (button, list, slider, toggle, keyboard) |
| `src/xr/ui/pendantPanel.ts` | Handheld pendant (§7.2) |
| `src/xr/ui/blocksPanel.ts` | VR block editor on steps JSON (§8.2) |
| `src/xr/ui/codePanel.ts` | Read-only code view with light edits (§8.3) |
| `src/xr/ui/chatPanel.ts` | Conversation, proposal cards, accept/reject (§9) |
| `src/xr/ui/taskPanel.ts` | Brief, goals, timer, Grade, console and fault cards |
| `src/xr/avatar/` | 3D avatar model, animation, lip sync, gestures (§9.3) |
| `src/xr/voice/` | Push-to-talk capture, transcription and TTS client (§9.2) |
| `src/xr/multiuser/` | Session join, presence, replication, roles, locks (§10) |
| `src/xr/tour/` | VR version of the required study tour (§12.3) |
| `functions/src/audio.ts` | Transcription and TTS proxy endpoints (§9.2) |

## 5. Entering and leaving VR

- **Enter VR** button in the desktop top bar and on the study code gate, shown only when immersive VR is supported.
- `?vr` in the URL (combinable with `?demo`, `?demo=<task>`, `?code=…`) shows a large Enter VR card as the first screen. Browsers require a user gesture to start a session, so this is a button, not an automatic start.
- On entry the user stands about 1 m in front of the cell table, facing the robot, at floor level (`local-floor`). The cell is scaled 1:1.
- **Exit VR** in the wrist menu and through the system button. On exit, the desktop UI shows the same task, program and chat. Nothing is lost.
- Study sessions started in VR stay VR sessions. If the participant exits, a full-screen "Return to VR" card is shown, and `vr_exit` / `vr_enter` are logged. Resume (SPEC §14.3) re-enters on the same task.

## 6. Spatial layout and comfort

- **Layout (default):** robot and table in front; the **task panel** to the upper left; the **block editor** as a large curved panel to the right at standing reading distance (about 1.2 m); the **chat panel** next to the avatar, who stands on the far side of the table; the **pendant** in the non-dominant hand. Every panel can be grabbed by its title bar and moved, and positions are remembered per viewer (localStorage, in try/catch).
- **Wrist menu** on the non-dominant wrist: Recenter, Panels on/off, Push-to-talk indicator, Settings (dominant hand, height, snap-turn angle), Exit VR.
- **Locomotion:** room-scale walking plus teleport (thumbstick or hand gesture) and snap turn. No smooth locomotion by default.
- **Seated mode** toggle that raises the floor so a seated user reaches the table.
- **Performance budget:** hold 72 fps on Quest 3S (90 fps preferred on Quest 3). Use fixed foveation, cap pixel ratio, reuse materials, keep draw calls low, and render panels to textures that update only when they change. Add an fps meter in dev builds.
- **Comfort:** the camera is never moved by the app except through teleport or recenter. Fade on teleport. No camera shake.

## 7. Teaching in VR

### 7.1 Grab and hand-guide (lead-through)
- When jogging is allowed (not running or grading), the tool flange shows a soft glow ring when a hand or controller comes within about 10 cm.
- **Grab** with the grip button or a hand pinch/fist. While held, the hand pose (with the grab offset captured at grab time) is the TCP target. Each frame, solve IK with `SimCore.solveIK` seeded from the current q (max 30 iterations, same as desktop hand guide in SPEC §9).
- **On IK failure** the robot holds its last valid pose, the ring turns red, and a "ghost" hand shows where the user is pulling. The controller gives a short haptic pulse. Bare hands get the visual only.
- **Constraints:** SCARA arms lock rotation to Z as on desktop. A **rotation lock** toggle on the pendant lets users guide position only (useful for beginners).
- **Collision:** lead-through does not push the arm into fixtures. If the next pose would collide, it is rejected like an IK failure.
- **Teach while holding:** pressing the trigger on the other hand (or the Teach key on the pendant) teaches a new target at the current pose. Voice is reserved for the AI partner and does not teach.
- Logged as the existing `handguide_start` / `handguide_end` events plus `input: 'grab'`.

### 7.2 Virtual teach pendant
- A tablet-sized panel attached to the non-dominant hand (or placed on the table, user's choice). It shows the **same screens** as the desktop pendant (`PendantScreen`: home, task, program, jog, positions, io, log, settings) with the same hardware keys underneath (Run, Pause, Step, Stop, Reset, speed, Grade).
- Pressed by poking with the other hand's finger or by pointing with the ray.
- **Jog** keeps joint and Cartesian modes, Base and Tool frames, and step sizes. Continuous jog while a key is held.
- **Positions** lists targets with Go to, Re-teach, Rename and Delete, plus show/hide frames in the cell.
- The pendant reuses `pendant/screens.tsx` logic where possible. The React DOM is not rendered in XR (§8.1), so the screens are rebuilt as VR panels that call the same store actions.

### 7.3 Pointer
- A ray from each controller (or a pinch ray from each hand) for every panel and for selecting targets and objects in the cell. Pointing at a target frame shows its name. Pointing at an object shows its name and state.

## 8. Programming in VR

### 8.1 Panel system
- WebXR immersive sessions do not show HTML, so Blockly, Monaco and the React panels cannot be reused visually. Panels are built natively in Three.js.
- **Library:** do a short spike in M0 comparing `@pmndrs/uikit` (vanilla build) and `three-mesh-ui`, and pick one. Requirements are flexbox layout, crisp text (MSDF), scrolling lists, rounded glassy panels, and good performance on Quest.
- **Theme:** carry over Tandem's Frutiger Aero style from `src/ui/theme.css` (glossy gradients, soft glass panels, rounded corners, aqua accents). No emojis in UI text (same rule as desktop). Icons come from the existing SVG `ICONS`.
- **Text input:** typing is rare in VR. Short fields (target names, chat fallback) accept either a **small virtual keyboard** or **voice dictation**: a mic button on the field uses push-to-talk and the same transcription endpoint as the AI partner (§9.2), and the result fills the field for the user to confirm. Dictation into a field never goes to the AI. A Bluetooth keyboard paired to the Quest also works where the browser delivers key events. Field dictation is logged with `input: 'voice'`.

### 8.2 VR block editor
- Edits the program as **steps JSON** (`src/blocks/steps.ts`), the same compact format the AI partner already uses. On every change, convert with `stepsToWorkspaceJson` into the shared workspace, so the desktop Blockly view, generated JS, snapshots and logging stay in sync. Validate with `validateSteps` against known targets and signals.
- Layout is a vertical stack of large block cards, matching the Wizard-style vocabulary (SPEC §10.2): Motion, Gripper, I/O, Flow, Data. Nested blocks (Repeat, If) indent their children.
- **Palette** on the left edge of the panel by category. **Add** by grabbing a block from the palette and dropping it into the stack (a drop indicator shows where it lands), or by pointing at a gap and choosing from a menu.
- **Edit fields** with dropdowns (targets fed from Positions, inputs and outputs from the scene), steppers for numbers, and the keyboard only for free text. "Teach here" on a target dropdown teaches and selects a new target in one step, as on desktop.
- **Move, duplicate, delete** by grabbing a block, plus a trash zone. Undo and redo buttons.
- **Run highlighting:** the running block glows, and a fault highlights the block and opens its fault card, exactly mapped from the existing `__hl(id)` mechanism.
- Any program the desktop editor can make must round-trip through the VR editor unchanged. Add a unit test that converts every reference blocks solution and starter in both directions.

### 8.3 Code view
- A read-only JS view with syntax coloring, line numbers and run/fault highlighting, showing the JS generated from the blocks (the desktop "JS preview"). It cannot be edited.
- **Code-editor tasks are not available in VR.** Studio and the experiment zod schema reject a `platform: 'vr'` condition whose task sequence includes an `editor: 'code'` task. In VR demo mode, code tasks are hidden from the task picker.

### 8.4 Run, grade, faults
- Run controls live on the pendant keys and on the task panel. Grade behaves exactly as SPEC §22 (resets the cell, runs live, locks editing, cancellable).
- Fault cards float above the task panel with the code, plain-language explanation, "Highlight block" and "Ask AI partner about this", which sends the fault to the agent as a spoken-and-text message.

## 9. AI partner in VR

### 9.1 Behavior
- Same agent (`src/agent/`), same tools, same modes (`off` / `qa` / `suggest`) and `features` as the experiment condition sets. The VR client does not change what the agent can do.
- A VR-specific addition to the system prompt says replies are spoken aloud, so they should be short, conversational, and avoid code blocks in the spoken part. It is added **only** when `platform === 'vr'`, so desktop prompt text is unchanged. Bump `PROMPT_VERSION` per the existing rule and log it.
- Proposals (`propose_patch`) appear as cards in the chat panel and as ghost blocks in the VR block editor, with Accept and Reject. The avatar says a one-line summary ("I'd add a wait before the gripper closes. Want to look?").

### 9.2 Voice
- **Push-to-talk**, not always listening: hold the A/X button, or pinch-and-hold the mic button on the chat panel or wrist. A mic indicator and live level meter show while held.
- **Speech to text** goes through a new Firebase function endpoint, `POST /v1/audio/transcriptions`, next to `llmProxy`, with the same auth headers, quotas and kill switch. Audio is recorded with `MediaRecorder` in the browser and never sent anywhere else. The transcript appears in the chat panel as the user's message (editable before sending is optional, off by default).
- **Text to speech** through `POST /v1/audio/speech` on the same function. Replies are spoken sentence by sentence as tokens stream, so the avatar starts talking quickly. One voice for the avatar, chosen in config.
- The provider is **OpenAI's audio endpoints** through the existing proxy, which already holds the OpenAI key. Keep the provider behind the function so it can change later.
- Mute toggle for spoken replies (text still shows). Captions under the avatar for the current sentence.
- The existing scripted demo voice guide (`src/voice/`) stays demo-only and must not overlap with the agent's speech. If both would play, the agent wins and the guide line is skipped.

### 9.3 Embodied avatar
- **Model:** a stylized, low-poly, friendly 3D character built in Three.js from simple shapes (or authored as a small `.glb`), matching the reference image the author will save to `public/avatar/reference.png`. Target under 10k triangles, one or two materials, Frutiger Aero palette. It must not resemble any known character.
- **Placement:** stands on the far side of the cell table, facing the user, at a comfortable distance. In pair sessions it faces whoever spoke last.
- **States and animation:** idle (gentle breathing/bob, blinking), listening (leans in while push-to-talk is held), thinking (looks at the robot while the agent runs tools; tool status pills float beside it), talking (mouth/jaw driven by TTS audio amplitude through a WebAudio `AnalyserNode`), happy (task graded as passed), concerned (fault).
- **Look-at:** head turns toward the speaker's headset, and toward the robot when it talks about the cell.
- **Pointing (optional, default off):** a visual-only `point_at` tool lets the avatar gesture at a named target or object. It does not change sim state or the program. Because it adds a tool, it is a per-condition feature flag (`features.point`) and off in study conditions unless the experiment enables it. On by default in demo mode.
- Mode `off` hides the avatar, chat panel and voice entirely.

## 10. Multi-user (one shared robot)

### 10.1 Joining
- The first person creates a session from the wrist menu (demo) or the experiment assigns a pair (study). A short **room code** (4–6 characters) is shown to the host. The second person enters it on the Enter VR card or the wrist menu.
- Study pairs: each participant has their own code, and the experiment links the two codes into one pair session (a `pairs` list in the experiment, generated together by Studio and `gen-codes.ts`). Either participant can enter VR first; the session starts when both have joined. Both participants are logged under the pair id with their own participant ids.
- Each person sees the other as a simple presence avatar (head and two hands, with a name tag and a color), distinct from the AI avatar.

### 10.2 Authority and replication
- **Host-authoritative.** The host's client runs the live `SimCore`, `ProgramRunner` and the AI agent. The guest sends **intents** (edit block, jog, grab pose, run, grade, chat message, accept proposal) and renders the state it receives.
- **Transport:** Firebase **Realtime Database** for the live channel (presence, poses, intents, sim frames), because it suits frequent small updates better than Firestore. The session document and logging stay in Firestore. Add RTDB rules so only the two session members can read and write the session path.
- **What is replicated:** the workspace (steps JSON and targets) on every change; robot joint angles and object poses at about 20 Hz while anything moves, plus a full snapshot on run end, grade end and reset; presence poses at about 15 Hz; chat messages and proposals as they happen.
- **Determinism is unchanged.** Only the host's sim is authoritative. Runs and grades are still deterministic on the host, and their traces are what gets logged.
- **Host leaves:** the session pauses, shows "Waiting for partner", and the guest can take over as host from the last snapshot. Resume uses the existing checkpoint.

### 10.3 Roles (`multiUser.control` in the experiment)
- **`driverNavigator`:** only the driver can edit blocks, jog, hand-guide, run and grade. The navigator can point (a colored laser visible to both), place temporary highlight markers on blocks or in the cell, and talk to the AI. A **Swap roles** button needs both people to confirm. Optional auto-swap every N minutes, configured per experiment.
- **`shared`:** both can do everything. Locks prevent conflicts: grabbing the tool locks lead-through and jog for the other person; editing a block locks that block; run and grade lock editing for both (as on desktop). Lock owners are shown with their color.
- The AI partner is shared in both modes. Messages are labeled with who said them.

## 11. Study mode and logging

### 11.1 Experiment changes

```ts
interface ExperimentDef {
  // ...existing fields (SPEC §11.4)
  conditions: Record<string, {
    // ...existing
    platform?: 'desktop' | 'vr';                      // default 'desktop'
    voice?: boolean;                                   // VR only; push-to-talk and spoken replies (default true when agent is on)
    avatar?: boolean;                                  // VR only; embodied avatar visible (default true when agent is on)
    multiUser?: { control: 'driverNavigator' | 'shared'; autoSwapMinutes?: number };
  }>;
  pairs?: boolean;                                     // codes are generated and linked in pairs (§10.1)
}
```

- `voice` and `avatar` are independent toggles, so a VR condition can match a desktop condition as closely as possible (AI as a text panel only) when the study needs the platform to be the only difference. With both off, the AI partner in VR is just the floating chat panel, and the user types with the virtual keyboard or dictates with the field mic.
- `features.point` (avatar pointing) is a per-condition feature flag like the existing `visuals`, `plans` and `preview`.

- Validated with zod in `src/content/index.ts` and editable in Studio. A `platform: 'vr'` condition on a non-XR browser shows "This study session needs a VR headset" instead of starting.

### 11.2 New and changed events
- **Every existing action event gets an `input` field** when it comes from VR: `'grab' | 'pendant' | 'pointer' | 'poke' | 'voice' | 'keyboard'`. Desktop events are unchanged (no field). This is the only extra behavioral data collected, per V12.
- New session events: `vr_enter`, `vr_exit`, `vr_recenter`, `pair_join`, `pair_leave`, `role_swap`, `host_change`.
- Agent events gain `via: 'voice' | 'text'` and, in pair sessions, `speaker` (participant id). Transcription results are logged as `agent_user_msg` text. Raw audio is **never** stored or logged.
- In pair sessions, every event carries `pairId` and the acting participant's id.
- Export (`scripts/export-logs.ts`) adds `input`, `via`, `speaker` and `pairId` columns and a `pairs.csv`.

### 11.3 Tour
- The required study tour (SPEC, `src/tour/`) gets a VR version with the same steps and the same planned failed grade: look around, grab the tool, teach a position, add two blocks, Run, Grade (fail), fix, Grade (pass), and (if the AI is on) one push-to-talk question. Steps target VR panel ids the way desktop steps target `data-tour` attributes.

## 12. Backend changes

- TandemVR shares Tandem's Firebase project (V14). Add the TandemVR Pages origin (for example `https://<owner>.github.io`, if different from Tandem's) to `ALLOWED_ORIGINS` and redeploy functions. If both repos are under the same GitHub account or org, the origin is already allowed, because origins do not include the repo path.
- Functions and rules are deployed from **one place only**, to avoid the two repos overwriting each other's deploys. Default: TandemVR's `functions/` and `firestore.rules` are a superset of Tandem's (upstream code plus the VR additions below), so deploy from TandemVR once VR backend work starts, and stop deploying functions from Tandem. Write this down in both READMEs. Tandem keeps serving desktop studies from its own site against the same backend, so any change to Tandem's `functions/` or rules must be merged into TandemVR and deployed from there.
- `functions/src/audio.ts`: transcription and speech endpoints behind the same auth, origin check, per-mode daily limits and kill switch as `llmProxy`. New `config/llm` fields: `voice.enabled`, `voice.ttsVoice`, `limits.*.audioSeconds`.
- RTDB enabled in the Firebase project with rules for `/vrSessions/{sessionId}`.
- Firestore: `vrSessions` collection for session metadata and pair links; rules updated and covered by `npm run test:functions`.

## 13. Testing

- **Unit (Vitest):** steps ↔ workspace round-trip for every blocks solution and starter; input-tag plumbing; replication reducer (applying a stream of intents on a headless host reproduces the same `RunTrace` as a solo run); role and lock rules.
- **E2E (Playwright):** use Meta's Immersive Web Emulation Runtime (IWER) to fake an XR device in headless Chromium. Flows: enter VR, grab-and-teach, build a program in the VR block editor, Run, Grade pass; push-to-talk with the mock LLM and a mocked audio endpoint; a two-client pair session with both roles; study session in VR from code to post-survey redirect.
- **Mock services:** extend `npm run mock-llm` with fake `/v1/audio/transcriptions` (returns a scripted transcript) and `/v1/audio/speech` (returns a short tone), so E2E needs no keys.
- **Manual on device:** a checklist run on Quest 3 and Quest 3S before any study: fps in each scene, hand tracking for every interaction, comfort, voice latency, pair session over campus Wi-Fi.

## 14. Milestones

| M | Deliverable | Done when |
|---|---|---|
| M0 | Fork setup and spike | Fork created, `upstream` remote added, Pages deploys from TandemVR, CI green; README and CLAUDE.md updated (§17.1); existing scene renders in VR on Quest 3 at target fps; panel library chosen; IWER test harness running |
| M1 | Room and navigation | Room, teleport, snap turn, recenter, seated mode, wrist menu |
| M2 | Pointer and pendant | Ray and poke input for controllers and hands; full VR pendant with jog, positions, run keys, Grade |
| M3 | Hand-guide | Grab lead-through with IK failure feedback, rotation lock, teach |
| M4 | VR programming | Block editor on steps JSON, code view, task panel, fault cards; round-trip tests pass |
| M5 | AI partner | Chat panel and proposals, voice endpoints, push-to-talk, TTS, avatar with lip sync and states |
| M6 | Study mode | Experiment fields, Studio support, input logging, VR tour, resume, export columns |
| M7 | Multi-user | Room codes, presence, host-authoritative replication, both role modes, shared AI, pair logging |
| M8 | Polish and acceptance | Performance pass, accessibility pass, §15 checks pass on device |

Build in this order. Each milestone ends with lint, typecheck, unit and E2E tests passing, and with `SPEC.md` §0 updated if anything in the desktop app changed.

## 15. Acceptance check

1. On a Quest 3, open the deployed link, press Enter VR, and complete the first demo blocks task using only VR (teach by hand-guide, build with blocks, Grade pass) without removing the headset.
2. Do the same with bare hands only (controllers off).
3. Ask the AI partner a question by voice; the avatar answers aloud within about 3 seconds of release, and the text appears in the chat panel. Accept a proposal from the VR block editor.
4. Two Quests join one session by room code. In `driverNavigator`, the navigator cannot edit and can point; after a swap, the roles reverse. In `shared`, locks prevent simultaneous grabs.
5. A VR study session from `?code=TEST-VR-SUGGEST-1` (add VR test codes alongside the existing ones) runs the VR tour, logs events with `input` fields to IndexedDB, survives a headset sleep and resume, and redirects to the post-survey.
6. Export shows `input`, `via`, `speaker` and `pairId` columns with no `seq` gaps.
7. Desktop study conditions produce the same prompt text and event shapes as before (snapshot test).
8. Holds at least 72 fps in every single-arm scene on Quest 3S.
9. A test merge of the latest `upstream/main` goes through with conflicts only in `// TandemVR:` hook lines, and the full test suite passes afterwards.
10. Exported session rows show `upstreamSha` and `vrVersion`.

## 16. Decisions log (confirmed by the author)

| # | Question | Decision |
|---|---|---|
| Q1 | Headsets | Quest 3 and 3S only |
| Q2 | Multi-arm tasks in VR | Later version; single-arm only in v1 |
| Q3 | Code-editor tasks in VR | Not available; VR experiments use blocks tasks only |
| Q4 | Short text input | Small virtual keyboard and voice dictation |
| Q5 | Voice provider | OpenAI audio endpoints through the existing Firebase proxy |
| Q6 | Voice "teach" command | No; voice is for the AI partner (and field dictation) only |
| Q7 | Avatar pointing | Optional feature flag; on in demo, off in studies unless enabled |
| Q8 | Comparability | `voice` and `avatar` are per-condition toggles |
| Q9 | Pair study codes | Two linked codes, one per participant |
| Q10 | Firebase project | Shared with Tandem (`tandem-cobot`) |
| Q11 | Where functions deploy from | TandemVR only |
| Q12 | Where desktop studies run | Tandem's site; comparisons pin both sites to the same Tandem commit (§17.4) |

## 17. Working as a fork of Tandem

### 17.1 Setup (M0)
1. Fork `riseatlsu/Tandem` on GitHub as **TandemVR** (keep it under the same org if possible, which also means the Pages origin is already allowed by the backend).
2. Clone TandemVR and add the original as a remote: `git remote add upstream https://github.com/riseatlsu/Tandem.git`.
3. Under Settings → Pages, set the source to GitHub Actions, and copy the repository variables from Tandem (SPEC §16 / README "Deploying"). Set `VITE_BASE=/TandemVR/` in the build.
4. Update `README.md` with a short TandemVR intro at the top that links back to Tandem, and add this to `CLAUDE.md`:
   > This repo is TandemVR, a fork of Tandem. Read `SPEC-VR.md` before changing anything. Keep VR code in `src/xr/` and keep changes to upstream files to small hooks marked `// TandemVR:`. Never "fix" or refactor upstream code in this repo; make that change in Tandem and merge it in.
5. Rename user-facing strings where VR is the subject (page title, landing hero), but keep internal names (`tandem`, `useApp`, store keys) unchanged so merges stay clean.

### 17.2 Keeping the diff small
- **All new code** goes in `src/xr/`, `functions/src/audio.ts`, `tests/unit/xr/`, `tests/e2e/xr/`, `content/experiments/vr-*.json` and `public/avatar/`.
- **Expected hook points in upstream files** (keep each to a few lines, marked `// TandemVR:`):
  - `src/view/Scene3D.ts`: expose the renderer and scene, and let XR take over the animation loop.
  - `src/simHost.ts`: no logic change; `host.frame` must be callable from the XR loop.
  - `src/content/index.ts`: extend the experiment zod schema with the optional VR fields (§11.1).
  - `src/study/logger.ts` / `events.ts`: add the optional `input`, `via`, `speaker`, `pairId` fields and the new event types.
  - `src/main.tsx` and the top bar: route `?vr` and show the Enter VR button.
  - `src/agent/prompts/`: the VR prompt addition, applied only when `platform === 'vr'`.
  - `functions/src/index.ts`, `firestore.rules`, `database.rules.json`, `firebase.json`: register the audio endpoints and RTDB rules.
  - `scripts/export-logs.ts`: the new columns.
  - `src/studio/`: VR fields in the experiment editor.
- **Never** reformat, rename or reorganize upstream files in TandemVR. If upstream code needs a real change (a bug fix, a new extension point that would help VR), make it in Tandem first, then merge.
- **Generic extension points go upstream.** If a hook would be harmless in Tandem (for example, an `onFrame` callback list in `Scene3D`, or optional extra fields in the event schema), add it to Tandem itself. That shrinks the fork's diff over time.

### 17.3 Syncing from upstream
- Merge, don't rebase, so history stays readable and published commits are never rewritten: `git fetch upstream && git merge upstream/main`.
- Sync at least **before every study** and whenever Tandem gets a fix or a new task. Run the full suite (`npm run lint && npm run typecheck && npm test && npm run test:functions && npm run test:e2e`) after every merge.
- If upstream changes the robot API, the steps format or the experiment schema, check the VR block editor round-trip tests and the VR schema fields first, since those are the most likely to break.
- Optional: a weekly GitHub Action that opens a PR when `upstream/main` has new commits, so drift is visible.

### 17.4 Version stamping for research
- At build time, write two values into the bundle: `upstreamSha` (the most recent Tandem commit merged in, from `git merge-base HEAD upstream/main`) and `vrVersion` (TandemVR's own commit). Log both in `session_start` and include them in `sessions.csv`. The Pages workflow must check out with full history and fetch `upstream` for `merge-base` to work. `database.rules.json` is a new file the fork adds for RTDB.
- **Desktop studies stay on Tandem's site, and VR studies run on TandemVR's site.** For a study that compares desktop and VR, both sites must be built from the same Tandem code. Before the study, merge Tandem's deployed commit into TandemVR, confirm TandemVR's `upstreamSha` equals the commit Tandem logs for its sessions (Tandem already logs it as `appVersion` in `session_start`, from `VITE_APP_VERSION`), and freeze both deploys until data collection ends. The export flags any session whose SHA differs from the experiment's expected value.
- Add an optional `expectedUpstreamSha` to comparison experiments. If a session's build does not match, show a "This study link is out of date" notice instead of starting.
