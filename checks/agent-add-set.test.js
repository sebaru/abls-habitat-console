const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('création et modification utilisent leurs endpoints respectifs pour chaque classe', () =>
 { const handlers = {};
   const calls = [];
   const $ = selector =>
    ({ length: 1,
       text () { return this; }, html () { return this; }, val () { return this; },
       off () { return this; }, trigger () { return this; }, modal () { return this; },
       on (event, callback) { handlers[selector + ':' + event] = callback; return this; }
     });

   const context = { $, Send_to_API: (method, url) => calls.push({ method, url }) };
   for (const file of ['agents_common.js', 'agent_params.js'])
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context);
   context.AGENT_Form_html = () => '';
   context.AGENT_Form_fill = () => {};
   context.AGENT_Form_payload = () => ({ agent_tech_id: 'TEST' });
   for (const classe of ['modbus', 'phidget', 'gpiod', 'ups', 'sms', 'meteo', 'audio', 'imsg', 'teleinfoedf', 'shelly', 'assistant'])
    { context.AGENT_Create(classe);
      handlers['#idAGENTCREATEValider:click']();
      assert.equal(calls.at(-1).url, `/${classe}/add`);
      context.AGENTPARAMS_agent = { classe, agent_tech_id: 'TEST' };
      context.AGENTPARAMS_Set();
      assert.equal(calls.at(-1).url, `/${classe}/set`);
    }
 });

test('assistant utilise les champs communs et charge sa configuration par identifiant', () =>
 { const values = { '#formServer': 'server-uuid', '#formTechID': 'my_assistant', '#formDescription': 'Assistant local' };
   let call;
   let loaded;
   const context = {
     $: selector => ({ val: () => values[selector] }),
     Send_to_API: (method, url, params, callback) =>
      { call = { method, url, params }; callback({ agent_tech_id: 'MY_ASSISTANT' }); }
   };
   vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/agents_common.js'), 'utf8'), context);
   assert.deepEqual(JSON.parse(JSON.stringify(context.AGENT_Form_payload('form', 'assistant'))),
                    { server_uuid: 'server-uuid', agent_tech_id: 'MY_ASSISTANT', description: 'Assistant local' });
   context.AGENT_Load_config('assistant', 'MY_ASSISTANT', data => { loaded = data; });
   assert.deepEqual(call, { method: 'GET', url: '/agent/get', params: 'agent_tech_id=MY_ASSISTANT' });
   assert.equal(loaded.agent_tech_id, 'MY_ASSISTANT');
 });
