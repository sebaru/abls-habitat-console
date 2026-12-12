const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/js/dls_source.js'), 'utf8');

function makeEditor (text)
 { const editor = { text, highlighted: [],
     getDoc: () => ({ getValue: () => editor.text, firstLine: () => 0, lastLine: () => editor.text.split('\n').length - 1,
                      getLine: line => editor.text.split('\n')[line],
                      replaceRange: (value) => { editor.text = value; } }),
     addLineClass: (line) => { editor.highlighted.push(line); return line; },
     removeLineClass: (line) => { editor.highlighted = editor.highlighted.filter(item => item !== line); },
     scrollIntoView () {} };
   return editor;
 }

function makeContext (dls, apiResponse)
 { const elements = {};
   const jq = { text () { return jq; }, addClass () { return jq; }, removeClass () { return jq; } };
   const context = { JSON, Math, Uint32Array,
     $: () => jq, CodeMirror: { Pos: (line, ch) => ({ line, ch }) },
     document: { getElementById: id => (elements[id] = elements[id] || { className: '', textContent: '', disabled: false }) } };
   vm.runInNewContext(source, context);
   context.Dls = dls;
   context.SourceCode = makeEditor('A\nB\nC');
   context.DlsSavedSource = 'A\nB\nC';
   context.Show_modal_del = (titre, message, details, confirm) => { context.modal = titre; confirm(); };
   context.Send_to_API = (method, url, request, ok) => { context.call = { method, url, request }; ok(apiResponse); };
   return { context, elements };
 }

test('finds the changed lines of a proposal', () =>
 { const { context } = makeContext({ tech_id: 'TEST' });
   const diff = context.Dls_Diff_lines('A\nB\nC\nD', 'A\nX\nC\nD\nE');
   assert.deepEqual(Array.from(diff.changed), [1, 4]);
   assert.equal(diff.added, 2);
   assert.equal(diff.removed, 1);
 });

test('opens a proposal in the editor, highlights it, then rejects it', () =>
 { const { context } = makeContext({ tech_id: 'TEST' });
   context.Dls_Review_open('A\nX\nC', 'A\nB\nC');
   assert.equal(context.SourceCode.text, 'A\nX\nC');
   assert.deepEqual(context.SourceCode.highlighted, [1]);
   assert.equal(context.modal, undefined);
   context.Dls_Review_reject();
   assert.equal(context.SourceCode.text, 'A\nB\nC');
   assert.deepEqual(context.SourceCode.highlighted, []);
   assert.equal(context.DlsReview, null);
 });

test('asks before replacing a draft changed since the request', () =>
 { const { context } = makeContext({ tech_id: 'TEST' });
   context.Dls_Review_open('A\nX\nC', 'old draft');
   assert.equal(context.modal, 'Remplacer le brouillon ?');
   assert.equal(context.SourceCode.text, 'A\nX\nC');
 });

test('blocks renaming or editing the module while the draft is not saved', () =>
 { const { context } = makeContext({ tech_id: 'TEST' });
   const assistant = context.Dls_Assistant_context('TEST');
   assert.equal(assistant.check_action({ action: 'dls_rename' }), null);
   context.SourceCode.text = 'A\nB';
   assert.match(assistant.check_action({ action: 'dls_rename' }), /Enregistrez/);
   assert.match(assistant.check_action({ action: 'dls_set' }), /Enregistrez/);
   assert.equal(assistant.check_action({ action: 'dls_restart' }), null);
 });

test('sends the compilation log as error_log in the assistant context', () =>
 { const { context } = makeContext({ tech_id: 'TEST' });
   context.DlsIAErrorLog = 'Ligne 3: erreur';
   const data = context.Dls_Assistant_context('TEST').data();
   assert.equal(data.error_log, 'Ligne 3: erreur');
   assert.equal(Object.hasOwn(data, 'errorlog'), false);
 });

test('checks the reviewed draft as a dry run and reports errors returned with HTTP 200', () =>
 { const { context, elements } = makeContext({ tech_id: 'TEST', package: 'custom' },
     { dry_run: true, compil_status: true, error_count: 1, warning_count: 0, error_log: 'Ligne 3: erreur' });
   context.Dls_Review_open('A\nX\nC', 'A\nB\nC');
   assert.equal(elements.idDlsReviewCheck.disabled, false);
   context.Dls_Review_check();
   assert.deepEqual(JSON.parse(JSON.stringify(context.call.request)), { tech_id: 'TEST', sourcecode: 'A\nX\nC', dry_run: true });
   assert.match(elements.idDlsReviewResult.className, /alert-danger/);
   assert.match(elements.idDlsReviewResult.textContent, /1 erreur\(s\).*\nLigne 3: erreur/);
 });

test('never reports success when the API does not confirm the dry run', () =>
 { const { context, elements } = makeContext({ tech_id: 'TEST', package: '' },
     { compil_status: true, error_count: 0, warning_count: 0, error_log: '' });
   context.Dls_Review_open('A\nX\nC', 'A\nB\nC');
   context.Dls_Review_check();
   assert.match(elements.idDlsReviewResult.className, /alert-danger/);
   assert.doesNotMatch(elements.idDlsReviewResult.textContent, /Aucune erreur/);
 });

test('disables the check for modules built from a package', () =>
 { const { context, elements } = makeContext({ tech_id: 'TEST', package: 'Agent_gpiod' }, {});
   context.Dls_Review_open('A\nX\nC', 'A\nB\nC');
   assert.equal(elements.idDlsReviewCheck.disabled, true);
 });
