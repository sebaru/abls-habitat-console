const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/js/assistant.js'), 'utf8');

function element ()
 { return { children: [], listeners: {}, style: {}, classList: { toggle () {} }, className: '', textContent: '', disabled: false,
            append (...items) { this.children.push(...items); }, appendChild (item) { this.children.push(item); },
            replaceChildren (...items) { this.children = items; },
            addEventListener (name, handler) { this.listeners[name] = handler; },
            remove () { this.removed = true; }, scrollIntoView () {} };
 }

function makeContext (body, contentType = 'text/event-stream')
 { const panel = element();
   let prompt = '';
   const jq = { val (value) { if (value === undefined) return prompt; prompt = value; return jq; },
                text () { return jq; }, attr () { return jq; }, trigger () { return jq; }, on () { return jq; },
                removeClass () { return jq; }, addClass () { return jq; }, html () { return jq; } };
   const context = {
     $: () => jq, $ABLS_API: 'https://api.test', Token: 'jwt', AbortController, TextDecoder, Uint8Array,
     setTimeout, clearTimeout, JSON, Object,
     localStorage: { getItem: () => 'domain' },
     document: { createElement: element, getElementById: id => id == 'idAssistantConversation' ? panel : element() },
     fetch: async (url, options) =>
      { context.requests.push({ url, body: JSON.parse(options.body) });
        const stream = new ReadableStream({ start (controller)
         { controller.enqueue(new TextEncoder().encode(body)); controller.close(); } });
        return { status: 200, statusText: 'OK', headers: { get: () => contentType }, body: stream, text: async () => body };
      },
   };
   vm.runInNewContext(source, context);
   context.requests = [];
   context.calls = [];
   context.Show_modal_del = (titre, message, details, confirm) => { context.modal = details; confirm(); };
   context.Show_Error = text => { context.error = text; };
   context.Send_to_API = (method, url, request, ok) => { context.calls.push({ method, url, request }); ok({}); };
   context.Show_toast_ok = text => { context.toast = text; };
   context.Assistant_reset_context();
   const send = async message => { context.Assistant_send(message); await new Promise(resolve => setTimeout(resolve, 20)); };
   const messages = () => panel.children[0].children;
   return { context, send, messages };
 }

const done = data => ': ping\n\nevent: delta\ndata: {"content":"Je "}\n\nevent: done\ndata: ' + JSON.stringify(data) + '\n\n';
const plain = value => JSON.parse(JSON.stringify(value));
const action = { action: 'dls_rename', old_tech_id: 'TEST_DLS', new_tech_id: 'TEST_NEW', shortname: 'Test', name: 'Module' };

test('parses SSE events split across chunks and ignores ping comments', () =>
 { const { context } = makeContext('');
   const parsed = context.IA_parse_sse(': ping\n\nevent: delta\ndata: {"content":"a"}\r\n\r\nevent: done\ndata: {"rep');
   assert.deepEqual(plain(parsed.events), [{ event: 'delta', data: '{"content":"a"}' }]);
   assert.equal(parsed.rest, 'event: done\ndata: {"rep');
 });

test('sends the page context read at send time and keeps one history per context', async () =>
 { const { context, send, messages } = makeContext(done({ reply: 'Réponse.', sourcecode: null, action: null }));
   let draft = 'v1';
   context.Assistant_set_context({ type: 'dls_editor', key: 'dls_editor:A', data: () => ({ tech_id: 'A', sourcecode: draft }) });
   draft = 'v2';
   await send('Explique');
   assert.equal(context.requests[0].url, 'https://api.test/assistant/chat');
   assert.deepEqual(context.requests[0].body, { context: { tech_id: 'A', sourcecode: 'v2', type: 'dls_editor' }, message: 'Explique', history: [] });
   assert.equal(messages()[1].textContent, 'Réponse.');

   context.Assistant_reset_context();
   await send('Bonjour');
   assert.deepEqual(context.requests[1].body, { context: { type: 'general' }, message: 'Bonjour', history: [] });
   assert.equal(messages().length, 2);

   context.Assistant_set_context({ type: 'dls_editor', key: 'dls_editor:A', data: () => ({ tech_id: 'A', sourcecode: draft }) });
   await send('Et ensuite ?');
   assert.deepEqual(context.requests[2].body.history.map(item => item.content), ['Explique', 'Réponse.']);
   assert.equal(messages().length, 4);
 });

