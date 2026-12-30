# Labbench

https://github.com/user-attachments/assets/b0d1e0b1-3c0a-4df6-85b1-7456f547f28f

**Campus demo · 1:14** — Skip to 0:35 for Labbench. Watch a student fix a failing solution, review faculty feedback at 0:52 and see a coordinator schedule practice at 1:00.

[Open Labbench](https://jntuh-labbench.vercel.app) · [Phone and desktop walkthrough](docs/walkthrough.md) · [Lecturer brief](output/pdf/JNTUH-CSE-pilot.pdf) · [Download MP4](output/video/JNTUH-CSE-demo.mp4?raw=true)

A programming lab for the JNTUH second-year CSE pilot. Students solve assignments and read feedback. Faculty publish coursework and review submitted or in-progress work. Coordinators can switch sections when posting and monitoring assignments.

## Run the demonstration

Use Node 22.12 or newer and run the following in this directory.

```sh
npm ci
npm run dev
```

Open [Labbench](http://localhost:5182/). The default demo uses synthetic records and stores changes in the current browser when no MongoDB URI is configured. For a Mongo-backed demonstration, set `LAB_MODE=demo`, `MONGODB_URI` and a dedicated `LAB_DB` in an ignored `.env.local` before starting Vite. Keep live student records and assessment material off the public demo.

1. **Student** opens Balanced brackets. Run the starter code to see the first failing case. Edit the solution in CodeMirror and run again with Ctrl or Cmd + Enter. Press Escape, then Tab to move focus out of the editor. Submit locks the solution after judging.
2. **Faculty** opens the same browser's Demo menu and switches roles. In Monitor, open Ananya Reddy to inspect the latest draft, run history and events. Send feedback and return to the student view to reply.
3. **Coordinator** opens Problems, selects Import and loads the JavaScript pack. Review the [six CS306PC practice problems](examples/README.md), import once, then open a problem and assign it. Daily practice rotates through the selected problems at midnight IST.
4. **Exam** entry displays the logging policy before the attempt. Campus exams also require the university's Safe Exam Browser configuration. In the demo, submit the attempt before switching roles. Exam comments open after the deadline.

Regular labs record code, runs, paste actions and large edits. Exams additionally record focus and tab changes, changes to fullscreen mode, selections, shortcuts and clipboard attempts. This app does not inspect other applications or collect clipboard text as telemetry. These signals need human review and cannot prove AI use. An exam requires supervised devices and a tested university policy.

## Verify

```sh
npm test
npm run build
npm run preview -- --port 5192
```

In another terminal, run the browser checks against that **demo** server. The tests use installed Chrome or a Playwright Chromium installation. If needed, install the latter with `npx playwright install chromium`.

```sh
LAB_URL=http://localhost:5192 npm run e2e
```

The checks cover desktop and phone layouts, execution, locked submissions, grading, comments, exam entry, role changes, import and daily rotation. Set `SHOTS` to a temporary directory to capture screenshots. Browser tests use fresh profiles and only synthetic data.

## Hosting

Vercel uses this directory as the project root and the Node API at `/api`. The cloud demo runs JavaScript in a disposable QuickJS worker and treats scores as unverified. Set no university credentials on Vercel.

The university deployment uses the [Node adapter](serve.mjs), private MongoDB and an isolated Judge0 runner. After building, `npm start` uses the explicit mode and credentials in the process environment. See the [server X installation guide](deploy/README.md). See [operations and enrollment](server/README.md) for configuration, JavaScript, C and Python runtimes, hidden tests, retention and deployment checks.

## Local MongoDB

For a local demonstration with sample data, run a dedicated MongoDB instance on loopback. From a fresh checkout run the following in one terminal.

```sh
mkdir -p tmp/db
mongod --bind_ip 127.0.0.1 --port 27129 --dbpath "$PWD/tmp/db"
```

In a second terminal, copy `.env.example` to `.env.local` if you have no existing configuration, then run `npm run dev`. Omit the MongoDB settings to use browser storage. Keep credentials and university data off Vercel and GitHub.

## Production build and local checks

The following commands use disposable MongoDB test collections and run the built app in demo mode.

```sh
npm ci
LAB_TEST_MONGO=mongodb://127.0.0.1:27129 npm test
npm run build
LAB_MODE=demo npm start
```

From a second terminal with Chrome installed, run `LAB_URL=http://127.0.0.1:8182 npm run e2e`. For a sample-only Vercel deployment, use this repository root. The [private deployment guide](deploy/README.md) covers server X.
