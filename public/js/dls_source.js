 var Dls;
 var SourceCode;
 var DlsIAErrorlog = "";
 var DlsSavedSource = null;                                         /* Dernier source chargé ou enregistré (compilé) */

 function Go_to_messages ()
  { vars = window.location.pathname.split('/');
    Redirect ( "/messages/"+Dls.tech_id );
  }
 function Go_to_source ()
  { Redirect ( "/dls/"+Dls.tech_id );
  }
 function Go_to_dls_monitor ()
  { Redirect ( "/dls/monitor/"+Dls.tech_id );
  }

 function Dls_IA_uses_package ()
  { return !!(Dls && Dls.package && Dls.package.toLowerCase() != "custom"); }
/****************************************** Lignes modifiées entre deux sources ***********************************************/
/* Sortie: { changed: index des lignes de new_text absentes de old_text, added, removed }                                      */
 function Dls_Diff_lines ( old_text, new_text )
  { var a = old_text.split("\n"), b = new_text.split("\n");
    var start = 0;
    while (start < a.length && start < b.length && a[start] == b[start]) start++;
    var end_a = a.length, end_b = b.length;
    while (end_a > start && end_b > start && a[end_a-1] == b[end_b-1]) { end_a--; end_b--; }
    var n = end_a - start, m = end_b - start, changed = [], common = 0;
    if (n * m > 4000000)                                                      /* Trop grand pour la LCS: tout le bloc change */
     { for (var line = start; line < end_b; line++) changed.push(line);
       return { changed: changed, added: m, removed: n };
     }
    var lcs = [];                                                       /* lcs[i][j]: LCS de a[start+i..end_a[ et b[start+j..end_b[ */
    for (var i = n; i >= 0; i--)
     { lcs[i] = new Uint32Array(m + 1);
       if (i == n) continue;
       for (var j = m - 1; j >= 0; j--)
        lcs[i][j] = (a[start+i] == b[start+j]) ? lcs[i+1][j+1] + 1 : Math.max ( lcs[i+1][j], lcs[i][j+1] );
     }
    var x = 0, y = 0;
    while (y < m)
     { if (x < n && a[start+x] == b[start+y]) { x++; y++; common++; }
       else if (x < n && lcs[x+1][y] >= lcs[x][y+1]) x++;
       else { changed.push(start+y); y++; }
     }
    return { changed: changed, added: m - common, removed: n - common };
  }
/****************************************** Proposition de source dans la conversation ****************************************/
 function Dls_IA_add_proposal ( sourcecode, message, request_context )
  { var diff = Dls_Diff_lines ( request_context.sourcecode, sourcecode );
    var note = document.createElement("div");
    note.className = "small mt-2 border border-primary rounded p-2 bg-body";
    var summary = document.createElement("div");
    summary.textContent = "Source proposé : " + diff.added + " ligne(s) ajoutée(s) ou modifiée(s), " +
                          diff.removed + " retirée(s) ou modifiée(s).";
    var open = document.createElement("button");
    open.type = "button";
    open.className = "btn btn-sm btn-outline-primary mt-2";
    open.innerHTML = '<i class="fas fa-eye"></i> Voir dans l’éditeur';
    open.addEventListener("click", function () { Dls_Review_open ( sourcecode, request_context.sourcecode ); });
    note.append(summary, open);
    message.append(note);
  }
