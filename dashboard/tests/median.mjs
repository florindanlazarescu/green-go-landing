import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source=readFileSync(new URL('../src/model.js',import.meta.url),'utf8');
const d=i=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10);
const makeApi=days=>runInNewContext(source+
  ';({report,buckets,paymentMedian,medianCash})',
  {SNAPSHOT:{days,contacts:[],end:days.at(-1).d}});

test('A range pools payments, even when daily medians have very different weights',()=>{
  const days=[
    {d:d(0),n:1,amounts:'9:100:1'},
    {d:d(1),n:5,amounts:'9:800:3,15:700:1,18:50000:1'},
    {d:d(2),n:0,amounts:null},
    {d:d(3),n:2,amounts:'10:123:1,11:124:1'}
  ];
  const {report,buckets,paymentMedian,medianCash}=makeApi(days);
  const all=report(d(0),d(3));
  assert.equal(all.total.median,750);
  assert.equal(buckets(all,2)[0].median,800);
  assert.equal(paymentMedian(days,9,10),800);
  assert.equal(paymentMedian(days,0,11),800);
  assert.equal(paymentMedian(days,11,15),124);
  assert.equal(paymentMedian(days,12,15),null);
  assert.equal(all.rows[2].median,null);
  assert.equal(medianCash(all.rows[3].median),'1,235 lei');
  assert.equal(medianCash(null),'—');
});

test('Legacy sums are never presented as a median',()=>{
  const {report}=makeApi([{d:d(0),n:3,gross:3000,hours:'10:3:3000'}]);
  assert.equal(report(d(0),d(0)).total.median,null);
});

test('Repeated amounts do not require expanding the payment list',()=>{
  const {paymentMedian}=makeApi([{d:d(0),n:1000000000,amounts:'10:100:500000000,11:201:500000000'}]);
  assert.equal(paymentMedian([{d:d(0),n:1000000000}]),150.5);
});
