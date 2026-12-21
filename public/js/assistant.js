/* assistant.js — Assistant IA unique de la console.
 * Le panneau est global (index.html). Chaque page déclare son contexte avec Assistant_set_context, le routeur
 * remet le contexte général à chaque navigation. L'API (POST /assistant/chat) choisit les données transmises à l'IA
 * et valide les actions proposées; la console les fait confirmer puis appelle la route REST habituelle.
 */
 var AssistantContext = null;
 var AssistantStates = {};                                                /* Historique et conversation, par clé de contexte */
 var AssistantAbort = null;
 var AssistantHistoryMax = 20;
 var AssistantProvider = null;                      /* { domain, text } : fournisseur/modèle IA effectifs du domaine courant */

/******************************************* Découpe le flux Server-Sent Events ***********************************************/
 function IA_parse_sse ( buffer )
  { var events = [];
    var blocks = buffer.replace(/\r\n?/g, "\n").split("\n\n");
    var rest = blocks.pop();
    blocks.forEach ( function (block)
     { var name = "message", data = [];
       block.split("\n").forEach ( function (line)
        { if (line.startsWith("event:")) name = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        } );
       if (data.length) events.push ( { event: name, data: data.join("\n") } );
     } );
    return { events: events, rest: rest };
  }
/******************************************************************************************************************************/
/* IA_stream: Envoie une requête JSON à une route IA et relaie la réponse SSE (delta, done, error)                             */
/* handlers: delta(content), done(data), error(message), end() appelé dans tous les cas                                        */
/* Retour: AbortController permettant d'arrêter la requête                                                                    */
/******************************************************************************************************************************/
 function IA_stream ( url_path, json_request, handlers )
  { var controller = new AbortController();
    var idle_timer = null, timed_out = false, finished = false;
    function rearm ()                                       /* L'API envoie un ping toutes les 10s: 60s de silence = coupure */
     { clearTimeout ( idle_timer );
       idle_timer = setTimeout ( function () { timed_out = true; controller.abort(); }, 60000 );
     }
    function fail ( error )
     { finished = true;
       handlers.error ( error );
     }
    function handle ( event )
     { var data;
       try { data = JSON.parse(event.data); } catch (e) { return; }
       if (event.event == "delta" && data.content) handlers.delta ( data.content );
       else if (event.event == "done") { finished = true; handlers.done ( data ); }
       else if (event.event == "error") fail ( data.api_error || ("HTTP " + data.api_status) );
     }

    rearm ();
    fetch ( $ABLS_API + url_path,
     { method: "POST",
       headers: { "Content-Type": "application/json",
                  "Authorization": "Bearer " + Token,
                  "X-ABLS-DOMAIN": localStorage.getItem("domain_uuid") },
       body: JSON.stringify(json_request),
       signal: controller.signal,
     } )
    .then ( function (response)
     { rearm ();
       if (!(response.headers.get("Content-Type") || "").startsWith("text/event-stream"))
        { return response.text().then ( function (body)
           { var error;
             try { error = JSON.parse(body).api_error; } catch (e) { error = undefined; }
             fail ( error || ("HTTP " + response.status + " " + response.statusText) );
           } );
        }
       var reader = response.body.getReader();
       var decoder = new TextDecoder();
       var buffer = "";
       function pump ()
        { return reader.read().then ( function (chunk)
           { rearm ();
             buffer += decoder.decode ( chunk.value || new Uint8Array(), { stream: !chunk.done } );
             var parsed = IA_parse_sse ( chunk.done ? buffer + "\n\n" : buffer );
             buffer = parsed.rest;
             parsed.events.forEach ( handle );
             if (chunk.done || finished) { reader.cancel().catch(function(){}); return; }
             return pump ();
           } );
        }
       return pump ();
     } )
    .then ( function ()
     { if (!finished) fail ( "réponse interrompue" ); } )
    .catch ( function (error)
     { if (finished) return;
       if (error.name == "AbortError") fail ( timed_out ? "pas de réponse depuis 60s" : "requête arrêtée" );
       else fail ( "connexion impossible à l'API" );
     } )
    .finally ( function ()
     { clearTimeout ( idle_timer );
       handlers.end ();
     } );
    return controller;
  }

