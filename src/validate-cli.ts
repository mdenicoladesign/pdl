#!/usr/bin/env node
import { loadFeed } from "./feeds.js";

const srcs = process.argv.slice(2);
if (!srcs.length) {
  console.error("Uso: promofeed-validate <archivo.json | https://...> [...]");
  process.exit(2);
}
let fail = 0;
for (const s of srcs) {
  try {
    const f = await loadFeed(s);
    console.log(`OK  ${s}  (${f.feed.id}, ${f.promos.length} promos)`);
  } catch (e) {
    fail++;
    console.error(`ERR ${(e as Error).message}`);
  }
}
process.exit(fail ? 1 : 0);
