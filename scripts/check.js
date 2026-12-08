"use strict";

const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const SCANNED_EXTENSIONS = new Set([".cjs", ".htm", ".html", ".js", ".jsx", ".mjs"]);
const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".pear-deployment",
  ".pi-worktrees",
  "coverage",
  "dist",
  "docs",
  "node_modules",
  "out",
  "test",
  "tests",
]);
const IGNORED_FILES = new Set([path.normalize("scripts/check.js")]);

const RULES = [
  {
    name: "child-process exec/execSync",
    pattern: /\bexec(?:Sync)?\s*\(/g,
  },
  {
    name: "shell execution",
    pattern: /(?:["']\s*)?\bshell\b(?:\s*["'])?\s*:\s*true\b/g,
  },
  {
    name: "renderer Node.js integration",
    pattern: /(?:["']\s*)?\bnodeIntegration\b(?:\s*["'])?\s*:\s*true\b/g,
  },
  {
    name: "disabled web security",
    pattern: /(?:["']\s*)?\bwebSecurity\b(?:\s*["'])?\s*:\s*false\b/g,
  },
  {
    name: "HTML injection sink",
    pattern: /\.\s*(?:innerHTML|outerHTML)\s*=/g,
  },
  {
    name: "HTML injection API",
    pattern: /\.\s*insertAdjacentHTML\s*\(/g,
  },
  {
    name: "dynamic code evaluation",
    pattern: /\beval\s*\(/g,
  },
  {
    name: "dynamic Function constructor",
    pattern: /\bnew\s+Function\s*\(/g,
  },
  {
    name: "document.write HTML sink",
    pattern: /\bdocument\s*\.\s*write(?:ln)?\s*\(/g,
  },
];

function maskNonCode(source) {
  const masked = source.split("");
  let index = 0;

  const blank = (position) => {
    if (masked[position] !== "\n" && masked[position] !== "\r") {
      masked[position] = " ";
    }
  };

  while (index < source.length) {
    if (source.startsWith("//", index)) {
      while (index < source.length && source[index] !== "\n") {
        blank(index);
        index += 1;
      }
      continue;
    }

    if (source.startsWith("/*", index)) {
      blank(index);
      blank(index + 1);
      index += 2;
      while (index < source.length && !source.startsWith("*/", index)) {
        blank(index);
        index += 1;
      }
      if (index < source.length) {
        blank(index);
        blank(index + 1);
        index += 2;
      }
      continue;
    }

    if (source.startsWith("<!--", index)) {
      while (index < source.length && !source.startsWith("-->", index)) {
        blank(index);
        index += 1;
      }
      for (let count = 0; count < 3 && index < source.length; count += 1) {
        blank(index);
        index += 1;
      }
      continue;
    }

    const quote = source[index];
    if (quote === '"' || quote === "'" || quote === "`") {
      const start = index;
      blank(index);
      index += 1;

      while (index < source.length) {
        if (source[index] === "\\") {
          blank(index);
          index += 1;
          if (index < source.length) {
            blank(index);
            index += 1;
          }
          continue;
        }

        const isEnd = source[index] === quote;
        blank(index);
        index += 1;
        if (isEnd) {
          break;
        }
      }

      // Preserve quoted object keys so security options cannot evade a rule.
      let lookahead = index;
      while (/\s/.test(source[lookahead] || "")) {
        lookahead += 1;
      }
      if (quote !== "`" && source[lookahead] === ":") {
        for (let keyIndex = start; keyIndex < index; keyIndex += 1) {
          masked[keyIndex] = source[keyIndex];
        }
      }
      continue;
    }

    index += 1;
  }

  return masked.join("");
}

function lineAndColumn(source, offset) {
  const preceding = source.slice(0, offset).split("\n");
  return { line: preceding.length, column: preceding.at(-1).length + 1 };
}

function findViolations(source, filename = "<input>") {
  const code = maskNonCode(source);
  const violations = [];

  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of code.matchAll(rule.pattern)) {
      const location = lineAndColumn(source, match.index);
      violations.push({ filename, rule: rule.name, ...location });
    }
  }

  return violations.sort(
    (left, right) => left.line - right.line || left.column - right.column,
  );
}

function collectFiles(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) {
      continue;
    }

    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectFiles(absolutePath, files);
      continue;
    }

    if (!entry.isFile() || !SCANNED_EXTENSIONS.has(path.extname(entry.name))) {
      continue;
    }

    const relativePath = path.relative(PROJECT_ROOT, absolutePath);
    if (!IGNORED_FILES.has(relativePath)) {
      files.push(absolutePath);
    }
  }

  return files;
}

function scanProject(root = PROJECT_ROOT) {
  const violations = [];
  for (const filename of collectFiles(root).sort()) {
    const relativePath = path.relative(root, filename);
    const source = fs.readFileSync(filename, "utf8");
    violations.push(...findViolations(source, relativePath));
  }
  return violations;
}

function main() {
  const violations = scanProject();
  if (violations.length === 0) {
    console.log("Static security checks passed.");
    return;
  }

  console.error("Static security checks failed:");
  for (const violation of violations) {
    console.error(
      `  ${violation.filename}:${violation.line}:${violation.column} ${violation.rule}`,
    );
  }
  process.exitCode = 1;
}

if (require.main === module) {
  main();
}

module.exports = { findViolations, maskNonCode, scanProject };