/********************************************* Contexte de la page courante ***************************************************/
/* context: { type, key, title, notice, placeholder, quick: [{label, message} | {label, placeholder}],                         */
/*            data() → champs du contexte envoyés à l'API, lus à chaque envoi,                                               */
/*            on_source(sourcecode, message, request_context), check_action(action) → raison d'un refus ou null,            */
/*            after_action(action) }                                                                                         */
 function Assistant_set_context ( context )
  { context = Object.assign ( { type: "general", title: "Assistant", quick: [],
                                notice: "Votre demande est envoyée %FOURNISSEUR%.",
                                placeholder: "Posez une question" }, context || {} );
    context.key = context.key || context.type;
    if (AssistantContext && AssistantContext.key == context.key) { AssistantContext = context; Assistant_render (); return; }
    if (AssistantAbort) AssistantAbort.abort();                         /* Une réponse en cours appartient à l'ancienne page */
    AssistantContext = context;
    Assistant_render ();
  }

 function Assistant_reset_context ()
  { Assistant_set_context ( null ); }

/********************************************* Fournisseur IA effectif du domaine *********************************************/
 function Assistant_provider_text ()
  { var domain = localStorage.getItem("domain_uuid");
    return (AssistantProvider && AssistantProvider.domain == domain) ? AssistantProvider.text : null;
  }

 function Assistant_load_provider ()
  { var domain = localStorage.getItem("domain_uuid");
    if (!domain || typeof Token == "undefined" || !Token) return;
    if (AssistantProvider && AssistantProvider.domain == domain) return;
    AssistantProvider = { domain: domain, text: null };               /* Un seul appel par domaine, repli générique si échec */
    Send_to_API ( "GET", "/assistant/status", null, function (Response)
     { var label = (Response.ia_provider == "ollama") ? "Ollama" : "Mistral";
       AssistantProvider = { domain: domain,
                             text: Response.ia_configured ? "à " + label + " (modèle " + Response.ia_model + ")"
                                                          : "à " + label + ", qui n'est pas encore configuré pour ce domaine" };
       Assistant_render ();
     }, function () { if (AssistantProvider && AssistantProvider.domain == domain && !AssistantProvider.text)
                       AssistantProvider = null;                                   /* Nouvel essai à la prochaine ouverture */
                    } );
  }

 function Assistant_notice_text ()
  { var provider = Assistant_provider_text() || "au fournisseur IA configuré pour ce domaine";
    return AssistantContext.notice.replace ( "%FOURNISSEUR%", provider );
  }

 function Assistant_state ()
  { var key = AssistantContext.key;
    if (!AssistantStates[key])
     { var conversation = document.createElement("div");
       conversation.className = "d-flex flex-column";
       AssistantStates[key] = { history: [], conversation: conversation };
     }
    return AssistantStates[key];
  }

 function Assistant_render ()
  { var panel = document.getElementById("idAssistantConversation");
    if (!panel || !AssistantContext) return;
    $("#idAssistantTitle").text(AssistantContext.title);
    $("#idAssistantNotice").text(Assistant_notice_text());
    $("#idAssistantPrompt").attr("placeholder", AssistantContext.placeholder);
    var quick = document.getElementById("idAssistantQuick");
    quick.replaceChildren();
    AssistantContext.quick.forEach ( function (item)
     { var button = document.createElement("button");
       button.type = "button";
       button.className = "btn btn-sm btn-outline-secondary";
       button.textContent = item.label;
       button.addEventListener("click", function ()
        { if (item.message) { Assistant_send ( item.message ); return; }
          $("#idAssistantPrompt").attr("placeholder", item.placeholder || AssistantContext.placeholder).trigger("focus");
        } );
       quick.appendChild(button);
     } );
    quick.classList.toggle("d-none", !AssistantContext.quick.length);
    panel.replaceChildren ( Assistant_state().conversation );
  }

 function Assistant_append ( role, text )
  { var message = document.createElement("div");
    message.className = "mb-2 p-2 rounded " + (role == "user" ? "bg-primary-subtle ms-4" :
                                               role == "error" ? "bg-danger-subtle text-danger-emphasis me-4" : "bg-body-secondary text-body border me-4");
    message.style.whiteSpace = "pre-wrap";
    message.textContent = text;
    Assistant_state().conversation.appendChild(message);
    message.scrollIntoView({ block: "nearest" });
    return message;
  }

 function Assistant_set_busy ( busy )
  { if (busy) $("#idAssistantSend").removeClass("btn-primary").addClass("btn-outline-danger").html('<i class="fas fa-stop"></i> Arrêter');
         else $("#idAssistantSend").removeClass("btn-outline-danger").addClass("btn-primary").html('<i class="fas fa-paper-plane"></i> Envoyer');
  }

 function Assistant_click_send ()
  { if (AssistantAbort) { AssistantAbort.abort(); return; }
    Assistant_send ();
  }