/****************************************** Revue d'une proposition dans l'éditeur ********************************************/
 var DlsReview = null;                                     /* { previous: brouillon avant la revue, lines: lignes surlignées } */

 function Dls_Review_open ( sourcecode, sent_source )
  { if (!SourceCode) return;
    if (SourceCode.getDoc().getValue() != sent_source)
     { Show_modal_del ( "Remplacer le brouillon ?",
                        "Le source de l’éditeur a changé depuis la demande à l’assistant.",
                        "La proposition remplacera vos dernières modifications. Elles restent récupérables avec Rejeter ou Ctrl-Z.",
                        function () { Dls_Review_apply ( sourcecode ); } );
       return;
     }
    Dls_Review_apply ( sourcecode );
  }

 function Dls_Review_apply ( sourcecode )
  { var doc = SourceCode.getDoc();
    var current = doc.getValue();
    var previous = DlsReview ? DlsReview.previous : current;
    Dls_Review_clear ();
    var diff = Dls_Diff_lines ( current, sourcecode );
    var last = doc.lastLine();
    doc.replaceRange ( sourcecode, CodeMirror.Pos(doc.firstLine(), 0), CodeMirror.Pos(last, doc.getLine(last).length), "+input" );
    DlsReview = { previous: previous, lines: [] };
    diff.changed.forEach ( function (line)
     { DlsReview.lines.push ( SourceCode.addLineClass ( line, "background", "dls-ia-changed" ) ); } );
    if (diff.changed.length) SourceCode.scrollIntoView ( { line: diff.changed[0], ch: 0 }, 100 );
    $("#idDlsReviewSummary").text ( "Proposition de l’assistant affichée dans l’éditeur (" + diff.changed.length +
                                    " ligne(s) surlignée(s), " + diff.removed + " retirée(s) ou modifiée(s)). " +
                                    "Rien n’est enregistré tant que vous ne compilez pas." );
    $("#idDlsReviewResult").addClass("d-none").text("");
    var check = document.getElementById("idDlsReviewCheck");
    check.disabled = Dls_IA_uses_package();             /* L'API compile alors le source du package, pas le brouillon proposé */
    check.title = check.disabled ? "Module issu du package '" + Dls.package + "' : le brouillon ne peut pas être vérifié." : "";
    $("#idDlsReviewBanner").removeClass("d-none");
  }

 function Dls_Review_clear ()
  { if (DlsReview && SourceCode)
     DlsReview.lines.forEach ( function (handle) { SourceCode.removeLineClass ( handle, "background", "dls-ia-changed" ); } );
    DlsReview = null;
    $("#idDlsReviewBanner").addClass("d-none");
  }

 function Dls_Review_keep ()
  { Dls_Review_clear (); }

 function Dls_Review_reject ()
  { if (!DlsReview) return;
    var previous = DlsReview.previous;
    Dls_Review_clear ();
    var doc = SourceCode.getDoc();
    var last = doc.lastLine();
    doc.replaceRange ( previous, CodeMirror.Pos(doc.firstLine(), 0), CodeMirror.Pos(last, doc.getLine(last).length), "+input" );
  }

 function Dls_Review_check ()
  { Dls_IA_check_proposal ( SourceCode.getDoc().getValue(), document.getElementById("idDlsReviewCheck"),
                            document.getElementById("idDlsReviewResult") );
  }
/****************************************** Vérifie un source proposé sans l'enregistrer **************************************/
 function Dls_IA_check_proposal ( sourcecode, button, result )
  { var json_request = { tech_id: Dls.tech_id, sourcecode: sourcecode, dry_run: true };
    function show ( level, text )
     { result.className = "small mt-2 alert py-1 px-2 mb-0 w-100 alert-" + level;
       result.textContent = text;
     }
    button.disabled = true;
    show ( "info", "Vérification en cours…" );
    Send_to_API ( "POST", "/dls/compil", json_request, function(Response)
     { button.disabled = false;
       if (!Response || Response.dry_run !== true)                       /* Ne jamais présenter un autre résultat comme un essai */
        { show ( "danger", "Réponse inattendue de l'API : vérification sans enregistrement non confirmée." ); return; }
       var errorlog = (Response.errorlog || "").trim();
       if (!Response.compil_status) show ( "danger", "Vérification impossible.\n" + errorlog );
       else if (Response.error_count)
        show ( "danger", Response.error_count + " erreur(s), " + (Response.warning_count || 0) + " avertissement(s) :\n" + errorlog );
       else if (Response.warning_count) show ( "warning", Response.warning_count + " avertissement(s) :\n" + errorlog );
       else show ( "success", "Aucune erreur. Le module n'a pas été enregistré ni compilé." );
     }, function(xhr)
     { button.disabled = false;
       var Response;
       try { Response = JSON.parse(xhr.responseText); } catch (e) { Response = undefined; }
       show ( "danger", "Vérification impossible : " + ((Response && (Response.errorlog || Response.api_error)) || ("HTTP " + xhr.status)) );
     } );
  }
/****************************************** Contexte de l'assistant pour ce module ********************************************/
 function Dls_Assistant_context ( tech_id )
  { return {
       type: "dls_editor",
       key: "dls_editor:" + tech_id,
       title: "Assistant — D.L.S " + tech_id,
       notice: "Le source de l’éditeur, les erreurs de compilation et votre demande sont envoyés %FOURNISSEUR%. " +
               "Les propositions de code s’ouvrent dans l’éditeur, à garder ou rejeter. Actions sur ce module, après " +
               "confirmation : renommer, activer, désactiver, redémarrer, changer son nom, sa description ou son synoptique.",
       placeholder: "Posez une question ou décrivez la modification souhaitée",
       quick: [ { label: "Expliquer", message: "Explique le fonctionnement de ce module et ses principaux mnémoniques." },
                { label: "Corriger les erreurs", message: "Corrige les erreurs de compilation récentes en conservant le comportement voulu." },
                { label: "Modifier…", placeholder: "Décrivez la modification souhaitée" } ],
       data: function ()
        { return { tech_id: Dls ? Dls.tech_id : tech_id, sourcecode: SourceCode ? SourceCode.getDoc().getValue() : "",
                   errorlog: DlsIAErrorlog };
        },
       on_source: Dls_IA_add_proposal,
       check_action: function (action)
        { if ((action.action == "dls_rename" || action.action == "dls_set") &&
              (DlsReview || !SourceCode || SourceCode.getDoc().getValue() != DlsSavedSource))
           return "Enregistrez (Compiler) ou annulez vos modifications avant de modifier le module.";
          return null;
        },
       after_action: function (action)
        {      if (action.action == "dls_rename") Redirect ( "/dls/" + action.new_tech_id );
          else if (action.action == "dls_set") Redirect ( "/dls/" + action.tech_id );
        },
     };
  }
