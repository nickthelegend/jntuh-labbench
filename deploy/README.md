# Installing Labbench on server X

X is the future university host. These examples assume Linux with systemd, nginx, Node 24 and a private MongoDB instance. Campus IT still needs to select the host, DNS name, TLS certificates and backup target. No campus deployment has been performed.

Serve the frontend and API on the same university HTTPS origin. Keep campus data and code entered by students off Vercel. The Node adapter listens on loopback and serves the built frontend and API. Keep MongoDB on loopback or an approved internal network, require authentication and use a database account scoped to the term. Protect network traffic, disks, logs and backups. Agree on retention and corrections with the institution. Rehearse restoration to a separate instance before accepting real records.

## Install

Use a reviewed checkout of this repository. Run these commands from the repository root on a build machine matching X. Use a disposable MongoDB instance for the integration tests.

```sh
npm ci
LAB_TEST_MONGO=mongodb://127.0.0.1:27017 npm test
npm run build
npm prune --omit=dev
```

Deploy the resulting tree, including `dist/`, production dependencies and `serve.mjs`, directly to `/srv/jntuh-campus/lab`. Keep private inputs and credentials outside the tree. Create an unprivileged user `jntuh-lab` with read-only access to the release. Restrict network access so students cannot contact the judge or database directly.

1. Copy [lab.env.example](lab.env.example) to `/etc/jntuh-campus/lab.env` with root ownership and mode `0600`. Replace placeholders, set `LAB_MODE=campus` and use the exact HTTPS origin without a trailing slash for `LAB_ORIGIN`. Configure the isolated judge and the exam settings below before grading.
2. Prepare a [private enrolment file](../server/README.md) with fictional accounts first. Faculty have one section and coordinators manage all seven. Provision staff only for their approved scope. In a restricted operator session, run the following from the release root.

```sh
node --env-file=/etc/jntuh-campus/lab.env server/enroll.js < /run/secrets/lab.json
```

3. Check the Node executable path and install `jntuh-lab.service` under `/etc/systemd/system`. Reload systemd. Adapt [nginx.conf.example](nginx.conf.example) to the campus host, certificates, allowed network and expected traffic behind shared NAT. Preserve both SEB request headers and the exact URL, including the query string. Test nginx before reloading it.
4. Start `jntuh-lab.service`. Confirm that sign-in is required, role switching is absent and accounts see only authorised work. Rehearse import, assignment posting, submission, feedback and exam interruption. Test the expected concurrent cohort before expanding.
5. Monitor service failures, runner health and disk growth. Keep the previous build for rollback and preserve the campus database.

## Exam workstations

1. Install [Safe Exam Browser](https://safeexambrowser.org/download_en.html) on the managed lab image, with an accessible alternative for students who need one. Use a patched, isolated private Judge0 deployment on a separate execution host. Confirm network isolation even if the judge setting is misconfigured. Never run submissions directly on X.
2. Generate a draft with `python3 deploy/prepare-seb.py https://lab.campus.internal /private/draft.seb` using the actual LAB_ORIGIN. This unsigned, unencrypted property list is input for campus IT. Review and re-save it in the SEB Config Tool. Do not distribute the draft.
3. Review kiosk mode, the campus URL allowlist, background service, accessibility tools, clipboard, prohibited applications and supervisor exit procedure. Prompt students to close conflicting apps and save their work before starting. Avoid silent forced termination. Use installed OS controls for restricted processes. Labbench does not collect an inventory of personal applications. [Windows configuration guide](https://safeexambrowser.org/windows/win_usermanual_en.html)
4. Set separate administrator and supervisor exit passwords. Enable the browser and configuration request headers. Encrypt and save the final exam profile and copy its [Config Key](https://www.safeexambrowser.org/developer/seb-config-key.html) into the lab service environment. Optionally supply each approved build's Browser Exam Key. Restart the lab service after changes. Distribute only the approved profile through a campus channel.
5. Test that a normal browser cannot start or submit a live exam and the managed browser can, including after an interruption. Test expiry, server-side hidden cases, approved accommodations, supervised exit and a manual fallback for network failure. Preserve the exact HTTPS host and API path through proxies. Rehearse with the actual devices before grading.

Browser activity is visible to students and subject to human review. Tab and focus signals can be missing or caused by accessibility tools. Review the code, test history and student explanation. The software does not classify AI authorship or issue misconduct verdicts.
