 function COMMAND_TEXT_Refresh ( )
  { $('#idTableTXT').DataTable().ajax.reload(null, false);
  }
/********************************************* Appelé au chargement de la page ************************************************/
 function Load_page ()
  { $('#idTableTXT').DataTable(
       { pageLength : 50,
         fixedHeader: true,
         paging: false,
         ajax: {	url : $ABLS_API+"/trigger/list",	type : "GET", dataSrc: "triggers",
                 error: function ( xhr, status, error ) { Show_shell_error(xhr.statusText); },
               },

         columns:
          [ { "data": "map_sms", "title":"Texte Source", "className": "align-middle text-center", "render": $.fn.dataTable.render.text() },
            { "data": "tech_id", "title":"Module DLS", "render": $.fn.dataTable.render.text() },
            { "data": "acronyme", "title":"Trigger", "render": $.fn.dataTable.render.text() },
            { "data": "libelle", "title":"Libellé", "render": $.fn.dataTable.render.text() },
          ],
         /*order: [ [0, "desc"] ],*/
       }
     );

  }
/*----------------------------------------------------------------------------------------------------------------------------*/
