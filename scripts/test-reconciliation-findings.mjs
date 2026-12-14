import test from "node:test";
import assert from "node:assert/strict";
import {investigate} from "../src/main/resources/static/reconciliation-findings.js";

const options = {start:"2025-02-01",end:"2025-02-28",balanceDate:"2025-02-28",tolerance:2};
const row = {date:"2025-02-03",line:2,amount:"-30",currency:"USD",description:"Payment"};
const matched = {...row,journal:"1",amount:"-30.000000000000"};
const extra = {...matched,journal:"2",description:"Other reference"};
const check = {bankOpen:"100",ledgerOpen:"100",difference:"30",ledger:[matched,extra]};

test("One bank payment and two Firefly withdrawals explain the closing gap", () => {
  const f = investigate([row],check,options);
  assert.equal(f.extra[0].related[0].line,2);
  assert.equal(f.extra[0].entry.journal,"2");
  assert.equal(f.adjustments,3000000000n);
  assert.equal(f.first,row.date);
  assert.equal(f.residual,0n);
});

test("Opening day overlap and an extra credit contribute in opposite directions", () => {
  const prior = {date:"2025-01-31",currency:"USD",description:"Start",type:"opening balance"};
  const ledger = [matched,{...extra,amount:"5.04"},{...prior,journal:"3",amount:"100"},
    {...prior,journal:"4",type:"withdrawal",amount:"-40"},
    {...prior,journal:"5",type:"deposit",amount:"0.01"}];
  const f = investigate([row],{...check,ledger,openingDate:prior.date,ledgerOpen:"60.01",difference:"34.95"},options);
  assert.equal(f.overlap.length,2);
  assert.equal(f.opening,3999000000n);
  assert.equal(f.adjustments,-504000000n);
  assert.equal(f.extra[0].related.length,0);
  assert.equal(f.residual,0n);
});

test("Unknown balances retain evidence without projecting a correction", () => {
  const f = investigate([row],{...check,bankOpen:null,difference:null},options);
  assert.equal(f.extra.length,1);
  assert.equal(f.residual,undefined);
});

test("Two legitimate payments on both sides leave no extra", () => {
  const f = investigate([row,{...row,line:3}],{...check,difference:"0",ledger:[matched,{...matched,journal:"2"}]},options);
  assert.equal(f.extra.length,0);
  assert.equal(f.first,undefined);
});

test("Exclude later entries from an earlier closing balance and preserve residuals", () => {
  const f = investigate([row],{...check,difference:"1",ledger:[matched,{...extra,date:"2025-02-20"}]},
    {...options,balanceDate:"2025-02-10"});
  assert.equal(f.adjustments,0n);
  assert.equal(f.residual,100000000n);
});

test("Possible matches and boundary matches suppress projections", () => {
  assert.equal(investigate([row],{...check,ledger:[extra]},options).residual,undefined);
  assert.equal(investigate([row],{...check,boundary:true},options).residual,undefined);
});