test('passes a proposed source to the page', async () =>
 { const { context, send } = makeContext(done({ reply: 'Voici.', sourcecode: '/* new */', action: null }));
   const received = [];
   context.Assistant_set_context({ type: 'dls_editor', data: () => ({ sourcecode: '/* old */' }),
                                   on_source: (sourcecode, message, sent) => received.push([sourcecode, sent.sourcecode]) });
   await send('Corrige');
   assert.deepEqual(received, [['/* new */', '/* old */']]);
 });

test('renames only after the page check and the user confirmation', async () =>
 { const { context, send, messages } = makeContext(done({ reply: 'Je propose.', sourcecode: null, action }));
   let refusal = 'Enregistrez d’abord';
   const renamed = [];
   context.Assistant_set_context({ type: 'dls_list', check_action: () => refusal, after_action: item => renamed.push(item.new_tech_id) });
   await send('renomme TEST_DLS en TEST_NEW');
   const card = messages()[1].children[0];
   assert.equal(card.children[0].textContent, 'Renommer TEST_DLS (Test) → TEST_NEW');
   const button = card.children[2];
   button.listeners.click();
   assert.equal(context.error, 'Enregistrez d’abord');
   assert.equal(context.calls.length, 0);
   refusal = null;
   button.listeners.click();
   assert.equal(context.modal, 'TEST_DLS → TEST_NEW');
   assert.deepEqual(plain(context.calls), [{ method: 'POST', url: '/dls/rename', request: { old_tech_id: 'TEST_DLS', new_tech_id: 'TEST_NEW' } }]);
   assert.equal(button.disabled, true);
   assert.deepEqual(renamed, ['TEST_NEW']);
 });

test('runs enable, restart and set actions through their REST routes', async () =>
 { const cases =
    [ [ { action: 'dls_enable', tech_id: 'A', shortname: 'Mod', enable: true }, 'Activer A (Mod)', undefined,
        { method: 'POST', url: '/dls/enable', request: { tech_id: 'A', enable: true } } ],
      [ { action: 'dls_enable', tech_id: 'A', shortname: 'Mod', enable: false }, 'Désactiver A (Mod)', 'A',
        { method: 'POST', url: '/dls/enable', request: { tech_id: 'A', enable: false } } ],
      [ { action: 'dls_restart', tech_id: 'A', shortname: 'Mod' }, 'Redémarrer A (Mod)', 'A',
        { method: 'POST', url: '/dls/restart', request: { tech_id: 'A' } } ],
      [ { action: 'dls_set', dls_id: 7, tech_id: 'A', syn_id: 3, package: 'custom', page: 'P2', old_page: 'P1',
          shortname: 'Mod', old_shortname: 'Mod', name: 'Nouveau', old_name: 'Ancien' }, 'Modifier A (Mod)', undefined,
        { method: 'POST', url: '/dls/set', request: { dls_id: 7, tech_id: 'A', syn_id: 3, package: 'custom', name: 'Nouveau', shortname: 'Mod' } } ],
    ];
   for (const [proposed, title, modal, call] of cases)
    { const { context, send, messages } = makeContext(done({ reply: 'Je propose.', sourcecode: null, action: proposed }));
      const after = [];
      context.Assistant_set_context({ type: 'dls_list', after_action: item => after.push(item.action) });
      await send('action');
      const card = messages()[1].children[0];
      assert.equal(card.children[0].textContent, title);
      card.children[2].listeners.click();
      assert.equal(context.modal, modal);
      assert.deepEqual(plain(context.calls), [call]);
      assert.deepEqual(after, [proposed.action]);
      if (proposed.action == 'dls_set')
       assert.equal(card.children[1].textContent, 'Description : Ancien → Nouveau\nSynoptique : P1 → P2\nLe module est ensuite recompilé.');
    }
 });