/********************************************* Appelé au chargement de la page ************************************************/
 function Dls_Restart ()
  { var json_request =
     { tech_id : Dls.tech_id,
     };

    Send_to_API ( "POST", "/dls/restart", json_request, function(Response)
     { Show_toast_ok ( "DLS "+ Dls.tech_id + " re-starté." ); }, null );
  }
/********************************************* Appelé au chargement de la page ************************************************/
 function Dls_Compiler_valider ()
  { var json_request =
     { tech_id : Dls.tech_id,
       sourcecode: SourceCode.getDoc().getValue(),
     };
    Dls.nbr_ligne = SourceCode.lineCount();

    Send_to_API ( "POST", "/dls/compil", json_request, function(Response)
     { DlsSavedSource = json_request.sourcecode;
       Dls_Review_clear ();
       $("#idErrorLog").html(Response.errorlog.replace(/(?:\r\n|\r|\n)/g, '<br>'));
       DlsIAErrorlog = Response.errorlog || "";
       $("#idErrorLog").removeClass("alert-info alert-warning alert-danger alert-success");
            if (Response.error_count)   { $("#idErrorLog").addClass("alert-danger"); }                               /* Error */
       else if (Response.warning_count) { $("#idErrorLog").addClass("alert-warning"); }                                 /* OK */
       else { $("#idErrorLog").addClass("alert-success").html("No error"); }
     }, null );
  }
/********************************************* Appelé au chargement de la page ************************************************/
 function Dls_Compiler ()
  { if (SourceCode.getDoc().getValue().length == 0)
     { Show_Error ( "Un plugin vide n'est pas autorisé" );
       return;
     }

    if (Dls.nbr_ligne <= 50) { Dls_Compiler_valider (); return; }
    var min = Dls.nbr_ligne * 0.8;
    var max = Dls.nbr_ligne * 1.2;
    if (SourceCode.lineCount() < min || SourceCode.lineCount() > max)
     { Show_modal_del ( "Confirmation de compilation",
                        "Beaucoup de lignes ont été modifiées. Etes-vous sûr d'appliquer ces changements ?",
                        "Nombre de lignes avant édition: "+ Dls.nbr_ligne +". Après édition: " + SourceCode.lineCount() + ".",
                        function () { Dls_Compiler_valider(); } );
       return;
     }
    else Dls_Compiler_valider ();
  }
/********************************************* Appelé au chargement de la page ************************************************/
 function Load_page ()
  { vars = window.location.pathname.split('/');
    if (vars[2] == null) Redirect ("/dls");

    CodeMirror.defineSimpleMode("myDLSLangage", { start: myDLSLangageRegex });
    SourceCode = CodeMirror.fromTextArea( document.getElementById("idSourceCode"),
                                          { mode: "myDLSLangage", lineNumbers: true, theme: "material" }
                                        );
    SourceCode.setSize( null, "100%");
    Dls = null;
    DlsReview = null;
    DlsSavedSource = null;
    Assistant_set_context ( Dls_Assistant_context ( vars[2] ) );

    Send_to_API ( "GET", "/dls/source", "tech_id="+vars[2], function(Response)
     { Set_page_context ( "Edition D.L.S (#"+Response.dls_id+") - " + Response.tech_id + " - " + Response.shortname );
       $("#idSourceSynoptique").empty().append( $("<a>").attr("href", "/atelier/"+Response.page).attr("target","_blank").text(Response.page) );
       SourceCode.getDoc().setValue(Response.sourcecode);
       DlsSavedSource = Response.sourcecode;
       DlsIAErrorlog = Response.errorlog || "";
       $("#idErrorLog").html(Response.errorlog.replace(/(?:\r\n|\r|\n)/g, '<br>'));
            if (Response.error_count)   { $("#idErrorLog").addClass("alert-danger"); }                        /* Error */
       else if (Response.warning_count) { $("#idErrorLog").addClass("alert-warning"); }                          /* OK */
       else $("#idErrorLog").addClass("alert-success").html("No error");
       Dls = Response; /* Sauvegarde de la reponse */
     }, null);
  }
/*----------------------------------------------------------------------------------------------------------------------------*/
