import test from "node:test";
import assert from "node:assert/strict";
import {checkAccount,verificationError} from "../src/main/resources/static/reconciliation-history.js";

test("Warn on very low overlap despite incidental matches", () => {
  assert.ok(checkAccount(1000,3,500));
  assert.ok(checkAccount(100,0,0));
  assert.equal(checkAccount(100,3,0),false);
  assert.equal(checkAccount(100,90,1),false);
  assert.equal(checkAccount(0,0,1),false);
});

test("Verification errors distinguish precision, stale matches and service availability", () => {
  assert.match(verificationError({status:422}),/precision/);
  assert.match(verificationError({status:409}),/match changed/);
  assert.match(verificationError({status:503}),/unavailable/);
  assert.doesNotMatch(verificationError(new Error()),/connection/);
});