test('ignores unknown actions', async () =>
 { const { context, send, messages } = makeContext(done({ reply: 'Je propose.', sourcecode: null, action: { action: 'dls_delete', tech_id: 'A' } }));
   context.Assistant_set_context({ type: 'dls_list' });
   await send('supprime');
   assert.equal(messages()[1].children.length, 0);
 });

test('agent commands require confirmation and report the request, not completion', async () =>
 { const proposed = { action: 'agent_restart', agent_tech_id: 'P1', agent_classe: 'phidget', server_tech_id: 'S1' };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let confirm;
   context.Show_modal_del = (title, text, detail, callback) => { confirm = callback; };
   context.Assistant_set_context({ type: 'agent_list' });
   await send('redémarre P1');
   const card = messages()[1].children[0];
   card.children[2].listeners.click();
   assert.equal(context.calls.length, 0);
   confirm();
   assert.deepEqual(plain(context.calls), [{ method: 'POST', url: '/agent/restart', request: { agent_tech_id: 'P1' } }]);
   assert.match(context.toast, /Demande envoyée/);
 });

test('agent action payloads use the corresponding routes', async () =>
 { const cases = [
     ['agent_start', '/agent/start', {}], ['agent_stop', '/agent/stop', {}],
     ['agent_test', '/agent/test', {}], ['agent_enable', '/agent/enable', { enable: false }],
     ['agent_log_level', '/agent/log_level', { log_level: 7 }]
   ];
   for (const [type, url, fields] of cases)
    { const proposed = { action: type, agent_tech_id: 'P1', agent_classe: 'phidget', server_tech_id: 'S1', ...fields };
      const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
      context.Assistant_set_context({ type: 'agent_list' });
      await send(type);
      messages()[1].children[0].children[2].listeners.click();
      assert.deepEqual(plain(context.calls[0]), { method: 'POST', url, request: { agent_tech_id: 'P1', ...fields } });
    }
 });

test('creation opens a prefilled form without calling a creation route', async () =>
 { const proposed = { action: 'agent_create', agent_tech_id: 'NEW', classe: 'gpiod' };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let opened;
   context.AGENT_Create = (classe, id) => { opened = [classe, id]; };
   context.Assistant_set_context({ type: 'agent_list' });
   await send('crée un agent');
   messages()[1].children[0].children[2].listeners.click();
   assert.deepEqual(opened, ['gpiod', 'NEW']);
   assert.equal(context.calls.length, 0);
 });

test('agent deletion requires the exact identifier and sends the dependency snapshot', async () =>
 { const proposed = { action: 'agent_delete', agent_tech_id: 'P1', agent_classe: 'phidget', server_tech_id: 'S1',
                      dls_count: 1, mappings_count: 2, references_count: 3 };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let confirm, value = '';
   const jq = { val: () => value, on: () => jq, one: () => jq, prop: () => jq };
   context.Show_modal_del = (title, text, detail, callback) => { confirm = callback; };
   context.Assistant_set_context({ type: 'agent_list' });
   await send('supprime');
   context.$ = () => jq;
   messages()[1].children[0].children[2].listeners.click();
   confirm();
   assert.equal(context.calls.length, 0);
   value = 'P1';
   confirm();
   assert.deepEqual(plain(context.calls[0]), { method: 'DELETE', url: '/agent/delete',
     request: { agent_tech_id: 'P1', expected_agent_classe: 'phidget', expected_server_tech_id: 'S1',
                dls_count: 1, mappings_count: 2, references_count: 3 } });
 });