/********************************************* Texte en cours de réception, blocs de code masqués ****************************/
/* Le source proposé arrive dans le flux: il est présenté dans l'éditeur à la fin, pas déroulé dans la conversation.          */
 function Assistant_hide_code ( text )
  { var lines = text.split("\n"), shown = [], inside = false, count = 0;
    lines.forEach ( function (line)
     { if (/^\s*```/.test(line))
        { if (!inside) { inside = true; count = 0; return; }
          if (/^\s*```\s*$/.test(line)) { inside = false; shown.push("[bloc de code : " + count + " ligne(s)]"); return; }
        }
       if (inside) count++; else shown.push(line);
     } );
    if (inside) shown.push("[code en cours de rédaction : " + count + " ligne(s)…]");
    return shown.join("\n");
  }
/********************************************* Envoi d'un message dans le contexte courant ************************************/
 function Assistant_send ( quick_message )
  { if (!AssistantContext || AssistantAbort) return;
    var prompt = quick_message || $("#idAssistantPrompt").val().trim();
    if (!prompt) return;
    var context = AssistantContext;
    var state = Assistant_state();
    var request_context = Object.assign ( {}, context.data ? context.data() : {}, { type: context.type } );
    if (!quick_message) $("#idAssistantPrompt").val("");
    $("#idAssistantPrompt").attr("placeholder", context.placeholder);
    Assistant_append ( "user", prompt );
    var message = Assistant_append ( "assistant", "…" );
    var text = "";
    var json_request = { context: request_context, message: prompt, history: state.history.slice(-AssistantHistoryMax) };
    Assistant_set_busy ( true );
    AssistantAbort = IA_stream ( "/assistant/chat", json_request,
     { delta: function (content)
        { text += content;
          message.textContent = context.on_source ? Assistant_hide_code ( text ) : text;
          message.scrollIntoView({ block: "nearest" });
        },
       done: function (data)
        { var reply = data.reply || (data.sourcecode ? "Source complet proposé." : "Aucune réponse textuelle.");
          message.textContent = reply;
          if (data.sourcecode && context.on_source) context.on_source ( data.sourcecode, message, request_context );
          if (data.action) Assistant_add_action ( context, message, data.action );
          else if (data.action_error) Assistant_add_note ( message, "warning", "Action refusée : " + data.action_error );
          state.history.push ( { role: "user", content: prompt }, { role: "assistant", content: reply } );
          state.history = state.history.slice(-AssistantHistoryMax);
        },
       error: function (error)
        { if (!text) message.remove();
          var failed = document.createElement("div");
          failed.className = "mb-2 p-2 rounded bg-danger-subtle text-danger-emphasis me-4";
          failed.textContent = "Erreur IA : " + error;
          state.conversation.appendChild(failed);
        },
       end: function ()
        { AssistantAbort = null;
          Assistant_set_busy ( false );
        },
     } );
  }

 function Assistant_add_note ( message, level, text )
  { var note = document.createElement("div");
    note.className = "small mt-2 alert alert-" + level + " py-1 px-2 mb-0";
    note.textContent = text;
    message.append(note);
    return note;
  }
