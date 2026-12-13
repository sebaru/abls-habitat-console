const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/js/synoptiques.js'), 'utf8');

test('confirms deletion before sending only the synoptic identifier', () =>
 { const selection = { syn_id: 12345, page: 'GARAGE', libelle: 'Garage' };
   const calls = [];
   const context = {
     $: () => ({ DataTable: () => ({ row: () => ({ data: () => selection }) }) }),
     Send_to_API: (method, url, payload) => calls.push({ method, url, payload: JSON.parse(JSON.stringify(payload)) }),
     Show_modal_del: (title, text, label, confirm) => { context.modal = { text, label, confirm }; },
   };
   vm.runInNewContext(source, context);
   context.SYN_Del(selection.syn_id);
   assert.equal(calls.length, 0);
   assert.match(context.modal.text, /caméras/);
   context.modal.confirm();
   assert.deepEqual(calls, [{ method: 'DELETE', url: '/syn/delete', payload: { syn_id: 12345 } }]);
 });
