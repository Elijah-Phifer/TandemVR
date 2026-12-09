# TandemVR

**Tandem in virtual reality.** TandemVR is a fork of [Tandem](https://github.com/riseatlsu/Tandem) that adds a WebXR `immersive-vr` mode for Meta Quest 3 and 3S: stand next to the robot cell, teach positions by grabbing the tool, build block programs on floating panels, talk to the AI partner (push-to-talk, spoken replies, a 3D character), and share one robot with a second person. Everything below about Tandem still applies; the desktop app is unchanged and remains the fallback without a headset. The VR design is in [`SPEC-VR.md`](SPEC-VR.md).

- **Try it:** open the site in the Quest browser and press **Enter VR** (or add `?vr` to the link). Study links for VR conditions show the Enter VR card after the code is redeemed. Test codes without Firebase: `TEST-VR-SUGGEST-1`, `TEST-VR-QA-1`, `TEST-VR-OFF-1`, and pair codes `TEST-VRPAIR-SHARED-1-A` / `-B` (or `DN` for driver/navigator).
- **Pairs:** in the wrist menu, open *Pair session* and choose *Create a session* to get a room code; the partner chooses *Join with a room code* and types it. Pair sessions use the Firebase Realtime Database when `VITE_FIREBASE_DATABASE_URL` is set, otherwise two tabs of the same browser.
- **Develop without a headset:** `?demo&iwer` (dev and E2E builds) installs an emulated Quest 3 ([IWER](https://github.com/meta-quest/immersive-web-emulator)); `npx playwright test tests/e2e/xr` drives it.

---

# Tandem

**Program cobots, together.** Tandem is a browser-based simulator for programming collaborative robot arms, with an AI programming partner built in. It's also a research instrument: study mode records how people program, with and without AI help.

- **Two ways to program, one robot API.** Use Wizard-style blocks for beginners, or JavaScript in a full editor. Both compile to the same `robot.moveJ/moveL`, `gripper`, `io` and `offset` API.
- **Realistic teaching workflow.** Jog in joint or Cartesian space, hand-guide the tool with a 3D gizmo, and teach named targets.
- **Four arms:** a GoFa-class cobot, a UR-class cobot, a KUKA KR5 and an Epson T6 SCARA. The KR5 and T6 meshes come from [UAIbotJS](https://github.com/UAIbot/UAIbotJS) (MIT).
- **Three cells:** a conveyor assembly cell, a sorting and palletizing line, and a kitchen and lab bench (with pouring).
- **Protective stops.** Every move is checked before execution for unreachable targets, joint limits, singularities and collisions, and the offending line or block is highlighted.
- **AI partner.** A LangGraph.js ReAct agent runs in the browser. It reads your program, the simulator state and the last run, dry-runs candidate programs in a hidden copy of the cell, and proposes changes that you accept or reject.
- **Deterministic and safe.** Simulated time only advances while a command runs. User code runs in a Web Worker with no network access.

See **[SPEC.md](SPEC.md)** for the full design.

## Quick start

```bash
npm install
npm run mock-llm                                        # terminal 1: scripted AI partner (no API key needed)
echo 'VITE_LLM_PROXY_URL=http://localhost:8787' > .env.development.local
VITE_BASE=/ npm run dev                                 # terminal 2: http://localhost:5173
```

- **Demo mode:** open `/`.
- **Study mode without Firebase:** open `/?code=TEST-SUGGEST-1`. `TEST-QA-1` and `TEST-OFF-1` also work, and logs are kept in IndexedDB.
- **Music:** demo mode plays a built-in generated ambient track. To use a real track, save a royalty-free file (CC0 is safest) as `public/music/theme.mp3` or `.ogg` and it will loop instead. Keep the track's license notice next to it.

| Command | What it does |
|---|---|
| `npm test` | Unit tests: kinematics parity with UAIbot, IK round-trips, planner faults, every task's reference solution, determinism |
| `npx vitest run tests/unit/tasks.test.ts -t kitchen` | A single test |
| `npm run test:e2e` | Playwright end-to-end tests: production build plus the mock LLM |
| `npm run test:functions` | Cloud Functions and Firestore rules against the Firebase emulators (needs Java) |
| `npm run lint && npm run typecheck` | Static checks |
| `npm run build` | Static site in `dist/` (`VITE_BASE` sets the Pages sub-path) |

## Creating content (Tandem Studio)

Run `VITE_BASE=/ npm run dev` and open `http://localhost:5173/?editor`. Studio saves straight into `content/` and `tests/fixtures/solutions/`. Commit and push to publish. The deployed site has no editor.

- **Environments:** tables, bins, conveyors, parts, zones, sensors and named positions, in a live 3D preview.
- **Tasks:** brief, goals and starter program, plus whether (and where) the task appears in the demo. A reference solution must pass before you can save.
- **Experiments:** conditions, AI mode, model and features, and task order. Then generate codes as below.
- **Robots & models:** put `.glb`/`.gltf`/`.obj`/`.stl`/`.dae` files (or a robot's URDF folder) anywhere in `public/models/`. Then preview them, import a URDF, or build an arm from per-link meshes or one GLB with named parts. Models are visual only; collisions use simple shapes.

Examples are in `public/models/examples/`: the "Tandem Mini 6" URDF arm, plus the `example-custom-cell` environment and the `example-custom-models` task, which isn't listed in the demo (open it with `/?demo=example-custom-models`).

## Deploying

**Frontend: GitHub Pages**

1. Under **Settings → Pages**, set the source to **GitHub Actions**.
2. Add repository variables `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_LLM_PROXY_URL`, `VITE_FUNCTIONS_URL`, `VITE_DEMO_MODELS` and `ALLOWED_ORIGINS` (e.g. `https://<you>.github.io`).
3. Every push to `main` builds and deploys the site. Functions are deployed by hand (see below) unless you opt in to CI deploys: set the repository variable `DEPLOY_FUNCTIONS=true` and add the secrets `FIREBASE_SERVICE_ACCOUNT` (JSON key) and `IP_SALT`.

**Backend: Firebase** (Blaze plan, needed for Functions and Secret Manager)

1. Create a project. Enable **Anonymous** sign-in and **Firestore**.
2. Store your key server-side: `firebase functions:secrets:set OPENAI_API_KEY`. It never reaches the browser.
3. Optionally create the `config/llm` document to tune limits. The defaults are in `functions/src/config.ts`:
   - `enabled` (the kill switch)
   - `demoModels`
   - `limits.demo` and `limits.study` (requests and tokens per day)
   - `demoDailyTokenBudget`
   - `maxOutputTokens`
4. Deploy `functions` and `firestore.rules` by hand: put `ALLOWED_ORIGINS` (e.g. `https://<you>.github.io,http://localhost:5173`) and `IP_SALT` in `functions/.env.<project-id>` (gitignored), then run `firebase deploy --only functions,firestore:rules --project <project-id>`. Redeploy whenever `functions/` or `firestore.rules` changes, or the site moves to a new address.

**Running a study**

1. Download a service-account key once: Firebase console > Project settings > Service accounts > Generate new private key. Save it in `keys/` (gitignored, never served) or add it from Studio.
2. Run `VITE_BASE=/ npm run dev`, open `localhost:5173/?editor` > Experiments > your experiment > **Participant codes**, choose how many per condition and click Generate. You get each code with its link, a Copy all links button and a CSV (also saved to `exports/codes/`). **Show issued codes** shows which have been started.

The same from the terminal:

```bash
npx tsx scripts/gen-codes.ts --experiment pilot --per-condition 20 > codes.csv   # uses the key in keys/; codes*.csv is gitignored
npx tsx scripts/export-logs.ts --experiment pilot --project tandem-cobot --out exports/pilot
```

Participants open `https://<you>.github.io/<repo>/?code=XXXX-XXXX`. Experiments live in `content/experiments/*.json` and define the conditions (AI off / Q&A / suggest, a locked model), the task order with Latin-square counterbalancing, and the post-survey redirect.

## Credits

The KUKA KR5 and Epson T6 models and kinematics come from UAIbotJS © 2023 UAIbot, MIT License (`public/models/uaibot/LICENSE.md`). The cobot arms are original, generic models; they aren't affiliated with or endorsed by any robot manufacturer.