/********************************************* Actions proposées par l'assistant ***********************************************/
/* Chaque action validée par l'API est décrite ici: carte à confirmer puis appel de la route REST habituelle.                 */
 function Assistant_dls_label ( tech_id, shortname )
  { return tech_id + (shortname ? " (" + shortname + ")" : ""); }

 var AssistantActions =
  { dls_rename:
     { title: function (a) { return "Renommer " + Assistant_dls_label ( a.old_tech_id, a.shortname ) + " → " + a.new_tech_id; },
       details: function (a) { return "Les références " + a.old_tech_id + ": sont réécrites dans tous les modules D.L.S, " +
                                      "puis les modules concernés sont placés en file de recompilation."; },
       button: '<i class="fas fa-pen"></i> Renommer…', done_label: "Renommé", danger: true,
       confirm: function (a) { return [ "Renommer le module ?", "Etes-vous sur de vouloir renommer ce module D.L.S ?",
                                        a.old_tech_id + " → " + a.new_tech_id ]; },
       path: "/dls/rename",
       payload: function (a) { return { old_tech_id: a.old_tech_id, new_tech_id: a.new_tech_id }; },
       toast: function (a) { return "D.L.S " + a.old_tech_id + " renommé en " + a.new_tech_id; },
     },
    dls_enable:
     { title: function (a) { return (a.enable ? "Activer " : "Désactiver ") + Assistant_dls_label ( a.tech_id, a.shortname ); },
       details: function (a) { return a.enable ? "Le module sera exécuté par le moteur D.L.S."
                                               : "Le module ne sera plus exécuté par le moteur D.L.S."; },
       button: function (a) { return a.enable ? '<i class="fas fa-play"></i> Activer' : '<i class="fas fa-stop"></i> Désactiver…'; },
       done_label: function (a) { return a.enable ? "Activé" : "Désactivé"; },
       danger: function (a) { return !a.enable; },
       confirm: function (a) { return a.enable ? null : [ "Désactiver le module ?",
                                                          "Etes-vous sur de vouloir désactiver ce module D.L.S ?", a.tech_id ]; },
       path: "/dls/enable",
       payload: function (a) { return { tech_id: a.tech_id, enable: a.enable }; },
       toast: function (a) { return "D.L.S " + a.tech_id + (a.enable ? " activé" : " désactivé"); },
     },
    dls_restart:
     { title: function (a) { return "Redémarrer " + Assistant_dls_label ( a.tech_id, a.shortname ); },
       details: function () { return "Les bits internes du module sont remis à zéro."; },
       button: '<i class="fas fa-redo"></i> Redémarrer…', done_label: "Redémarré", danger: true,
       confirm: function (a) { return [ "Redémarrer le module ?", "Etes-vous sur de vouloir redémarrer ce module D.L.S ?", a.tech_id ]; },
       path: "/dls/restart",
       payload: function (a) { return { tech_id: a.tech_id }; },
       toast: function (a) { return "D.L.S " + a.tech_id + " redémarré"; },
     },
    dls_set:
     { title: function (a) { return "Modifier " + Assistant_dls_label ( a.tech_id, a.old_shortname ); },
       details: function (a)
        { var changes = [];
          if (a.shortname != a.old_shortname) changes.push ( "Nom court : " + a.old_shortname + " → " + a.shortname );
          if (a.name != a.old_name) changes.push ( "Description : " + a.old_name + " → " + a.name );
          if (a.page != a.old_page) changes.push ( "Synoptique : " + a.old_page + " → " + a.page );
          changes.push ( "Le module est ensuite recompilé." );
          return changes.join("\n");
        },
       button: '<i class="fas fa-edit"></i> Appliquer', done_label: "Modifié", danger: false,
       confirm: function () { return null; },
       path: "/dls/set",
       payload: function (a) { return { dls_id: a.dls_id, tech_id: a.tech_id, syn_id: a.syn_id, package: a.package,
                                        name: a.name, shortname: a.shortname }; },
       toast: function (a) { return "D.L.S " + a.tech_id + " modifié"; },
     },
  };

 AssistantActions.syn_create =
  { title: function (a) { return "Créer " + a.libelle; },
    details: function (a) { return "Page : " + a.page + " · parent : " + a.parent_page +
                                  ". Aucun D.L.S requis. Vérifiez le formulaire avant de créer le synoptique."; },
    button: "Ouvrir le formulaire", done_label: "Formulaire ouvert", danger: false,
    confirm: function () { return null; },
    open: function (a) { SYN_Add ( a.parent_id, a.page, a.libelle ); }
  };
 AssistantActions.syn_set =
  { title: function (a) { return "Modifier " + a.page; },
    details: function (a)
     { var changes = [];
       if (a.new_libelle !== undefined) changes.push ( "Libellé : " + a.libelle + " → " + a.new_libelle );
       if (a.new_page !== undefined) changes.push ( "Page : " + a.page + " → " + a.new_page );
       if (a.new_parent_id !== undefined) changes.push ( "Parent : " + (a.parent_page || "#" + a.parent_id) + " → " + a.new_parent_page );
       return changes.join("\n");
     },
    button: "Modifier…", done_label: "Modifié", danger: false,
    confirm: function (a) { return [ "Modifier ce synoptique ?", "Vérifiez les modifications proposées.", a.page ]; },
    path: "/syn/set",
    payload: function (a)
     { var result = { syn_id: a.syn_id };
       if (a.new_libelle !== undefined) result.libelle = a.new_libelle;
       if (a.new_page !== undefined) result.page = a.new_page;
       if (a.new_parent_id !== undefined) result.parent_id = a.new_parent_id;
       return result;
     },
    toast: function (a) { return "Synoptique " + a.page + " modifié"; },
  };
 AssistantActions.syn_delete =
  { title: function (a) { return "Supprimer " + a.page; },
    details: function (a)
     { return "Les éléments directement rattachés remonteront au parent actuel. Les associations caméra déjà présentes ne seront pas dupliquées."; },
    button: "Supprimer…", done_label: "Supprimé", danger: true, typed: true,
    typed_value: function (a) { return a.page; },
    confirm: function (a) { return [ "Supprimer ce synoptique ?", "Les éléments directement rattachés remonteront au parent.", a.page ]; },
    method: "DELETE", path: "/syn/delete",
    payload: function (a) { return { syn_id: a.syn_id }; },
    toast: function (a) { return "Synoptique " + a.page + " supprimé"; },
  };

 function Assistant_agent_action ( label, path, details )
  { return { title: function (a) { return label + " " + a.agent_tech_id; },
             details: function (a) { return a.agent_classe + " · serveur " + a.server_tech_id + ". " + details; },
             button: label + "…", done_label: "Demande envoyée", danger: true,
             confirm: function (a) { return [ label + " cet agent ?", details, a.agent_tech_id + " · " + a.server_tech_id ]; },
             path: path,
             payload: function (a) { return { agent_tech_id: a.agent_tech_id }; },
             toast: function (a) { return "Demande envoyée pour " + a.agent_tech_id; } };
  }

 AssistantActions.agent_restart = Assistant_agent_action ( "Redémarrer", "/agent/restart",
   "Une demande de redémarrage sera envoyée ; l'état devra être vérifié ensuite." );
 AssistantActions.agent_start = Assistant_agent_action ( "Démarrer", "/agent/start",
   "Une demande de démarrage sera envoyée sans changer l'activation." );
 AssistantActions.agent_stop = Assistant_agent_action ( "Arrêter", "/agent/stop",
   "Une demande d'arrêt sera envoyée sans désactiver l'agent." );
 AssistantActions.agent_test = Assistant_agent_action ( "Tester", "/agent/test", "Une demande de test sera envoyée." );
 AssistantActions.agent_enable = Assistant_agent_action ( "Modifier l'activation de", "/agent/enable",
   "L'état d'activation sera modifié et une commande sera envoyée." );
 AssistantActions.agent_enable.title = function (a) { return (a.enable ? "Activer " : "Désactiver ") + a.agent_tech_id; };
 AssistantActions.agent_enable.details = function (a)
  { return a.agent_classe + " · serveur " + a.server_tech_id + ". " +
           (a.enable ? "L'agent sera activé et son démarrage demandé." : "L'agent sera désactivé et son arrêt demandé."); };
 AssistantActions.agent_enable.payload = function (a) { return { agent_tech_id: a.agent_tech_id, enable: a.enable }; };
 AssistantActions.agent_log_level = Assistant_agent_action ( "Changer les logs de", "/agent/log_level",
   "Le niveau de journalisation sera modifié." );
 AssistantActions.agent_log_level.details = function (a)
  { return a.agent_classe + " · serveur " + a.server_tech_id + ". Niveau : " + a.old_log_level + " → " + a.log_level; };
 AssistantActions.agent_log_level.payload = function (a) { return { agent_tech_id: a.agent_tech_id, log_level: a.log_level }; };
 AssistantActions.agent_delete = Assistant_agent_action ( "Supprimer", "/agent/delete",
   "L'agent et son D.L.S associé seront supprimés ; son arrêt sera demandé." );
 AssistantActions.agent_delete.details = function (a)
  { return a.agent_classe + " · serveur " + a.server_tech_id + ". D.L.S associé : " + a.dls_count +
           " ; mappings concernés : " + a.mappings_count + " ; modules qui le référencent : " + a.references_count +
           ". Le D.L.S et ses données liées seront supprimés. Les mappings et références peuvent subsister."; };
 AssistantActions.agent_delete.method = "DELETE";
 AssistantActions.agent_delete.typed = true;
 AssistantActions.agent_delete.done_label = "Supprimé";
 AssistantActions.agent_delete.payload = function (a)
  { return { agent_tech_id: a.agent_tech_id, expected_agent_classe: a.agent_classe, expected_server_tech_id: a.server_tech_id,
             dls_count: a.dls_count, mappings_count: a.mappings_count, references_count: a.references_count }; };
 AssistantActions.agent_create =
  { title: function (a) { return "Créer " + a.agent_tech_id + " (" + a.classe + ")"; },
    details: function (a) { return "Ouvre le formulaire existant" + (a.server_tech_id ? " sur " + a.server_tech_id : "") +
                                  ". Vérifiez le serveur et saisissez les secrets uniquement dans ce formulaire."; },
    button: "Ouvrir le formulaire", done_label: "Formulaire ouvert", danger: false,
    confirm: function () { return null; },
    open: function (a) { AGENT_Create ( a.classe, a.agent_tech_id, a.server_uuid ); }
  };

 function Assistant_action_value ( value, action )
  { return typeof value == "function" ? value ( action ) : value; }

 function Assistant_add_action ( context, message, action )
  { var def = AssistantActions[action.action];
    if (!def) return;
    var card = document.createElement("div");
    card.className = "border border-primary rounded p-2 mt-2 bg-body";
    var title = document.createElement("div");
    title.className = "fw-semibold";
    title.textContent = def.title ( action );
    var details = document.createElement("div");
    details.className = "small text-body-secondary mt-1";
    details.style.whiteSpace = "pre-line";
    details.textContent = def.details ( action );
    var button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-sm mt-2 " + (Assistant_action_value ( def.danger, action ) ? "btn-outline-danger" : "btn-outline-primary");
    button.innerHTML = Assistant_action_value ( def.button, action );
    button.addEventListener("click", function ()
     { var refused = context.check_action ? context.check_action ( action ) : null;
       if (refused) { Show_Error ( refused ); return; }
       var confirm = def.confirm ( action );
       if (!confirm) { Assistant_run_action ( context, action, button ); return; }
       if (def.typed)
        { var typed_value = def.typed_value ? def.typed_value ( action ) : action.agent_tech_id;
          Show_modal_del ( confirm[0], confirm[1], confirm[2],
                           function () { if ($("#idAssistantConfirmAgent").val() === typed_value)
                                            Assistant_run_action ( context, action, button ); },
                           { html: "<label for='idAssistantConfirmAgent' class='form-label'>Saisissez l'identifiant pour confirmer</label>" +
                                   "<input id='idAssistantConfirmAgent' class='form-control' autocomplete='off'>" } );
          $("#idModalDelValider").prop("disabled", true);
          $("#idAssistantConfirmAgent").on("input", function ()
           { $("#idModalDelValider").prop("disabled", $(this).val() !== typed_value); });
          $("#idModalDel").one("hidden.bs.modal", function () { $("#idModalDelValider").prop("disabled", false); });
        }
       else Show_modal_del ( confirm[0], confirm[1], confirm[2], function () { Assistant_run_action ( context, action, button ); } );
     });
    card.append(title, details, button);
    message.append(card);
  }

 function Assistant_run_action ( context, action, button )
  { var def = AssistantActions[action.action];
    if (AssistantContext.key != context.key) { Show_Error ( "La page a changé. Renouvelez votre demande." ); return; }
    if (def.open) { def.open ( action ); return; }
    button.disabled = true;
    Send_to_API ( def.method || "POST", def.path, def.payload ( action ), function ()
     { button.innerHTML = '<i class="fas fa-check"></i> ' + Assistant_action_value ( def.done_label, action );
       Show_toast_ok ( def.toast ( action ) );
       if (context.after_action && AssistantContext.key == context.key) context.after_action ( action );
     }, function () { button.disabled = false; } );
  }

 $(function ()
  { $("#idAssistantPrompt").on("keydown", function(event)
     { if (event.key == "Enter" && (event.ctrlKey || event.metaKey)) Assistant_send(); });
    $("#idAssistantPanel").on("show.bs.offcanvas", Assistant_load_provider);
    if (!AssistantContext) Assistant_reset_context ();
  });
