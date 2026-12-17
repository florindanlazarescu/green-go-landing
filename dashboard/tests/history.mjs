import test from 'node:test';
import assert from 'node:assert/strict';
import {readyToPublish, validate} from '../report.mjs';

function fixture(count) {
  const days = Array.from({length:count}, (_,i) => ({
    d:'2026-03-0'+(i+1), currency:'ron', n:2, gross:6000, fees:300, refunds:0,
    ref_n:0, missing:0, identified_n:2, disputed_n:0, failed:0, other_n:0,
    s1:2, s2:0, s3:0, s4:0, hours:'10:2:6000'
  }));
  const contacts = days.map(({d}) => ({
    d, currency:'ron', prev_d:null, second_d:null, contacts:2, payments:2
  }));
  return {end:days.at(-1).d, refreshed:'2026-03-06T09:00:00Z', days, contacts};
}

test('a later date cannot hide a missing historical day or a local loss of coverage', () => {
  const previous = fixture(3);
  for (const change of [
    ({days,contacts}) => { days.splice(1,1); contacts.splice(1,1); },
    ({days,contacts}) => {
      Object.assign(days[1], {n:1, identified_n:1, gross:3000, hours:'10:1:3000', s1:1});
      Object.assign(contacts[1], {contacts:1,payments:1});
    },
    ({days}) => Object.assign(days[1], {gross:5000, hours:'10:2:5000'}),
    ({contacts}) => Object.assign(contacts[1], {contacts:1,payments:1})
  ]) {
    const candidate = fixture(4);
    change(candidate);
    validate(candidate);
    assert.throws(() => readyToPublish(previous, candidate), {message:'INCOMPLETE',affectedDay:'2026-03-02'});
  }
  const candidate = fixture(4);
  previous.contacts.splice(1,1);
  candidate.contacts.splice(1,1);
  candidate.days[1].identified_n = 1;
  assert.throws(() => readyToPublish(previous, candidate), {message:'INCOMPLETE'});
});

test('refunds, updated fees, disputes and legitimate regrouping preserve history', () => {
  const previous = fixture(3), candidate = fixture(4);
  Object.assign(candidate.days[1], {refunds:6000,ref_n:2,fees:290,disputed_n:1});
  candidate.contacts[1].second_d = candidate.days[3].d;
  candidate.contacts[3].prev_d = candidate.days[1].d;
  assert.doesNotThrow(() => readyToPublish(previous, candidate));
});
