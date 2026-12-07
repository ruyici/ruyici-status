#!/usr/bin/env node

import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {validateSnapshot} from "../assets/js/data.js";

const directory = process.argv[2];
if (!directory || process.argv.length !== 3) {
  console.error("Usage: node scripts/validate-snapshot.mjs PATH");
  process.exitCode = 2;
} else {
  try {
    const documents = await Promise.all(["latest.json", "incidents.json", "history.json"].map(async (filename) => {
      const contents = await readFile(resolve(directory, filename), "utf8");
      return JSON.parse(contents);
    }));
    const result = validateSnapshot(...documents);
    if (!result.ok) throw new Error(result.error);
    console.log(`Valid snapshot: ${resolve(directory)}`);
  } catch (error) {
    console.error(`Invalid snapshot: ${error.message}`);
    process.exitCode = 1;
  }
}
