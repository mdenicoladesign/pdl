import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate } from "../src/engine.js";
import { validateFeed } from "../src/feeds.js";
import { checkOrigin, upgrade } from "../src/validate.js";

const suite = JSON.parse(readFileSync(new URL("../conformance/cases.json", import.meta.url), "utf8"));

for (const c of suite.cases) {
  test(`conformidad ${c.id}: ${c.description}`, async () => {
    const v = await validateFeed(c.feed);
    let codes = v.errors.map((e) => e.code);
    if (v.valid && c.source) {
      const o = checkOrigin(upgrade(c.feed), c.source);
      if (o) codes = [o.code];
    }
    if ("valid" in c.expect) {
      assert.equal(codes.length === 0, c.expect.valid, JSON.stringify(v.errors));
      if (c.expect.errors) assert.deepEqual([...new Set(codes)].sort(), [...c.expect.errors].sort());
      return;
    }
    assert.equal(codes.length, 0, JSON.stringify(v.errors));
    const r = evaluate([upgrade(c.feed)], c.purchase);
    if (c.expect.best === null) assert.equal(r.best, null);
    else if (c.expect.best) {
      assert.equal(r.best?.instrumentId, c.expect.best.instrumentId);
      assert.equal(r.best?.totalSaving, c.expect.best.totalSaving);
    }
    for (const [id, code] of Object.entries(c.expect.rejected ?? {})) assert.ok(r.rejected.some((x) => x.promoId === id && x.code === code), `${id} ${code}`);
  });
}
