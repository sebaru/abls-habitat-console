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

test('creation prefills the existing form and submits only after validation, without DLS', () =>
 { for (const prefilled of [false, true])
    { const fields = new Map();
      const calls = [];
      const table = { row: () => ({ data: () => ({ syn_id: 10002 }) }),
                      ajax: { json: () => ({ synoptiques: [{ syn_id: 10002, page: 'ENERGIE' }] }) } };
      const $ = id =>
       { if (!fields.has(id))
          { const field = { value: '', attrs: { disabled: true }, options: [],
                            val (value) { if (value === undefined) return this.value; this.value = value; return this; },
                            attr (name, value) { this.attrs[name] = value; return this; },
                            text () { return this; }, empty () { this.options = []; return this; },
                            append (value) { this.options.push(value); return this; },
                            addClass () { return this; }, removeClass () { return this; },
                            modal (action) { this.modalAction = action; },
                            DataTable: () => table };
            fields.set(id, field);
          }
         return fields.get(id);
       };
      $.each = (items, callback) => items.forEach((item, i) => callback(i, item));
      const context = { $, localStorage: { getItem: () => '6' },
                        Send_to_API: (method, url, payload) => calls.push({ method, url, payload: JSON.parse(JSON.stringify(payload)) }) };
      vm.runInNewContext(source, context);
      if (prefilled) context.SYN_Add(10002, 'ONDULEUR_OZOFW1', 'Onduleur OZOFW1');
      else context.SYN_Add(10002);
      assert.equal(calls.length, 0);
      assert.equal($('#idModalSynEdit').modalAction, 'show');
      assert.equal($('#idModalSynEditPPage').value, 10002);
      assert.equal($('#idModalSynEditPPage').attrs.disabled, false);
      assert.equal($('#idModalSynEditAccessLevel').value, 0);
      assert.equal($('#idModalSynEditPage').value, prefilled ? 'ONDULEUR_OZOFW1' : '');
      assert.equal($('#idModalSynEditLibelle').value, prefilled ? 'Onduleur OZOFW1' : '');
      assert.equal($('#idModalSynEditValider').attrs.disabled, !prefilled);
      assert.equal($('#idModalSynEditValider').attrs.onclick, "SYN_Set('0')");
      if (prefilled)
       { context.SYN_Set('0');
         assert.deepEqual(calls, [{ method: 'POST', url: '/syn/set',
           payload: { parent_id: 10002, page: 'ONDULEUR_OZOFW1', libelle: 'Onduleur OZOFW1',
                      access_level: 0, mode_affichage: false, image: 'syn_maison.png' } }]);
       }
    }
 });
