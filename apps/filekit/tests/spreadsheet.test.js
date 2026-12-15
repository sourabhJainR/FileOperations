import test from "node:test";
import assert from "node:assert/strict";
import { removeDuplicateRows, splitRowsByColumn } from "../spreadsheet.js";

test("duplicate row removal preserves the first row and source order", () => {
  const result = removeDuplicateRows([["id", "name"], [1, "A"], [2, "B"], [1, "A"]]);
  assert.deepEqual(result.rows, [["id", "name"], [1, "A"], [2, "B"]]);
  assert.equal(result.removed, 1);
});

test("split by header keeps headers and groups blank values", () => {
  const result = splitRowsByColumn([["team", "name"], ["Red", "A"], ["Blue", "B"], ["", "C"], ["Red", "D"]], "team");
  assert.deepEqual(result.map(group => [group.value, group.rows.length]), [["Red", 3], ["Blue", 2], ["Blank", 2]]);
});

test("split by missing column fails with a typed error", () => {
  assert.throws(() => splitRowsByColumn([["team"], ["Red"]], "region"), error => error.code === "COLUMN_NOT_FOUND");
});
