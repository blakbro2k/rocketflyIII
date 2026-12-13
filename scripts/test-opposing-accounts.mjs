import assert from "node:assert/strict";
import test from "node:test";
import { mappingSuggestions } from "../src/main/resources/static/opposing-accounts.js";

test("Suggestions use authorized IDs, preserve refund direction and expose competing accounts", () => {
  const expense = {id:"1", name:"Shop", type:"expense"};
  const revenue = {id:"2", name:"Employer", type:"revenue"};
  const bank = [{line:2, description:"CARD / SHOP", amount:"2.50"}];
  const history = [{description:"Card Shop", counterpartyId:"1"}];
  const suggest = () => mappingSuggestions(bank, history, [expense, revenue]).get(2);
  assert.deepEqual(suggest(), {label:"Possible refund to expense account", candidates:[expense]});
  history.push({description:"Card Shop", counterpartyId:"2"});
  assert.equal(suggest().candidates.length, 2);
  bank[0].description = "Employer";
  assert.equal(suggest().label, "Suggested revenue account");
  bank[0].description = "Unknown";
  history.push({description:"Unknown", counterpartyId:"restricted"});
  assert.deepEqual(suggest().candidates, []);
});

test("Purchases suggest an expense account and asset accounts require transfer review", () => {
  const accounts = [{id:"3", name:"Merchant", type:"expense"}, {id:"4", name:"Savings", type:"asset"}];
  const bank = accounts.map((account, line) => ({line, amount:"-15.00", description:account.name}));
  const suggestions = mappingSuggestions(bank, [], accounts);
  assert.equal(suggestions.get(0).label, "Suggested expense account");
  assert.equal(suggestions.get(1).label, "Possible transfer · review account");
});
