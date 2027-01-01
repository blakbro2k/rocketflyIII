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

import {directory, mappingProblems, permittedAccounts, prepareMappings} from "../src/main/resources/static/opposing-accounts.js";

test("Only unambiguous income and expenses can be preselected, with fresh ID validation", () => {
  const shop = {id:"4",name:"Grocer",type:"expense"};
  const job = {id:"5",name:"Employer",type:"revenue"};
  const savings = {id:"6",name:"Savings",type:"asset"};
  const accounts = permittedAccounts([shop, job, savings, {...shop,id:"bad"}, {...savings,id:"9"}],"9");
  assert.equal(accounts.length,3);
  const index = directory(accounts);
  const rows = ["CARD: Market","Employer","Grocer","Savings","Unknown","Shared"].map((description,line)=>
    ({line,description,amount:[1,2].includes(line)?100n:-100n}));
  const history = [{description:"Card Market",counterpartyId:"4"},
    {description:"Shared",counterpartyId:"4"},{description:"Shared",counterpartyId:"5"}];
  const suggestions = mappingSuggestions(rows.map(r=>({...r,amount:String(r.amount)})),history,accounts);
  prepareMappings(rows,suggestions,index);
  assert.deepEqual(rows.map(r=>r.opposing),[shop,job,null,null,null,null]);
  assert.equal(mappingProblems(rows,index).size,4);
  rows[2].opposing = shop;
  rows[3].opposing = savings;
  rows[4].opposing = {name:"New store"};
  rows[5].opposing = shop;
  assert.deepEqual([...mappingProblems(rows,index).keys()],[2]);
  rows[2].opposing = {name:"Refund"};
  assert.equal(mappingProblems(rows,index).size,0);
  assert.equal(mappingProblems(rows,directory([job,savings])).size,2);
  prepareMappings(rows,suggestions,directory([job,savings]));
  assert.equal(rows[0].opposing,null);
  assert.equal(rows[5].opposing,null);
  assert.equal(rows[0].description,"CARD: Market");
});

test("Reject new names shadowing a permitted account and conflicting same-name IDs", () => {
  const a = {name:"Shop",id:"2",type:"expense"}, b = {...a,id:"3"};
  const rows = [a,b,{name:"  SHOP "}].map((opposing,line)=>({opposing,line,amount:-1n}));
  assert.equal(mappingProblems(rows,directory([a,b])).size,3);
});

test("Liabilities are available as opposing accounts but never preselected as transfers", () => {
  for (const type of ["liability","liabilities","mortgage","loan","debt"]) {
    const mortgage = {id:"12",name:"Mortgage",type};
    const asset = {id:"11",name:"Checking",type:"asset"};
    const accounts = permittedAccounts([mortgage,asset],"11");
    assert.deepEqual(accounts,[mortgage]);
    const row = {line:2,description:"Mortgage",amount:-100n};
    const suggestions = mappingSuggestions([{...row,amount:"-100"}],[],accounts);
    prepareMappings([row],suggestions,directory(accounts));
    assert.equal(row.opposing,null);
    row.opposing = mortgage;
    assert.equal(mappingProblems([row],directory(accounts)).size,0);
    assert.equal(mappingProblems([row],directory([])).size,1);
  }
});
