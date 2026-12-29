import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderConfig} from '../cloud/ci-config.mjs';

const example=readFileSync(new URL('../cloud/wrangler.example.toml',import.meta.url),'utf8');

test('Drops the variables and routes so Cloudflare keeps its own values and domains',()=>{
  const config=renderConfig(example);
  assert.doesNotMatch(config,/^\[vars\]|^\[\[routes\]\]|example\.invalid|DASHBOARD_ORIGIN|EVENTS_ORIGIN|ACCESS_AUD|ACCESS_TEAM_DOMAIN/m);
  for(const kept of ['name = "greengo-dashboard"','main = "worker.mjs"','keep_vars = true','workers_dev = false',
    'preview_urls = false','directory = "./public"','run_worker_first = true','class_name = "GreenGoStore"',
    'new_sqlite_classes = ["GreenGoStore"]','crons = ["0 9-20 * * *"]','globs = ["**/*.txt", "**/*.sql"]'])
    assert.ok(config.includes(kept),kept);
});

test('Windows line endings are handled like the checked-in file',()=>{
  assert.equal(renderConfig(example.replaceAll('\n','\r\n')),renderConfig(example));
});

test('A config that would overwrite Cloudflare settings is refused',()=>{
  assert.throws(()=>renderConfig(example.replace('keep_vars = true','keep_vars = false')),/keep_vars = true/);
  assert.throws(()=>renderConfig(example.replace('workers_dev = false','workers_dev = true')),/workers_dev = false/);
  assert.throws(()=>renderConfig(example.replace('keep_vars = true','keep_vars = true\nroute = "dashboard.green-go.ro"')),/variables or routes/);
  assert.throws(()=>renderConfig(example.replace('keep_vars = true','keep_vars = true\nDASHBOARD_ORIGIN = "https://x.test"')),/variables or routes/);
});
