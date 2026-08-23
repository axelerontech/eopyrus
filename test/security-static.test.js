"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { findViolations, scanProject } = require("../scripts/check");

const projectRoot = path.resolve(__dirname, "..");

test("repository application code passes the static security rules", () => {
  assert.deepEqual(scanProject(projectRoot), []);
});

test("each prohibited execution and renderer pattern is rejected", async (t) => {
  const prohibited = [
    "exec(command);",
    "execSync(command);",
    "spawn(command, args, { shell: true });",
    "new BrowserWindow({ webPreferences: { nodeIntegration: true } });",
    "new BrowserWindow({ webPreferences: { webSecurity: false } });",
    'const options = { "shell": true };',
    "element.innerHTML = untrustedOutput;",
    "element.outerHTML = untrustedOutput;",
    'element.insertAdjacentHTML("beforeend", untrustedOutput);',
    "eval(untrustedOutput);",
    "const callback = new Function(untrustedOutput);",
    "document.write(untrustedOutput);",
  ];

  for (const source of prohibited) {
    await t.test(source, () => {
      assert.ok(findViolations(source, "fixture.js").length > 0);
    });
  }
});

test("comments and inert strings do not produce false positives", () => {
  const safeSource = `
    // Never use shell: true or eval(input).
    /* nodeIntegration: true; webSecurity: false; element.innerHTML = value; */
    const documentation = "execSync(command) and document.write(value) are forbidden";
    const markup = \`<code>element.insertAdjacentHTML(...)</code>\`;
    console.log(documentation, markup);
  `;

  assert.deepEqual(findViolations(safeSource, "safe.js"), []);
});

test("project scan is recursive and excludes test and documentation trees", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrus-security-check-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.mkdirSync(path.join(root, "src", "nested"), { recursive: true });
  fs.mkdirSync(path.join(root, "test"), { recursive: true });
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "nested", "unsafe.js"), "eval(input);\n");
  fs.writeFileSync(path.join(root, "test", "fixture.js"), "eval(input);\n");
  fs.writeFileSync(path.join(root, "docs", "example.js"), "eval(input);\n");

  const violations = scanProject(root);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].filename, path.join("src", "nested", "unsafe.js"));
});

test("packaging enables ASAR protections and disables risky Electron fuses", () => {
  const packageConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const source = fs.readFileSync(path.join(projectRoot, "scripts/after-pack.js"), "utf8");

  assert.equal(packageConfig.build.asar, true);
  assert.match(source, /if \(context\.electronPlatformName === "darwin"\) return;/u);
  assert.match(source, /\[FuseV1Options\.RunAsNode\]:\s*false\b/);
  assert.match(source, /\[FuseV1Options\.EnableCookieEncryption\]:\s*true\b/);
  assert.match(
    source,
    /\[FuseV1Options\.EnableNodeOptionsEnvironmentVariable\]:\s*false\b/,
  );
  assert.match(
    source,
    /\[FuseV1Options\.EnableNodeCliInspectArguments\]:\s*false\b/,
  );
  assert.match(
    source,
    /\[FuseV1Options\.EnableEmbeddedAsarIntegrityValidation\]:\s*true\b/,
  );
  assert.match(source, /\[FuseV1Options\.OnlyLoadAppFromAsar\]:\s*true\b/);
});

test("packaging cannot discover or use host signing credentials", () => {
  const packageConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const wrapper = fs.readFileSync(path.join(projectRoot, "scripts/package.js"), "utf8");

  assert.equal(packageConfig.build.mac.identity, null);
  assert.equal(packageConfig.build.win.signAndEditExecutable, false);
  assert.match(wrapper, /CSC_IDENTITY_AUTO_DISCOVERY\s*=\s*"false"/u);
  for (const variable of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "WIN_CSC_LINK"]) {
    assert.ok(wrapper.includes(`"${variable}"`), `${variable} is removed from the packaging environment`);
  }
});

test("electron-builder declares host-specific package targets", () => {
  const packageConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const targets = [
    ...packageConfig.build.mac.target,
    ...packageConfig.build.win.target,
    ...packageConfig.build.linux.target,
  ];

  for (const target of ["dmg", "zip", "nsis", "AppImage", "deb", "rpm"]) {
    assert.ok(targets.includes(target), `${target} is configured`);
  }
});