test('synoptic creation opens the prefilled form without creating a synoptic', async () =>
 { const proposed = { action: 'syn_create', parent_id: 10002, parent_page: 'ENERGIE',
                      page: 'ONDULEUR_OZOFW1', libelle: 'Onduleur OZOFW1' };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let opened;
   context.SYN_Add = (...args) => { opened = args; };
   context.Assistant_set_context({ type: 'syn_list' });
   await send('ajoute un synoptique "Onduleur OZOFW1" sur le synoptique parent ENERGIE');
   assert.equal(opened, undefined);
   const card = messages()[1].children[0];
   assert.match(card.children[1].textContent, /ENERGIE/);
   assert.match(card.children[1].textContent, /Aucun D.L.S requis/);
   card.children[2].listeners.click();
   assert.deepEqual(opened, [10002, 'ONDULEUR_OZOFW1', 'Onduleur OZOFW1']);
   assert.equal(context.calls.length, 0);
   context.Assistant_reset_context();
   opened = undefined;
   card.children[2].listeners.click();
   assert.equal(opened, undefined);
   assert.match(context.error, /La page a changé/);
 });

test('synoptic modification confirms and sends only requested changes', async () =>
 { const proposed = { action: 'syn_set', syn_id: 10001, page: 'A', libelle: 'Ancien', parent_id: 1,
                      parent_page: 'HOME', new_libelle: 'Nouveau', new_parent_id: 10002, new_parent_page: 'B' };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let confirm;
   context.Show_modal_del = (title, text, detail, callback) => { confirm = callback; };
   context.Assistant_set_context({ type: 'syn_list' });
   await send('modifie');
   const card = messages()[1].children[0];
   assert.match(card.children[1].textContent, /Ancien → Nouveau/);
   card.children[2].listeners.click();
   assert.equal(context.calls.length, 0);
   confirm();
   assert.deepEqual(plain(context.calls[0]), { method: 'POST', url: '/syn/set',
     request: { syn_id: 10001, libelle: 'Nouveau', parent_id: 10002 } });
 });

test('synoptic deletion requires its page and sends a simple command', async () =>
 { const proposed = { action: 'syn_delete', syn_id: 10001, page: 'A', parent_id: 1, parent_page: 'HOME' };
   const { context, send, messages } = makeContext(done({ reply: 'Je propose.', action: proposed }));
   let confirm, value = '';
   const jq = { val: () => value, on: () => jq, one: () => jq, prop: () => jq };
   context.Show_modal_del = (title, text, detail, callback) => { confirm = callback; };
   context.Assistant_set_context({ type: 'syn_list' });
   await send('supprime');
   context.$ = () => jq;
   const card = messages()[1].children[0];
   assert.match(card.children[1].textContent, /remonteront au parent actuel/);
   card.children[2].listeners.click();
   confirm();
   assert.equal(context.calls.length, 0);
   value = 'A';
   confirm();
   assert.deepEqual(plain(context.calls[0]), { method: 'DELETE', url: '/syn/delete',
     request: { syn_id: 10001 } });
 });

test('shows a refused action, SSE errors and JSON errors', async () =>
 { let run = makeContext(done({ reply: 'Je propose.', sourcecode: null, action: null, action_error: 'Module inconnu' }));
   await run.send('renomme');
   assert.equal(run.messages()[1].children[0].textContent, 'Action refusée : Module inconnu');
   run = makeContext('event: error\ndata: {"api_status":502,"api_error":"IA provider timed out"}\n\n');
   await run.send('Q');
   assert.equal(run.messages().at(-1).textContent, 'Erreur IA : IA provider timed out');
   run = makeContext('{"api_error":"IA assistant is busy"}', 'application/json');
   await run.send('Q');
   assert.equal(run.messages().at(-1).textContent, 'Erreur IA : IA assistant is busy');
   assert.equal(run.context.AssistantAbort, null);
 });

test('hides code blocks while a source proposal is streaming', () =>
 { const { context } = makeContext('');
   assert.equal(context.Assistant_hide_code('Voici :\n  ```DLS\nA;\nB;\n```\nFin.'), 'Voici :\n[bloc de code : 2 ligne(s)]\nFin.');
   assert.equal(context.Assistant_hide_code('Voici :\n```dls-source\nA;'), 'Voici :\n[code en cours de rédaction : 1 ligne(s)…]');
 });
