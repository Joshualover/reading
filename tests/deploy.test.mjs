import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Docker deployment artifacts exist, ignore local data/, expose 0.0.0.0:3210, and configure /api/health", async () => {
  const dockerignore = await fs.readFile(path.join(projectRoot, ".dockerignore"), "utf8");
  assert.match(dockerignore, /^data\/?$/m);
  assert.match(dockerignore, /^\.git\/?$/m);

  const dockerfile = await fs.readFile(path.join(projectRoot, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^FROM node:22-alpine/m);
  assert.match(dockerfile, /HOST=0\.0\.0\.0/);
  assert.match(dockerfile, /EXPOSE 3210/);
  assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/api\/health/);

  const compose = await fs.readFile(path.join(projectRoot, "docker-compose.yml"), "utf8");
  assert.match(compose, /3210:3210/);
  assert.match(compose, /\.\/data:\/app\/data/);
  assert.match(compose, /TZ=Asia\/Shanghai/);
  assert.match(compose, /restart:\s*unless-stopped/);
  assert.match(compose, /ACCESS_PASSCODE/);

  const readme = await fs.readFile(path.join(projectRoot, "README.md"), "utf8");
  assert.match(readme, /192\.168\.70\.134:3210/);
  assert.match(readme, /docker compose up -d --build/);
});

test("frontend includes #auth-dialog unlock modal and mobile static positioning for right-pane", async () => {
  const html = await fs.readFile(path.join(projectRoot, "public", "index.html"), "utf8");
  assert.match(html, /<dialog[^>]*id="auth-dialog"/);

  const css = await fs.readFile(path.join(projectRoot, "public", "styles.css"), "utf8");
  const stickyIdx = css.lastIndexOf("position: sticky");
  const mobileMediaIdx = css.lastIndexOf("@media (max-width: 900px)");
  assert.ok(stickyIdx !== -1 && mobileMediaIdx > stickyIdx, "@media (max-width: 900px) must appear after base .right-pane sticky rule");
  const tailCss = css.slice(mobileMediaIdx);
  assert.match(tailCss, /\.right-pane\s*\{[\s\S]*position:\s*static/);
  assert.match(tailCss, /\.search-box\s*\{[\s\S]*max-width:\s*none/);
});
