import test from "node:test";
import assert from "node:assert/strict";

import {
  escapeHtml,
  toMillis,
  formatDate,
  findValue,
  isValidSerial,
  groupDuplicateSerials
} from "../utils.js";

test("escapeHtml neutralizes markup", () => {
  assert.equal(
    escapeHtml('<img src=x onerror="alert(1)">'),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
  );
  assert.equal(escapeHtml("plain text"), "plain text");
  assert.equal(escapeHtml(null), "");
});

test("toMillis handles numbers, timestamps and invalid values", () => {
  assert.equal(toMillis(123), 123);
  assert.equal(toMillis({ toMillis: () => 456 }), 456);
  assert.equal(toMillis(null), 0);
  assert.equal(toMillis("not-a-date"), 0);
});

test("formatDate returns a dash for empty values", () => {
  assert.equal(formatDate(null), "-");
  assert.equal(formatDate(0), "-");
});

test("findValue matches normalized spreadsheet headers", () => {
  const row = { "Asset Name": "Laptop", "Serial_Number": "SN1" };

  assert.equal(findValue(row, ["AssetName", "Name"]), "Laptop");
  assert.equal(findValue(row, ["Serial Number"]), "SN1");
  assert.equal(findValue(row, ["Brand"]), "missing");
});

test("isValidSerial rejects empty and placeholder serials", () => {
  assert.equal(isValidSerial("ABC123"), true);
  assert.equal(isValidSerial(" N/A "), false);
  assert.equal(isValidSerial("missing"), false);
  assert.equal(isValidSerial(""), false);
});

test("groupDuplicateSerials groups case-insensitively and skips placeholders", () => {
  const groups = groupDuplicateSerials([
    { id: "1", serialNumber: "abc" },
    { id: "2", serialNumber: "ABC" },
    { id: "3", serialNumber: "xyz" },
    { id: "4", serialNumber: "N/A" },
    { id: "5", serialNumber: "N/A" }
  ]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0][0], "abc");
  assert.equal(groups[0][1].length, 2);
});
