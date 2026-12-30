const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const source = fs.readFileSync(path.join(__dirname, '../public/js/dls.js'), 'utf8');

function makeContext (connected = true)
 { const items = [{ dls_id: 1, tech_id: 'TEST', enable: true, running_status: 'never started' },
                { dls_id: 2, tech_id: 'OTHER', running_status: 'not running' }];
   let options;
   const handlers = {};
   const subscribed = [];
   const draws = [];
   let reloads = 0;
   const client = new EventEmitter();
   client.connected = connected;
   const table = {
     ajax: { reload: (callback, reset) =>
       { assert.equal(reset, false); reloads++; } },
     rows: predicate =>
      { const selected = items.filter((item, index) => predicate(index, item));
        return { count: () => selected.length,
          every: callback => selected.forEach(item => callback.call({
            data (value) { if (value) Object.assign(item, value); return item; }
          })) };
      },
     draw: reset => { draws.push(reset); }
   };
   const jq = {
     DataTable: settings => { if (settings) options = settings; return table; }
   };
   const $ = () => jq;
   $.fn = { dataTable: { isDataTable: () => !!options } };
   const context = { $, $ABLS_API: '/api', MQTT_Client: client,
     Assistant_set_context () {}, Load_mqtt () {},
     Mqtt_set_handler: (name, callback) => { handlers[name] = callback; },
     Mqtt_unset_handler: name => { delete handlers[name]; },
     Mqtt_subscribe: topic => { subscribed.push(topic); },
     Mqtt_unsubscribe: topic => { subscribed.splice(subscribed.indexOf(topic), 1); },
     htmlEncode: text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
   };
   vm.runInNewContext(source, context);
   context.Load_page();
   return { context, client, handlers, subscribed, draws, table,
     items: () => items, options: () => options, reloads: () => reloads };
 }

test('places execution after enable, separately from compilation, and escapes diagnostics', () =>
 { const { context, options } = makeContext();
   const columns = options().columns;
   const enabled = columns.findIndex(column => column.title === 'Enabled');
   assert.equal(columns[enabled + 1].data, 'running_status');
   assert.ok(columns.some(column => column.title === 'Compilation'));
   assert.match(context.Dls_running_status_render('Running', 'display'), /text-bg-success/);
   assert.match(context.Dls_running_status_render('never started', 'display'), /text-bg-secondary/);
   assert.match(context.Dls_running_status_render('not running', 'display'), /text-bg-secondary/);
   assert.match(context.Dls_running_status_render('Not running', 'display'), /text-bg-secondary/);
   assert.match(context.Dls_running_status_render('unloaded', 'display'), /text-bg-secondary/);
   assert.match(context.Dls_running_status_render('stopped', 'display'), /text-bg-secondary/);
   const error = "Can't load <img src=x onerror=alert(1)> & ABI";
   const rendered = context.Dls_running_status_render(error, 'display');
   assert.match(rendered, /text-bg-danger/);
   assert.ok(rendered.includes('&lt;img'));
   assert.ok(!rendered.includes('<img'));
   assert.equal(context.Dls_running_status_render(error, 'filter'), error);
 });

test('updates only the matching execution state live without resetting the table', () =>
 { const state = makeContext();
   const before = state.reloads();
   state.handlers.DLS('STATUS', { tech_id: 'TEST', running_status: 'Running' });
   assert.equal(state.items()[0].running_status, 'Running');
   assert.equal(state.items()[0].enable, true);
   assert.equal(state.items()[1].running_status, 'not running');
   assert.equal(state.reloads(), before);
   assert.equal(state.draws.at(-1), false);
   state.handlers.DLS('STATUS', { tech_id: 'TEST', running_status: 'unloaded' });
   assert.equal(state.items()[0].running_status, 'unloaded');
   assert.equal(state.reloads(), before);
 });

test('subscribes on load without an extra REST refresh on connection; unsubscribes on unload', () =>
 { for (const connected of [false, true])
    { const state = makeContext(connected);
      assert.deepEqual(state.subscribed, ['DLS/STATUS']);
      assert.equal(state.reloads(), 0);
      state.client.emit('connect');
      assert.equal(state.reloads(), 0);
      assert.deepEqual(state.subscribed, ['DLS/STATUS']);
      state.context.DLS_Refresh();
      assert.equal(state.reloads(), 1);
      state.context.Unload_page();
      assert.deepEqual(state.subscribed, []);
      assert.equal(state.handlers.DLS, undefined);
    }
 });

test('ignores unrelated messages and malformed statuses', () =>
 { const state = makeContext();
   state.handlers.DLS('RESTART', { tech_id: 'TEST', running_status: 'Running' });
   state.handlers.DLS('STATUS', { tech_id: 'TEST', running_status: null });
   state.handlers.DLS('STATUS', { tech_id: 'UNKNOWN', running_status: 'Running' });
   assert.equal(state.items()[0].running_status, 'never started');
 });
