import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv, preview, amount} from '../src/main/resources/static/bank-csv.js';

const audit = {start:'2025-01-01', end:'2025-01-31', format:'YMD', number:'1234', currency:'USD'};

test('#55 #56 split amounts use posting boundaries and physical source lines', () => {
  const data = parseCsv('Date;Posted;Description;Debit;Credit\r\n' +
    '31.12.2024;01.01.2025;"Shop\nNorth";12.50;\n' +
    '30.01.2025;31.01.2025;Refund;;2\n31.01.2025;01.02.2025;Later;6;',';');
  const result = preview(data,{date:0,posted:1,description:2,debit:3,credit:4},{...audit,format:'DD.MM.YYYY'});
  assert.deepEqual(result.rows.map(r=>[r.line,r.outside]),[[2,false],[4,false],[5,true]]);
  assert.equal(result.rows[0].description,'Shop\nNorth');
  assert.equal(result.incoming,amount('2'));
  assert.equal(result.outgoing,amount('12.50'));
});

test('#92 independently validate identifiers and use mapped home amount', () => {
  const data = parseCsv('Date,Description,Account,Currency,Foreign,Posted,Counterparty\n' +
    ['1234,USD','5678,USD','1234,EUR',','].map(fields=>
      '2025-01-10,Cafe,'+fields+',99,-5,6789').join('\n'));
  const result = preview(data,{date:0,description:1,account:2,currency:3,amount:5},audit);
  assert.deepEqual(result.rows.map(r=>r.problems),[[],['Account mismatch'],[],[]]);
  assert.equal(result.rows[2].foreignCurrency,'EUR');
  assert.ok(!result.rows[2].repeat);
  assert.equal(result.eligible,2);
  assert.equal(result.outgoing,amount('10'));
  assert.ok(result.rows[0].repeat && result.rows[3].repeat);
});

test('#56 distinguish field errors and enforce the transaction limit after headers', () => {
  const bad = preview(parseCsv('Date,Description,Amount,Posted\n2025-02-30,,oops,invalid'),
    {date:0,description:1,amount:2,posted:3},audit);
  assert.deepEqual(bad.rows[0].problems,['Missing description','Invalid transaction date','Invalid posting date','Invalid amount']);
  const row = '2025-01-03,Shop,2\n';
  const csv = 'Date,Description,Amount\n'+row.repeat(10000);
  assert.equal(preview(parseCsv(csv),{date:0,description:1,amount:2},audit).eligible,10000);
  assert.throws(()=>parseCsv(csv+row),/10,000/);
});

import {reconcile} from '../src/main/resources/static/reconcile-ledger.js';
test('#120 repeated lines consume a journal once and ambiguous candidates remain pending', () => {
  const row = {currency:'USD',amount:'-5',description:'Cafe',date:'2025-01-12'};
  const bank = [2,3].map(line=>({...row,line}));
  const compare = description=>reconcile(bank,[{...row,description,journal:'7'}],audit.start,audit.end,2);
  assert.deepEqual([...compare('Cafe').journals.values()],['7']);
  const uncertain = compare('Store');
  assert.equal(uncertain.journals.size,0);
  assert.deepEqual([...uncertain.possibleLines],[2,3]);
});
