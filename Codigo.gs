// =====================================================================
// Bot "alertas-sanitarias-invima-hdv"
// Servicio Farmaceutico - Hospital Departamental de Villavicencio E.S.E.
// Vigila las alertas sanitarias de INVIMA (medicamentos y dispositivos
// medicos) y publica las relevantes en el grupo de WhatsApp via GREEN-API.
//
// Funciones publicas (orden de puesta en marcha):
//   inicializarHoja() -> cargaInicial() -> probarSinEnviar() -> instalarDisparadores()
// Operacion: revisarAlertas() y resumenSemanal() (por disparador). La encuesta de socializacion
// despues de cada alerta esta apagada desde el 23/12/2026 (ver ENCUESTA_ACTIVA).
// Diagnostico (sin WhatsApp): probarAcceso(), volcarMuestraHtml(), vistaPrevia(), diagnosticarImagenesPdf().
// IA (archivo IA.gs): lectura del PDF de cada alerta nueva con la API de Claude; prueba con probarIa().
// =====================================================================

var TZ = "America/Bogota";
var USER_AGENT = "HDV-ESE-ServicioFarmaceutico-AlertasINVIMA/1.0 (Apps Script; Villavicencio, Colombia)";
var BASE_INVIMA = "https://www.invima.gov.co";
var BASE_INVIMA_ANTERIOR = "https://app.invima.gov.co"; // sitio Drupal, reemplazado el 22/10/2026

var MAX_PAGINAS_REVISION = 3;   // el listado trae 8 items por pagina; se sigue a la siguiente solo si toda la pagina es nueva
var MAX_MENSAJES = 10;           // por ejecucion; si hay mas, un solo mensaje agrupado
// Desde el 22/10/2026 (decision del referente) se envian todas las alertas nuevas, tambien las BAJA,
// en la revision en que se detectan. Con false, las BAJA vuelven a quedar solo para el resumen del lunes.
var ENVIAR_BAJA = true;
// La encuesta de socializacion va solo despues de las ALTA y MEDIA.
var ENCUESTA_EN_BAJA = false;

// Encuesta de socializacion: despues de cada alerta enviada de forma individual se envia una
// encuesta de WhatsApp (sendPoll) para que cada servicio confirme que la recibio y socializo.
// WhatsApp exige al menos 2 opciones. No se envia con el mensaje agrupado (> MAX_MENSAJES).
// Apagada el 23/12/2026 por decision del referente, en medicamentos y en dispositivos: cada alerta es un solo mensaje.
var ENCUESTA_ACTIVA = false;
var OPCIONES_ENCUESTA = [
  [0x2705, "S\u00ed"],
  [0x274C, "No"]
];

// Foto del producto (extraida del PDF) con el texto de la alerta al pie. Solo MED: en el
// diagnostico de 80 alertas, 39 de 40 de medicamentos traen foto; las de DM solo la plantilla.
var FOTO_EN_ALERTAS = true;
var FUENTES_CON_FOTO = ["MED"];
// Fuentes cuya foto se busca en los anexos PDF de la pagina de detalle (comunicado del fabricante):
// en DM el PDF de la alerta solo trae la plantilla (decision del referente, 17/12/2026).
var FUENTES_FOTO_ANEXO = ["DM"];
var MAX_ANEXOS_FOTO = 2;      // anexos revisados por alerta
var MAX_KB_ANEXO = 5000;      // anexos mas pesados no se analizan
var MAX_CARACTERES_PIE = 1024;    // si el texto es mas largo, la alerta sale solo como texto
var ESPERA_MENSAJES_MS = 2000;   // entre mensajes de WhatsApp
var DIAS_REINTENTO = 3;          // dias en que se reintenta una alerta que no salio (0 = no reintentar)
var ESPERA_FUENTES_MS = 1500;    // entre descargas a INVIMA
var ESPERA_DETALLE_MS = 700;     // entre paginas de detalle de alertas nuevas
// Pagina de detalle de cada alerta NUEVA (sitio Odoo, analizada el 30/10/2026): registro sanitario,
// titular, lote/serial, ID interno, programa y recomendaciones para IPS. Solo HTML; el PDF no se lee.
var LEER_DETALLE = true;
var MAX_RECOMENDACION = 350;     // caracteres de la recomendacion para IPS en el mensaje
// El referente prefiere el mensaje corto: solo la ficha del producto (registro sanitario, lote/serial,
// titular). La recomendacion para IPS se lee y se puede mostrar con true.
var MOSTRAR_RECOMENDACION_IPS = false;
var MAX_BAJA_RESUMEN = 40;       // titulos BAJA listados en el resumen semanal
var LONGITUD_MIN_TERMINO = 4;    // Listado Terapeutico y Vigilancia: evita coincidencias espurias con nombres cortos
var LONGITUD_MIN_LOTE = 5;       // lotes de al menos 5 caracteres y con algun digito
var PROPORCION_MAX_FOTO = 5;     // mas alargadas son franjas de encabezado (1649x195 = 8,5); fotos hasta 885x282 = 3,1
var MAX_MS_DIAGNOSTICO = 270000; // diagnosticarImagenesPdf se detiene a los 4,5 min (limite de 6)

// Prefijos de LoteSerial que no identifican a un laboratorio o fabricante concreto.
var LABORATORIOS_GENERICOS = ["GLOBAL", "LIFE", "AMERICAN", "GOLDEN", "MEDICAL", "PHARMA", "FARMA", "PLUS", "MICRO",
  "LABORATORIOS", "HUMAN", "NEXT", "ALFA", "DELTA", "ARGON", "PRECISION", "WELL", "MAX", "SEVEN", "EVER", "WINNER"];
var HORAS_REVISION = [6, 10, 14, 18];

var COL_ENVIADO = 12; // columna "enviado" en Historico

// Fuentes por defecto. En operacion se leen de la pestana Config_Fuentes.
// Sitio nuevo (Odoo, 22/10/2026): un solo listado filtrado por direccion: da alimentos,
// dm medicamentos, dd dispositivos medicos, dc cosmeticos. ALI y COS estan definidas pero inactivas:
// el referente decidio (30/10/2026) que el bot cubre solo medicamentos y dispositivos medicos. Si algun
// dia se activa una, correr antes cargaInicialFuente(...) para no enviar su historico.
var FUENTES_DEFECTO = [
  { fuente: "MED", url: BASE_INVIMA + "/alertas-sanitarias?direccion=dm" },
  { fuente: "DM", url: BASE_INVIMA + "/alertas-sanitarias?direccion=dd" },
  { fuente: "ALI", url: BASE_INVIMA + "/alertas-sanitarias?direccion=da" },
  { fuente: "COS", url: BASE_INVIMA + "/alertas-sanitarias?direccion=dc" }
];
var DIRECCION_FUENTE = { MED: "dm", DM: "dd", ALI: "da", COS: "dc" };
var FUENTES_INACTIVAS = ["ALI", "COS"]; // definidas pero no aplican al HDV

// URLs del sitio anterior que pueden seguir en Config_Fuentes: se traducen a las nuevas.
var MIGRACION_URLS = [
  [/\/alertas\/medicamentos-productos-biologicos/i, BASE_INVIMA + "/alertas-sanitarias?direccion=dm"],
  [/\/alertas\/dispositivos-medicos/i, BASE_INVIMA + "/alertas-sanitarias?direccion=dd"]
];

// Pagina indice, usada solo en la prueba de acceso para descubrir rutas.
var URL_INDICE_ALERTAS = BASE_INVIMA + "/alertas-sanitarias";

var REGEX_PDF_ALERTA = /ckfinder\/userfiles\/files\/ALERTAS[^"']+\.pdf/gi;

// El listado DM tambien publica informes de seguridad en otra carpeta
// (INFORMES DE SEGURIDAD/...), con numeracion propia (verificado 2026-10-20).
var REGEX_PDF_LISTADO = /ckfinder\/userfiles\/files\/(?:ALERTAS|INFORMES)[^"']+\.pdf/gi;

var ENCABEZADOS = {
  Config_Fuentes: ["fuente", "url", "activa"],
  Historico: ["clave", "fuente", "numero", "anio", "titulo", "tipo", "fecha_publicada", "url_pdf",
    "fecha_deteccion", "nivel", "coincidencia", "enviado", "registro_sanitario", "lote_serial", "titular", "id_invima", "ia_motivo", "ia_lotes", "ia_tokens"],
  Listado_Terapeutico: ["codigo", "descripcion", "principio_activo", "marca", "tipo", "subgrupo", "lote", "laboratorio"],
  Reglas: ["termino", "nivel", "motivo"],
  Vigilancia: ["principio_activo", "motivo"],
  Log: ["fecha", "fuente", "leidos", "nuevos", "enviados", "estado", "error"]
};

var PRECARGA = {
  // ALI y COS quedan inactivas: no aplican al HDV (decision del referente, 30/10/2026).
  Config_Fuentes: FUENTES_DEFECTO.map(function(f) { return [f.fuente, f.url, FUENTES_INACTIVAS.indexOf(f.fuente) >= 0 ? "NO" : "SI"]; }),
  Reglas: [
    ["FALSIFICACIÓN", "MEDIA", ""], ["FALSIFICADO", "MEDIA", ""], ["FRAUDULENTO", "MEDIA", ""], ["LOTE", "MEDIA", ""],
    ["RETIRO", "MEDIA", ""], ["RECALL", "MEDIA", ""], ["CALIDAD", "MEDIA", ""], ["CONTAMINACIÓN", "MEDIA", ""],
    ["INFORME DE SEGURIDAD", "MEDIA", ""], ["DESABASTECIMIENTO", "MEDIA", ""],
    ["COMERCIO ELECTRÓNICO", "BAJA", ""], ["SUPLEMENTO", "BAJA", ""], ["HOMEOPÁTICO", "BAJA", ""], ["CBD", "BAJA", ""],
    // Medicamentos comerciales de uso frecuente: ALTA aunque no esten en Listado_Terapeutico.
    ["DOLEX", "ALTA", "Uso frecuente"], ["ADVIL", "ALTA", "Uso frecuente"], ["ASPIRINA", "ALTA", "Uso frecuente"], ["NOXPIRIN", "ALTA", "Uso frecuente"],
    ["SEVEDOL", "ALTA", "Uso frecuente"], ["APRONAX", "ALTA", "Uso frecuente"], ["VOLTAREN", "ALTA", "Uso frecuente"], ["DOLOFEN", "ALTA", "Uso frecuente"],
    ["WINADEINE", "ALTA", "Uso frecuente"], ["ZALDIAR", "ALTA", "Uso frecuente"], ["TRAMAL", "ALTA", "Uso frecuente"], ["BUSCAPINA", "ALTA", "Uso frecuente"],
    ["ALKA-SELTZER", "ALTA", "Uso frecuente"], ["MAREOL", "ALTA", "Uso frecuente"], ["BISOLVON", "ALTA", "Uso frecuente"], ["ENTEROGERMINA", "ALTA", "Uso frecuente"],
    ["PEDIALYTE", "ALTA", "Uso frecuente"], ["ELECTROLIT", "ALTA", "Uso frecuente"], ["NEXIUM", "ALTA", "Uso frecuente"], ["ENSURE", "ALTA", "Uso frecuente"],
    ["GLUCERNA", "ALTA", "Uso frecuente"], ["AUGMENTIN", "ALTA", "Uso frecuente"], ["ROCEPHIN", "ALTA", "Uso frecuente"], ["KLARICID", "ALTA", "Uso frecuente"],
    ["ZITROMAX", "ALTA", "Uso frecuente"], ["XARELTO", "ALTA", "Uso frecuente"], ["ELIQUIS", "ALTA", "Uso frecuente"], ["PLAVIX", "ALTA", "Uso frecuente"],
    ["CRESTOR", "ALTA", "Uso frecuente"], ["GLUCOPHAGE", "ALTA", "Uso frecuente"], ["EUTIROX", "ALTA", "Uso frecuente"], ["LANTUS", "ALTA", "Uso frecuente"],
    ["TOUJEO", "ALTA", "Uso frecuente"], ["NOVORAPID", "ALTA", "Uso frecuente"], ["HUMALOG", "ALTA", "Uso frecuente"], ["OZEMPIC", "ALTA", "Uso frecuente"],
    ["SAXENDA", "ALTA", "Uso frecuente"], ["WEGOVY", "ALTA", "Uso frecuente"], ["MOUNJARO", "ALTA", "Uso frecuente"], ["VICTOZA", "ALTA", "Uso frecuente"],
    ["RIVOTRIL", "ALTA", "Uso frecuente"], ["LYRICA", "ALTA", "Uso frecuente"], ["KEPPRA", "ALTA", "Uso frecuente"], ["VIAGRA", "ALTA", "Uso frecuente"],
    ["CIALIS", "ALTA", "Uso frecuente"], ["HUMIRA", "ALTA", "Uso frecuente"], ["KEYTRUDA", "ALTA", "Uso frecuente"], ["HERCEPTIN", "ALTA", "Uso frecuente"],
    ["AVASTIN", "ALTA", "Uso frecuente"], ["MABTHERA", "ALTA", "Uso frecuente"], ["PERJETA", "ALTA", "Uso frecuente"], ["KADCYLA", "ALTA", "Uso frecuente"],
    ["PROLIA", "ALTA", "Uso frecuente"]
  ]
};

// Estados de la columna "enviado" del Historico.
var ENVIADO = {
  SI: "SI",
  PENDIENTE: "PENDIENTE",
  ERROR: "ERROR",
  CUOTA: "NO_ENVIADO_466",
  SEMANAL: "RESUMEN_SEMANAL",
  CARGA: "CARGA_INICIAL"
};

// =====================================================================
// Funciones publicas
// =====================================================================

// Crea las pestanas con sus encabezados. No sobrescribe pestanas que ya tengan datos.
function inicializarHoja() {
  var ss = abrirHoja_();
  Object.keys(ENCABEZADOS).forEach(function(nombre) {
    var hoja = ss.getSheetByName(nombre) || ss.insertSheet(nombre);
    if (hoja.getLastRow() > 0) {
      Logger.log("Pestana %s ya tiene datos; no se modifica.", nombre);
      return;
    }
    var enc = ENCABEZADOS[nombre];
    hoja.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight("bold");
    hoja.setFrozenRows(1);
    var precarga = PRECARGA[nombre];
    if (precarga) hoja.getRange(2, 1, precarga.length, precarga[0].length).setValues(precarga);
    Logger.log("Pestana %s creada.", nombre);
  });
}

// Pobla el Historico con las alertas ya publicadas, SIN enviar mensajes.
function cargaInicial(paginas) {
  var n = (typeof paginas === "number" && paginas > 0) ? paginas : 5;
  return ejecutar_({ nombre: "CARGA", enviar: false, persistir: true, paginas: n });
}

// Carga inicial de UNA fuente nueva (p. ej. "ALI"), aunque este con activa = NO en Config_Fuentes.
// No toca las demas fuentes: lo que publiquen mientras tanto lo envia la siguiente revision.
function cargaInicialFuente(fuente, paginas) {
  var f = String(fuente || "").trim().toUpperCase();
  if (!DIRECCION_FUENTE[f] && !f) throw new Error("Indique la fuente, p. ej. cargaInicialFuente(\"ALI\").");
  var n = (typeof paginas === "number" && paginas > 0) ? paginas : 5;
  return ejecutar_({ nombre: "CARGA", enviar: false, persistir: true, paginas: n, soloFuente: f });
}

// Atajos sin parametros para el selector del editor (ver cargaInicialFuente).
function cargaInicialAlimentos() { return cargaInicialFuente("ALI"); }
function cargaInicialCosmeticos() { return cargaInicialFuente("COS"); }

// Funcion principal (disparador cada 4 horas entre 6:00 y 20:00).
function revisarAlertas() {
  return ejecutar_({ nombre: "REVISION", enviar: true, persistir: true, paginas: MAX_PAGINAS_REVISION });
}

// Todo el flujo, con los mensajes escritos en el registro en vez de enviarse.
// No escribe en el Historico, para no consumir claves.
function probarSinEnviar() {
  var r = ejecutar_({ nombre: "PRUEBA", enviar: false, persistir: false, paginas: MAX_PAGINAS_REVISION });
  resumenSemanal_(false);
  return r;
}

// Muestra en el registro el mensaje que generaria cada alerta de la pagina 0 de cada fuente,
// este o no en el Historico. No envia mensajes ni escribe en la hoja.
function vistaPrevia() {
  var ss = abrirHoja_();
  var reglas = cargarReglas_(ss);
  var claves = clavesHistorico_(ss);
  leerFuentes_(ss).forEach(function(f, i) {
    if (i > 0) Utilities.sleep(ESPERA_FUENTES_MS);
    var r = descargar_(urlPagina_(f.url, 0));
    var items = (r.codigo === 200) ? parsearListado_(r.html, f.fuente) : [];
    Logger.log("[%s] HTTP %s, %s items en la pagina 0", f.fuente, r.codigo, items.length);
    items.forEach(function(it, k) {
      var registrada = yaRegistrada_(claves, it);
      if (!registrada || k < 2) leerDetalle_(it); // detalle de las nuevas y de las 2 primeras, para ver el formato
      clasificar_(it, reglas);
      var estado = registrada ? "ya registrada en Historico" : "NUEVA";
      Logger.log("[VISTA PREVIA - %s - %s]\n%s", it.clave, estado, formatearMensaje_(it));
    });
  });
}

// ENVIA DE VERDAD un mensaje de prueba (con la foto del producto si es MED) con la
// primera alerta ALTA de la pagina 0 (o la primera alerta si no hay ALTA).
// No escribe en el Historico. Solo sale si el destino es PRUEBA BOT: con los grupos de produccion no envia nada.
function enviarPruebaAlerta() {
  var ss = abrirHoja_();
  var reglas = cargarReglas_(ss);
  var candidata = null;
  leerFuentes_(ss).some(function(f, i) {
    if (i > 0) Utilities.sleep(ESPERA_FUENTES_MS);
    var r = descargar_(urlPagina_(f.url, 0));
    var items = (r.codigo === 200) ? parsearListado_(r.html, f.fuente) : [];
    items.forEach(function(it) { clasificar_(it, reglas); });
    var alta = items.filter(function(it) { return it.nivel === "ALTA"; })[0];
    if (alta) { leerDetalle_(alta); clasificar_(alta, reglas); }
    candidata = alta || candidata || items[0] || null;
    return !!alta;
  });
  if (!candidata) {
    Logger.log("No se pudo leer ninguna alerta de INVIMA; no se envia nada.");
    return;
  }
  FUENTE_ENVIO_ = candidata.fuente;
  var destino = chatDestino_(PropertiesService.getScriptProperties());
  FUENTE_ENVIO_ = "";
  if (destino !== DDM_GRUPO_PRUEBA) {
    Logger.log("El destino (%s) no es PRUEBA BOT: la prueba no sale. Para dispositivos usar enviarPruebaDmWhapi().", destino);
    return;
  }
  enriquecerConIa_([candidata], reglas);
  candidata.nivel = "ALTA";
  Logger.log("Enviando prueba a %s con la alerta %s", destino, candidata.clave);
  var mensaje = emoji_(0x1F9EA) + " *MENSAJE DE PRUEBA* (no es una alerta nueva)\n\n" + formatearMensaje_(candidata);
  FUENTE_ENVIO_ = candidata.fuente;
  var r = enviarAlerta_(mensaje, candidata, true);
  Logger.log("Mensaje: %s", r.ok ? "enviado" + (r.foto ? " con foto" : " como texto") : "NO enviado (" + (r.error || "") + ")");
  if (r.ok) {
    Utilities.sleep(ESPERA_MENSAJES_MS);
    var e = enviarEncuesta_(candidata, true);
    Logger.log("Encuesta: %s", e.omitida ? "desactivada" : e.ok ? "enviada" : "NO enviada (" + (e.error || "") + ")");
  }
  FUENTE_ENVIO_ = "";
}

// Resumen semanal (disparador lunes 7:00).
function resumenSemanal() {
  return resumenSemanal_(true);
}

// Elimina los disparadores del proyecto y crea los del bot.
function instalarDisparadores() {
  ScriptApp.getProjectTriggers().forEach(function(t) { ScriptApp.deleteTrigger(t); });
  HORAS_REVISION.forEach(function(h) {
    ScriptApp.newTrigger("revisarAlertas").timeBased().atHour(h).nearMinute(15).everyDays(1).inTimezone(TZ).create();
  });
  ScriptApp.newTrigger("resumenSemanal").timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY)
    .atHour(7).nearMinute(15).inTimezone(TZ).create();
  Logger.log("Disparadores: revisarAlertas a las %s h; resumenSemanal lunes 7 h (%s).", HORAS_REVISION.join(", "), TZ);
}

// =====================================================================
// Flujo principal
// =====================================================================

function ejecutar_(modo) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("Otra ejecucion esta en curso; se omite esta.");
    return null;
  }
  try {
    var ss = abrirHoja_();
    var fuentes = leerFuentes_(ss, modo.soloFuente);
    var reglas = cargarReglas_(ss);
    var claves = clavesHistorico_(ss);
    var nuevos = [];
    var registros = {};
    var fallidas = [];
    var porReenviar = modo.nombre === "CARGA" ? {} : pendientesDeEnvio_(ss.getSheetByName("Historico"));
    // En carga inicial, lo publicado HOY no se registra como historico: lo detecta y envia la siguiente
    // revision. (El 30/10/2026 una cargaInicial en operacion marco como historica la alerta 368-2026.)
    var hoy = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
    var omitidasHoy = [];

    fuentes.forEach(function(f, i) {
      var reg = { fuente: f.fuente, leidos: 0, nuevos: 0, enviados: 0, estado: "OK", error: "" };
      registros[f.fuente] = reg;
      for (var p = 0; p < modo.paginas; p++) {
        if (i > 0 || p > 0) Utilities.sleep(ESPERA_FUENTES_MS);
        var r = descargar_(urlPagina_(f.url, p));
        var items = (r.codigo === 200) ? parsearListado_(r.html, f.fuente) : [];
        if (items.length === 0) {
          if (p === 0) {
            reg.estado = "ERROR";
            reg.error = "No se pudo leer el listado: HTTP " + r.codigo + ", 0 items" + (r.error ? " (" + r.error + ")" : "") +
              (r.html ? " | " + describirPagina_(r.html) : "");
            fallidas.push(f.fuente + " (HTTP " + r.codigo + ")");
            Logger.log("[%s] %s", f.fuente, reg.error);
          }
          break; // en carga inicial, una pagina vacia marca el final
        }
        reg.leidos += items.length;
        var nuevosPagina = 0;
        items.forEach(function(it) {
          if (yaRegistrada_(claves, it)) {
            if (porReenviar[it.clave]) porReenviar[it.clave].tarjeta = it;
            return;
          }
          if (modo.nombre === "CARGA" && it.fecha === hoy) { omitidasHoy.push(it.clave); return; }
          claves[it.clave] = true;
          if (modo.nombre !== "CARGA") leerDetalle_(it);
          clasificar_(it, reglas);
          it.fechaDeteccion = new Date();
          nuevos.push(it);
          reg.nuevos++;
          nuevosPagina++;
        });
        // En revision, si la pagina ya tiene alertas conocidas no hay nada nuevo mas atras.
        if (modo.nombre !== "CARGA" && nuevosPagina < items.length) break;
      }
    });

    // IA.gs: lectura del PDF con la API de Claude (completa la ficha; el nivel solo puede subir).
    if (modo.nombre !== "CARGA") enriquecerConIa_(nuevos, reglas);

    var hist = ss.getSheetByName("Historico");
    if (modo.nombre === "CARGA") {
      persistirItems_(hist, nuevos, ENVIADO.CARGA);
    } else {
      var cuotaAgotada = procesarNuevos_(hist, nuevos.concat(itemsReintento_(porReenviar, registros)), registros, modo);
      if (fallidas.length > 0 && !cuotaAgotada) avisoTecnico_(fallidas, modo.enviar);
    }

    if (omitidasHoy.length > 0) {
      Logger.log("CARGA: %s alerta(s) publicadas hoy NO se registraron (las enviara la proxima revision): %s",
        omitidasHoy.length, omitidasHoy.join(", "));
    }
    escribirLog_(ss, fuentes.map(function(f) { return registros[f.fuente]; }), modo);
    Logger.log("%s: %s nuevos de %s fuentes.", modo.nombre, nuevos.length, fuentes.length);
    return { nuevos: nuevos, registros: registros };
  } finally {
    lock.releaseLock();
  }
}

// Alertas que no salieron en una revision anterior: ERROR (fallo el envio) o PENDIENTE (la ejecucion se corto
// antes de terminar; puede repetirse la que se estaba enviando). Se reintentan en cada revision durante
// DIAS_REINTENTO dias desde su deteccion, sin avisos por correo (decision del referente, 23/12/2026).
// Las NO_ENVIADO_466 no se reintentan. Devuelve { clave: fila del Historico }.
function pendientesDeEnvio_(hist) {
  var limite = Date.now() - DIAS_REINTENTO * 24 * 3600 * 1000;
  var res = {};
  leerFilas_(hist).forEach(function(f, i) {
    if (!f.clave || (f.enviado !== ENVIADO.ERROR && f.enviado !== ENVIADO.PENDIENTE)) return;
    f.detectada = new Date(f.fecha_deteccion);
    if (isNaN(f.detectada.getTime()) || f.detectada.getTime() < limite) return;
    f.fila = i + 2;
    res[String(f.clave)] = f;
  });
  return res;
}

// Rearma las alertas por reenviar con la tarjeta de INVIMA (foto y detalle) y lo que ya se habia registrado
// (nivel, coincidencia, ficha y motivo de la IA). Si el listado de la fuente no se pudo leer, espera a la siguiente revision.
function itemsReintento_(porReenviar, registros) {
  var items = [];
  Object.keys(porReenviar).forEach(function(clave) {
    var f = porReenviar[clave];
    if (!registros[f.fuente] || registros[f.fuente].leidos === 0) return;
    var it = f.tarjeta || {
      clave: clave, fuente: f.fuente, tipoCodigo: /informe/i.test(f.tipo) ? "IS" : "AS", numero: f.numero, anio: f.anio,
      titulo: f.titulo, tipo: f.tipo, url: f.url_pdf,
      fecha: f.fecha_publicada instanceof Date ? Utilities.formatDate(f.fecha_publicada, TZ, "yyyy-MM-dd") : String(f.fecha_publicada || "")
    };
    leerDetalle_(it);
    it.nivel = f.nivel;
    it.coincidencia = f.coincidencia;
    it.registroSanitario = f.registro_sanitario || it.registroSanitario;
    it.loteSerial = f.lote_serial || it.loteSerial;
    it.titular = f.titular || it.titular;
    it.idDm = f.id_invima || it.idDm;
    if (f.ia_motivo) it.ia = { motivo: f.ia_motivo };
    it.fechaDeteccion = f.detectada;
    it.fila = f.fila;
    it.reintento = true;
    items.push(it);
  });
  if (items.length > 0) Logger.log("Reintento de envio: %s", items.map(function(it) { return it.clave; }).join(", "));
  return items;
}

// Envia (o simula) las alertas ALTA y MEDIA; las BAJA quedan para el resumen semanal.
// Devuelve true si GREEN-API respondio 466 (cuota excedida).
function procesarNuevos_(hist, nuevos, registros, modo) {
  var inmediatos = nuevos.filter(function(it) { return ENVIAR_BAJA || it.nivel !== "BAJA"; });
  var bajas = nuevos.filter(function(it) { return !ENVIAR_BAJA && it.nivel === "BAJA"; });
  inmediatos.sort(function(a, b) { return ordenNivel_(a.nivel) - ordenNivel_(b.nivel); });

  // Idempotencia: la clave queda en el Historico como PENDIENTE ANTES de enviar.
  if (modo.persistir) {
    var sinRegistrar = function(it) { return !it.reintento; }; // las de reintento ya tienen su fila
    persistirItems_(hist, bajas.filter(sinRegistrar), ENVIADO.SEMANAL);
    persistirItems_(hist, inmediatos.filter(sinRegistrar), ENVIADO.PENDIENTE);
    SpreadsheetApp.flush();
  }

  // Envio individual solo si el total de mensajes cabe en MAX_MENSAJES.
  // Con GA_CHAT_ID_DM, DM y el resto (MED, ...) se envian por separado (y los agrupados tambien), para que
  // nunca coincidan en el mismo grupo.
  var hayDestinoDm = !!PropertiesService.getScriptProperties().getProperty("GA_CHAT_ID_DM");
  var gruposEnvio = hayDestinoDm
    ? [inmediatos.filter(function(it) { return it.fuente === "DM"; }), inmediatos.filter(function(it) { return it.fuente !== "DM"; })]
    : [inmediatos];
  var lotes = [];
  gruposEnvio.forEach(function(grupo) {
    if (grupo.length === 0) return;
    if (grupo.length <= MAX_MENSAJES) {
      grupo.forEach(function(it) { lotes.push({ mensaje: formatearMensaje_(it), items: [it], foto: true, destino: it.fuente }); });
    } else {
      lotes.push({ mensaje: formatearAgrupado_(grupo), items: grupo, foto: false, destino: grupo[0].fuente === "DM" ? "DM" : "" });
    }
  });

  var cuotaAgotada = false;
  lotes.forEach(function(lote, i) {
    var estado;
    if (cuotaAgotada) {
      estado = ENVIADO.CUOTA;
    } else {
      if (i > 0) Utilities.sleep(ESPERA_MENSAJES_MS);
      FUENTE_ENVIO_ = lote.destino;
      var r = lote.foto ? enviarAlerta_(lote.mensaje, lote.items[0], modo.enviar) : enviarWhatsApp_(lote.mensaje, modo.enviar);
      if (r.cuota) cuotaAgotada = true;
      estado = r.ok ? ENVIADO.SI : (r.cuota ? ENVIADO.CUOTA : ENVIADO.ERROR);
      // La encuesta no cambia el estado de la alerta: si falla, la alerta ya quedo enviada.
      if (r.ok && lote.items.length === 1 && (ENCUESTA_EN_BAJA || lote.items[0].nivel !== "BAJA")) {
        Utilities.sleep(ESPERA_MENSAJES_MS);
        if (enviarEncuesta_(lote.items[0], modo.enviar).cuota) cuotaAgotada = true;
      }
      FUENTE_ENVIO_ = "";
      if (!r.ok) {
        lote.items.forEach(function(it) {
          var reg = registros[it.fuente];
          reg.estado = r.cuota ? "CUOTA_466" : "ERROR_ENVIO";
          reg.error = r.error || "";
        });
      }
    }
    lote.items.forEach(function(it) {
      it.enviado = estado;
      if (estado === ENVIADO.SI) registros[it.fuente].enviados++;
      if (modo.persistir) hist.getRange(it.fila, COL_ENVIADO).setValue(estado);
    });
  });
  return cuotaAgotada;
}

// Aviso tecnico al grupo: como maximo uno por dia por grupo. Con GA_CHAT_ID_DM, las fuentes DM avisan al
// grupo de Tecnovigilancia (ULTIMO_AVISO_TECNICO_DM) y el resto al grupo por defecto (ULTIMO_AVISO_TECNICO).
function avisoTecnico_(fallidas, enviarReal) {
  var props = PropertiesService.getScriptProperties();
  var hayDestinoDm = !!props.getProperty("GA_CHAT_ID_DM");
  var destinos = hayDestinoDm
    ? [{ fuente: "DM", clave: "ULTIMO_AVISO_TECNICO_DM", lista: fallidas.filter(function(f) { return /^DM\b/.test(f); }) },
       { fuente: "", clave: "ULTIMO_AVISO_TECNICO", lista: fallidas.filter(function(f) { return !/^DM\b/.test(f); }) }]
    : [{ fuente: "", clave: "ULTIMO_AVISO_TECNICO", lista: fallidas }];
  var hoy = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  destinos.forEach(function(d) {
    if (d.lista.length === 0) return;
    if (props.getProperty(d.clave) === hoy) {
      Logger.log("Aviso tecnico (%s) ya enviado hoy; se omite.", d.clave);
      return;
    }
    var mensaje = "[INVIMA] " + emoji_(0x26A0) + String.fromCodePoint(0xFE0F) + " No se pudo leer el listado" +
      "\nFuente: " + d.lista.join(", ") + "\n_Se revisará de nuevo en la próxima ejecución._\n\n" + firma_();
    FUENTE_ENVIO_ = d.fuente;
    var r = enviarWhatsApp_(mensaje, enviarReal);
    FUENTE_ENVIO_ = "";
    if (enviarReal && r.ok) props.setProperty(d.clave, hoy);
  });
}

function resumenSemanal_(enviarReal) {
  var ss = abrirHoja_();
  var hist = ss.getSheetByName("Historico");
  var filas = leerFilas_(hist);
  var hasta = new Date();
  var desde = new Date(hasta.getTime() - 7 * 24 * 3600 * 1000);
  var conteo = {};
  var bajas = [];
  filas.forEach(function(f) {
    var fd = f.fecha_deteccion instanceof Date ? f.fecha_deteccion : new Date(f.fecha_deteccion);
    if (isNaN(fd.getTime()) || fd < desde || f.enviado === ENVIADO.CARGA) return;
    var c = conteo[f.fuente] = conteo[f.fuente] || { ALTA: 0, MEDIA: 0, BAJA: 0 };
    if (c[f.nivel] !== undefined) c[f.nivel]++;
    // Solo las BAJA que no se enviaron en su momento (ENVIAR_BAJA = false o registros anteriores).
    if (f.nivel === "BAJA" && f.enviado === ENVIADO.SEMANAL) bajas.push(f);
  });

  // Con GA_CHAT_ID_DM definida el resumen se divide: dispositivos medicos (DM) al grupo de Tecnovigilancia y el
  // resto (MED, ...) al grupo por defecto, en dos mensajes. Sin esa propiedad, un solo mensaje a GA_CHAT_ID.
  var hayDestinoDm = !!PropertiesService.getScriptProperties().getProperty("GA_CHAT_ID_DM");
  var partes = hayDestinoDm ? [{ fuente: "DM", es: function(fu) { return fu === "DM"; } },
    { fuente: "", es: function(fu) { return fu !== "DM"; } }] : [{ fuente: "", es: function() { return true; } }];
  var mensajes = [];
  var enviadosOk = 0;
  var ultimo = { ok: true };
  partes.forEach(function(parte, k) {
    var lineas = ["[INVIMA] " + emoji_(E.RESUMEN) + " *Resumen semanal de alertas e informes de seguridad INVIMA*",
      "_" + Utilities.formatDate(desde, TZ, "dd/MM/yyyy") + " - " + Utilities.formatDate(hasta, TZ, "dd/MM/yyyy") + "_", ""];
    var fuentesResumen = Object.keys(conteo).sort().filter(parte.es);
    var bajasParte = bajas.filter(function(f) { return parte.es(f.fuente); });
    if (fuentesResumen.length === 0) lineas = lineas.concat(lineasSinNovedades_());
    fuentesResumen.forEach(function(fu) {
      var c = conteo[fu];
      lineas.push(etiquetaFuente_(fu) + ": " + emojiNivel_("ALTA") + " " + c.ALTA + " · " + emojiNivel_("MEDIA") + " " + c.MEDIA +
        " · " + emojiNivel_("BAJA") + " " + c.BAJA);
    });
    if (bajasParte.length > 0) {
      lineas.push("", emojiNivel_("BAJA") + " *Baja prioridad (" + bajasParte.length + "):*");
      bajasParte.slice(0, MAX_BAJA_RESUMEN).forEach(function(f) {
        lineas.push("• [" + f.fuente + "] " + tituloCorto_(f.titulo), "  " + emoji_(E.ENLACE) + " " + f.url_pdf);
      });
      if (bajasParte.length > MAX_BAJA_RESUMEN) lineas.push("_... y " + (bajasParte.length - MAX_BAJA_RESUMEN) + " más en la hoja Historico._");
    }
    lineas.push("", firma_());
    var texto = lineas.join("\n");
    mensajes.push(texto);
    if (k > 0 && enviarReal) Utilities.sleep(ESPERA_MENSAJES_MS);
    FUENTE_ENVIO_ = parte.fuente;
    var rp = enviarWhatsApp_(texto, enviarReal);
    FUENTE_ENVIO_ = "";
    if (rp.ok && enviarReal) enviadosOk++;
    if (!rp.ok) ultimo = rp; 
  });
  var r = ultimo;
  var mensaje = mensajes.join("\n\n--------\n\n");
  escribirLog_(ss, [{ fuente: "RESUMEN", leidos: filas.length, nuevos: bajas.length,
    enviados: enviadosOk, estado: r.ok ? "OK" : (r.cuota ? "CUOTA_466" : "ERROR_ENVIO"),
    error: r.error || "" }], { nombre: enviarReal ? "REVISION" : "PRUEBA" });
  return mensaje;
}

// =====================================================================
// Descarga y parseo
// =====================================================================

function descargar_(url) {
  try {
    var resp = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: { "User-Agent": USER_AGENT }
    });
    return { codigo: resp.getResponseCode(), html: resp.getContentText("UTF-8") };
  } catch (err) {
    return { codigo: 0, html: "", error: String(err) };
  }
}

// Resumen de una pagina que no trajo alertas, para saber que devolvio INVIMA (mantenimiento,
// bloqueo, cambio de marcado): longitud, <title> y el inicio del texto visible.
function describirPagina_(html) {
  var h = String(html || "");
  var titulo = limpiarTexto_((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [0, ""])[1]);
  var cuerpo = h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  var texto = limpiarTexto_(cuerpo).substring(0, 200);
  return h.length + " caracteres; titulo: " + (titulo || "(sin titulo)") + "; texto: " + (texto || "(vacio)");
}

// Sitio nuevo: /alertas-sanitarias, /alertas-sanitarias/page/2, ... (la consulta va al final).
// Sitio anterior: ?page=0, ?page=1, ...
function urlPagina_(base, pagina) {
  if (/\/alertas-sanitarias(\?|$)/.test(base)) {
    if (pagina === 0) return base;
    return base.replace(/\/alertas-sanitarias(\?|$)/, "/alertas-sanitarias/page/" + (pagina + 1) + "$1");
  }
  return base + (base.indexOf("?") >= 0 ? "&" : "?") + "page=" + pagina;
}

function migrarUrlFuente_(url) {
  for (var i = 0; i < MIGRACION_URLS.length; i++) {
    if (MIGRACION_URLS[i][0].test(url) && url.indexOf(BASE_INVIMA_ANTERIOR) === 0) return MIGRACION_URLS[i][1];
  }
  return url;
}

// Unico punto de parseo del listado. Desde el 22/10/2026 INVIMA usa un sitio Odoo con tarjetas
// (parsearTarjetas_); se conserva el parseo del sitio Drupal anterior por si vuelve a usarse.
// Drupal: cada item es un <div class="views-row ... alertas-invima-list"> con:
//   views-field-title, views-field-field-tipo-de-documento, views-field-field-a-o (fecha, NO confiable),
//   views-field-field-numero-de-id-d-m y views-field-field-estado (solo DM),
//   views-field-field-comunicado-invima (enlace "Ver" al PDF).
function parsearListado_(html, fuente) {
  if (String(html || "").indexOf("inv-lst-tarjeta") >= 0) return parsearTarjetas_(html, fuente);
  var items = [];
  var bloques = String(html || "").split(/<div class="views-row[ "]/);
  for (var i = 1; i < bloques.length; i++) {
    var b = bloques[i];
    var href = (b.match(/views-field-field-comunicado-invima[\s\S]*?href="([^"]+)"/) || [])[1] ||
      (b.match(/href="([^"]*ckfinder\/userfiles\/files\/[^"]+\.pdf)"/i) || [])[1];
    var titulo = campo_(b, "title");
    if (!href || !titulo) continue;

    var url = limpiarTexto_(href);
    if (url.indexOf("http") !== 0) url = BASE_INVIMA_ANTERIOR + (url.charAt(0) === "/" ? "" : "/") + url;
    var tipo = campo_(b, "field-tipo-de-documento");
    var esInforme = /INFORME/.test(normalizar_(tipo)) || /\/INFORMES/i.test(url);
    var num = extraerNumero_(decodificarUrl_(url)) || extraerNumero_(titulo);
    var tipoCodigo = esInforme ? "IS" : "AS";

    items.push({
      clave: num ? fuente + ":" + tipoCodigo + ":" + num.numero + "-" + num.anio : claveSinNumero_(fuente, tipoCodigo, titulo, url),
      // Clave que usaban las versiones anteriores para alertas sin numero; evita reprocesarlas.
      claveAnterior: num ? "" : fuente + ":" + url,
      fuente: fuente,
      tipoCodigo: tipoCodigo,
      numero: num ? num.numero : "",
      anio: num ? num.anio : "",
      titulo: titulo,
      tipo: tipo || (esInforme ? "Informe de seguridad" : "Alerta sanitaria"),
      fecha: campo_(b, "field-a-o"),
      idDm: campo_(b, "field-numero-de-id-d-m"),
      estadoDm: campo_(b, "field-estado"),
      url: url
    });
  }
  return items;
}

// Sitio Odoo (22/10/2026). Cada alerta es un <article class="inv-lst-tarjeta inv-dir--XX">:
//   inv-lst-cabeza (direccion y numero "358–2026"), h2.inv-lst-tarjeta-titulo > a (detalle),
//   span.inv-lst-tag (--alerta / --informe y estado, p. ej. "En seguimiento"),
//   inv-lst-fecha (dd-mm-aaaa · clasificacion) y el enlace /alertas-sanitarias/<id>/pdf.
function parsearTarjetas_(html, fuente) {
  var items = [];
  var bloques = String(html || "").split(/<article\s+class="inv-lst-tarjeta\b/);
  var dirEsperada = DIRECCION_FUENTE[fuente];
  for (var i = 1; i < bloques.length; i++) {
    var b = bloques[i].split(/<\/article>/)[0];
    var dir = (b.match(/^[^>]*inv-dir--(\w+)/) || [0, ""])[1];
    if (dirEsperada && dir && dir !== dirEsperada) continue;
    var t = b.match(/inv-lst-tarjeta-titulo[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!t) continue;
    var titulo = limpiarTexto_(t[2]);
    var detalle = urlAbsoluta_(limpiarTexto_(t[1]));
    var pdf = (b.match(/href="([^"]*\/alertas-sanitarias\/\d+\/pdf)"/) || [])[1];

    var etiquetas = [];
    var re = /<span[^>]*class="inv-lst-tag\b([^"]*)"[^>]*>([\s\S]*?)<\/span>/g, m;
    while ((m = re.exec(b)) !== null) etiquetas.push({ clase: m[1], texto: limpiarTexto_(m[2]) });
    var esInforme = etiquetas.some(function(e) { return /--informe/.test(e.clase) || /INFORME/.test(normalizar_(e.texto)); });
    var estado = etiquetas.filter(function(e) {
      return !/--(alerta|informe)/.test(e.clase) && !/ALERTA|INFORME/.test(normalizar_(e.texto));
    }).map(function(e) { return e.texto; }).join(", ");

    var fechaTxt = (b.match(/alerta\.fecha_publicacion"[^>]*>\s*([^<]+?)\s*</) || [0, ""])[1];
    var fm = fechaTxt.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
    var fecha = fm ? fm[3] + "-" + ("0" + fm[2]).slice(-2) + "-" + ("0" + fm[1]).slice(-2) : fechaTxt;
    // inv-lst-fecha contiene la fecha en un span interno y despues " · clasificacion".
    var pie = limpiarTexto_((b.match(/class="inv-lst-fecha"[^>]*>((?:[^<]|<span[^>]*>[^<]*<\/span>)*)<\/span>/) || [0, ""])[1]);
    var clasificacion = pie.indexOf("·") >= 0 ? pie.split("·").slice(1).join("·").trim() : "";

    var cabeza = limpiarTexto_((b.match(/inv-lst-cabeza([\s\S]*?)<h2/) || [0, ""])[1].replace(/^[^>]*>/, ""));
    var sinFecha = limpiarTexto_(b.replace(/alerta\.fecha_publicacion"[^>]*>[^<]*</, ">"));
    var num = numeroTarjeta_(cabeza) || extraerNumero_(titulo) || numeroTarjeta_(sinFecha);
    var tipoCodigo = esInforme ? "IS" : "AS";
    var url = pdf ? urlAbsoluta_(pdf) : detalle;

    items.push({
      clave: num ? fuente + ":" + tipoCodigo + ":" + num.numero + "-" + num.anio : claveSinNumero_(fuente, tipoCodigo, titulo, "") + (fecha ? ":" + fecha : ""),
      claveAnterior: "",
      fuente: fuente,
      tipoCodigo: tipoCodigo,
      numero: num ? num.numero : "",
      anio: num ? num.anio : "",
      titulo: titulo,
      tipo: esInforme ? "Informe de seguridad" : "Alerta sanitaria",
      fecha: fecha,
      clasificacion: clasificacion,
      idDm: "",
      estadoDm: estado,
      url: url,
      urlDetalle: detalle
    });
  }
  return items;
}

// Lee la pagina de detalle de una alerta del sitio nuevo y completa el item: tabla "Producto"
// (td[data-etiqueta]), ficha dl.inv-det-datos (ID interno, programa, categoria, fuente) y la
// seccion "Recomendaciones para IPS, EAPB y profesionales de la salud". No lee el PDF.
function leerDetalle_(it) {
  if (!LEER_DETALLE || !it.urlDetalle || it.detalleLeido) return it;
  it.detalleLeido = true;
  Utilities.sleep(ESPERA_DETALLE_MS);
  var r = descargar_(it.urlDetalle);
  if (r.codigo !== 200 || !r.html) {
    Logger.log("[%s] Detalle HTTP %s: se usa solo el listado.", it.clave, r.codigo);
    return it;
  }
  return aplicarDetalle_(it, r.html);
}

function aplicarDetalle_(it, html) {
  var celda = function(etiqueta) {
    var re = new RegExp('<td[^>]*data-etiqueta="' + etiqueta + '"[^>]*>([\\s\\S]*?)<\\/td>', "i");
    var m = html.match(re);
    return m ? limpiarTexto_(m[1]) : "";
  };
  it.productoDetalle = celda("Producto");
  it.registroSanitario = celda("Registro sanitario");
  it.titular = celda("Titular");
  it.loteSerial = celda("Lote / Serial");
  var datos = {};
  var re = /<dt>\s*([\s\S]*?)\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi, m;
  while ((m = re.exec(html)) !== null) datos[normalizar_(m[1])] = limpiarTexto_(m[2]);
  if (datos["NO DE IDENTIFICACION INTERNO"]) it.idDm = datos["NO DE IDENTIFICACION INTERNO"];
  if (datos["PROGRAMA DE VIGILANCIA"]) it.programa = datos["PROGRAMA DE VIGILANCIA"];
  if (datos["CATEGORIA"]) it.categoria = datos["CATEGORIA"];
  if (datos["FUENTE"]) it.fuenteInfo = datos["FUENTE"];
  // "Registro fotografico": imagenes del producto publicadas en el sitio (PNG), entre ese titulo y la
  // seccion siguiente. Se prefieren los enlaces (imagen completa) a las miniaturas.
  var gal = html.match(/Registro fotogr[aá]fico[\s\S]*?(?=<h3|<section class="inv-det-reco"|Recomendaciones<|$)/i);
  if (gal) {
    var fotos = [], vistas = {}, reImg = /(?:href|src)="([^"]+)"/g, mi;
    while ((mi = reImg.exec(gal[0])) !== null) {
      var u = mi[1];
      if (!/\.(png|jpe?g|webp)(\?|$)|\/web\/image\//i.test(u) || /\/static\/|icono|logo/i.test(u)) continue;
      var base = u.split("?")[0];
      if (vistas[base]) continue;
      vistas[base] = true;
      fotos.push(urlAbsoluta_(base));
    }
    if (fotos.length > 0) it.fotos = fotos;
  }
  // "Anexos": PDF del fabricante (/web/content/<id>); en DM suelen traer la foto del producto.
  var anx = html.match(/inv-det-tarjeta-titulo">\s*Anexos\s*<\/div>([\s\S]*?)<\/ul>/i);
  if (anx) {
    var anexos = [], reAnx = /<a[^>]*href="([^"]+)"[^>]*>[^<]*\.pdf\s*<\/a>/gi, ma;
    while ((ma = reAnx.exec(anx[1])) !== null) anexos.push(urlAbsoluta_(ma[1].replace(/&amp;/g, "&")));
    if (anexos.length > 0) it.anexos = anexos;
  }
  var pub = html.match(/Publicada el\s*(?:<[^>]+>\s*)*(\d{1,2})-(\d{1,2})-(\d{4})/i);
  if (pub) it.fecha = pub[3] + "-" + ("0" + pub[2]).slice(-2) + "-" + ("0" + pub[1]).slice(-2);
  var secciones = html.split(/<section class="inv-det-reco">/).slice(1);
  var ips = secciones.filter(function(sec) { return /<h4>[^<]*\bIPS\b/i.test(sec); })[0];
  if (ips) {
    var texto = limpiarTexto_((ips.match(/inv-det-reco-texto"[^>]*>([\s\S]*?)<\/div>/) || [0, ""])[1]
      .replace(/<\/p>\s*<p>/g, " "));
    if (texto.length > MAX_RECOMENDACION) texto = texto.substring(0, MAX_RECOMENDACION - 1).replace(/\s+\S*$/, "") + "\u2026";
    it.recomendacionIps = texto;
  }
  return it;
}

// "358–2026" (guion, raya o guion largo) en la cabeza de la tarjeta.
function numeroTarjeta_(texto) {
  var m = String(texto || "").match(/(?:^|[^\d])(\d{1,4})\s*[\u2013\u2014\-]\s*(20\d{2})(?!\d)/);
  return m ? { numero: String(Number(m[1])), anio: m[2] } : null;
}

function urlAbsoluta_(url) {
  if (!url || url.indexOf("http") === 0) return url;
  return BASE_INVIMA + (url.charAt(0) === "/" ? "" : "/") + url;
}

// Sin numero de alerta: si el enlace es un PDF propio, la clave es su URL; si no (INVIMA a veces
// enlaza ckfinder.html, igual para varias alertas), el titulo normalizado, para no confundirlas.
function claveSinNumero_(fuente, tipoCodigo, titulo, url) {
  if (/\.pdf$/i.test(url)) return fuente + ":" + url;
  return fuente + ":" + tipoCodigo + ":T:" + normalizar_(titulo).substring(0, 150);
}

function campo_(bloque, clase) {
  var re = new RegExp('views-field-' + clase + '"[^>]*>\\s*<(?:div|span) class="field-content[^"]*">([\\s\\S]*?)</(?:div|span)>');
  var m = bloque.match(re);
  return m ? limpiarTexto_(m[1]) : "";
}

function extraerNumero_(texto) {
  var m = String(texto || "").match(/No[_.]?\s*#?\s*(\d+)\s*-\s*(\d{4})/i);
  return m ? { numero: m[1], anio: m[2] } : null;
}

function decodificarUrl_(url) {
  try { return decodeURIComponent(url); } catch (e) { return url; }
}

function limpiarTexto_(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&ndash;/g, "\u2013")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&#(\d+);/g, function(m, n) { return String.fromCharCode(Number(n)); })
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// =====================================================================
// Clasificacion
// =====================================================================

// Mayusculas, sin tildes, solo letras/numeros separados por un espacio.
function normalizar_(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

// Forma singular de cada palabra (CATETERES -> CATETER, JERINGAS -> JERINGA). Se aplica
// por igual al titulo y a los terminos, para que los plurales no impidan la coincidencia.
function singularizar_(textoNorm) {
  return textoNorm.split(" ").map(function(p) {
    if (p.length <= 4) return p;
    if (/[RLNDZJ]ES$/.test(p)) return p.slice(0, -2);
    if (/S$/.test(p)) return p.slice(0, -1);
    return p;
  }).join(" ");
}

function normTermino_(s) {
  return singularizar_(normalizar_(s));
}

// Separa combinaciones ("PIPERACILINA/TAZOBACTAM", "TRIMETOPRIMA+SULFAMETOXAZOL") en terminos.
function terminosDe_(texto) {
  return String(texto || "").split(/[+\/;]/).map(normTermino_).filter(function(t) {
    return t.length >= LONGITUD_MIN_TERMINO;
  });
}

// Coincidencia por tokens completos (admite terminos de varias palabras).
function contieneTermino_(textoNorm, terminoNorm) {
  if (!terminoNorm) return false;
  return (" " + textoNorm + " ").indexOf(" " + terminoNorm + " ") >= 0;
}

function cargarReglas_(ss) {
  var reglas = { ALTA: [], MEDIA: [], BAJA: [], listado: [], vigilancia: [] };
  leerFilas_(ss.getSheetByName("Reglas")).forEach(function(r) {
    var nivel = normalizar_(r.nivel);
    var t = normTermino_(r.termino);
    if (t && reglas[nivel]) {
      reglas[nivel].push({ norm: t, texto: String(r.termino).trim(), motivo: String(r.motivo || "").trim() });
    }
  });
  leerFilas_(ss.getSheetByName("Listado_Terapeutico")).forEach(function(c) {
    var item = {
      terminos: terminosDe_(c.principio_activo).concat(terminosDe_(c.marca)),
      lotes: lotesDe_(c.lote),
      laboratorios: laboratoriosDe_(c.laboratorio),
      tipo: normalizar_(c.tipo),
      etiqueta: String(c.descripcion || c.principio_activo).trim() + (c.codigo ? " (" + c.codigo + ")" : "")
    };
    if (item.terminos.length + item.lotes.length + item.laboratorios.length > 0) reglas.listado.push(item);
  });
  leerFilas_(ss.getSheetByName("Vigilancia")).forEach(function(v) {
    terminosDe_(v.principio_activo).forEach(function(t) {
      reglas.vigilancia.push({ norm: t, texto: String(v.principio_activo).trim() });
    });
  });
  return reglas;
}

// Lotes de la columna "lote" (separados por ";"), sin tildes ni signos, con algun digito.
function lotesDe_(texto) {
  return String(texto || "").split(";").map(normalizar_).filter(function(l) {
    return l.length >= LONGITUD_MIN_LOTE && /\d/.test(l);
  });
}

// Laboratorios de la columna "laboratorio" (separados por ";"), sin prefijos genericos.
function laboratoriosDe_(texto) {
  return String(texto || "").split(";").map(normalizar_).filter(function(l) {
    return l.length >= LONGITUD_MIN_TERMINO && LABORATORIOS_GENERICOS.indexOf(l) < 0;
  });
}

// ALTA: Listado Terapeutico HDV (principio activo, marca o lote dispensado), Vigilancia o regla ALTA.
// BAJA: termino BAJA sin coincidencia ALTA.
// MEDIA: termino MEDIA, tipo "Informe de seguridad" o laboratorio proveedor del HDV. BAJA: el resto.
function clasificar_(it, reglas) {
  // Titulo mas, si se leyo el detalle, producto, lote/serial y titular (sin los valores vacios "—").
  // it.textoIa: producto, principios activos, marcas, registros, lotes y titular leidos del PDF (IA.gs).
  var extra = [it.productoDetalle, it.loteSerial, it.titular, it.textoIa].filter(function(x) { return x && x !== "\u2014"; }).join(" ");
  var t = normTermino_(it.titulo + " " + extra);
  var tLote = normalizar_(it.titulo + " " + extra); // los lotes se comparan sin singularizar
  var coincidencias = [];
  var laboratorios = [];
  var porTermino = {};
  reglas.listado.forEach(function(c) {
    if (c.tipo && c.tipo !== it.fuente) return;
    var lote = c.lotes.filter(function(l) { return contieneTermino_(tLote, l); })[0];
    if (lote) {
      coincidencias.push("Lote " + lote + " dispensado en HDV: " + c.etiqueta);
    } else {
      var termino = c.terminos.filter(function(x) { return contieneTermino_(t, x); })
        .sort(function(a, b) { return b.length - a.length; })[0];
      if (termino) (porTermino[termino] = porTermino[termino] || []).push(c.etiqueta);
    }
    c.laboratorios.forEach(function(l) {
      if (contieneTermino_(tLote, l) && laboratorios.indexOf(l) < 0) laboratorios.push(l);
    });
  });
  // Un renglon por termino encontrado, el mas especifico primero, con un producto de ejemplo.
  Object.keys(porTermino).sort(function(a, b) { return b.length - a.length; }).forEach(function(x) {
    var productos = porTermino[x];
    coincidencias.push(x + ": " + productos[0] + (productos.length > 1 ? " y " + (productos.length - 1) + " más" : ""));
  });
  // Vigilancia (antimicrobianos PROA y control especial) son medicamentos: solo aplica a la fuente MED.
  // En un dispositivo (p. ej. cemento oseo con gentamicina) el principio activo es un componente, no un
  // medicamento dispensado (observacion del referente, 30/10/2026).
  if (it.fuente === "MED") {
    reglas.vigilancia.forEach(function(v) {
      if (contieneTermino_(t, v.norm)) coincidencias.push("Vigilancia: " + v.texto);
    });
  }
  reglas.ALTA.forEach(function(r) {
    if (contieneTermino_(t, r.norm)) coincidencias.push((r.motivo || "Regla") + ": " + r.texto);
  });
  var hay = function(lista) { return lista.some(function(r) { return contieneTermino_(t, r.norm); }); };

  if (coincidencias.length > 0) {
    it.nivel = "ALTA";
  } else if (hay(reglas.BAJA)) {
    it.nivel = "BAJA";
  } else if (hay(reglas.MEDIA) || it.tipoCodigo === "IS" || laboratorios.length > 0) {
    it.nivel = "MEDIA";
  } else {
    it.nivel = "BAJA";
  }
  if (laboratorios.length > 0) coincidencias.push("Laboratorio proveedor HDV: " + laboratorios.join(", "));
  it.coincidencia = coincidencias.filter(function(c, i) { return coincidencias.indexOf(c) === i; })
    .slice(0, 3).join("; ");
  return it;
}

function ordenNivel_(nivel) {
  return { ALTA: 0, MEDIA: 1, BAJA: 2 }[nivel];
}

// =====================================================================
// Mensajes
// =====================================================================

function emoji_(codigo) {
  return String.fromCodePoint(codigo);
}

// Emojis de los mensajes (con String.fromCodePoint para no danar la codificacion en el editor).
var E = {
  MED: 0x1F48A,        // pastilla
  DM: 0x1FA7A,         // estetoscopio
  ALI: 0x1F37D,        // plato con cubiertos
  COS: 0x1F9F4,        // frasco de locion
  TITULO: 0x1F4CC,     // chincheta
  FECHA: 0x1F4C5,      // calendario
  ID: 0x1F194,         // ID
  HDV: 0x1F3E5,        // hospital
  PDF: 0x1F4C4,        // documento
  ENLACE: 0x1F517,     // enlace
  RESUMEN: 0x1F4CA,    // grafico
  REVISAR: 0x1F50E,    // lupa
  DUDAS: 0x2753,       // signo de pregunta
  FICHA: 0x1F9FE,      // recibo (registro sanitario, lote, titular)
  IPS: 0x1FA7A         // estetoscopio (recomendacion para IPS)
};

// Contacto para dudas: enlace wa.me que abre el chat del QF (no envia nada ni consume cuota).
var CONTACTO_DUDAS = { nombre: "QF Juan Pablo Saavedra HDV", wa: "573245844408" };

function lineaContacto_() {
  return emoji_(E.DUDAS) + " Dudas: " + CONTACTO_DUDAS.nombre + " · https://wa.me/" + CONTACTO_DUDAS.wa;
}

function emojiNivel_(nivel) {
  return emoji_({ ALTA: 0x1F534, MEDIA: 0x1F7E0, BAJA: 0x26AA }[nivel]);
}

function etiquetaFuente_(fuente) {
  // Nombres oficiales de las direcciones de INVIMA.
  if (fuente === "MED") return emoji_(E.MED) + " Medicamentos y productos biológicos";
  if (fuente === "DM") return emoji_(E.DM) + " Dispositivos médicos y otras tecnologías";
  if (fuente === "ALI") return emoji_(E.ALI) + String.fromCodePoint(0xFE0F) + " Alimentos y bebidas";
  if (fuente === "COS") return emoji_(E.COS) + " Cosméticos, aseo y plaguicidas";
  return fuente;
}

// Clase de producto y programa de vigilancia. En la direccion de dispositivos INVIMA publica tambien
// reactivos de diagnostico in vitro: los distingue el campo «Programa de vigilancia» de la pagina.
function claseFuente_(it) {
  if (it.fuente === "MED") return { emoji: E.MED, nombre: "medicamento", programa: "farmacovigilancia" };
  if (it.fuente === "DM" && /REACTIVO/.test(normalizar_(it.programa || ""))) {
    return { emoji: 0x1F9EA, nombre: "reactivo de diagn\u00f3stico", programa: "reactivovigilancia" };
  }
  if (it.fuente === "DM") return { emoji: E.DM, nombre: "dispositivo m\u00e9dico", programa: "tecnovigilancia" };
  return null;
}

// Primera linea del mensaje: "<emoji> *DISPOSITIVO MEDICO · TECNOVIGILANCIA*".
function rotuloFuente_(it) {
  var c = claseFuente_(it);
  return c ? emoji_(c.emoji) + " *" + (c.nombre + " \u00b7 " + c.programa).toUpperCase() + "*" : etiquetaFuente_(it.fuente);
}

function nombreFuente_(it) {
  var c = claseFuente_(it);
  return c ? c.nombre : it.fuente;
}

function encabezado_(it) {
  var base = it.tipoCodigo === "IS" ? "Informe de seguridad" : "Alerta sanitaria";
  return base + (it.numero ? " No. " + it.numero + "-" + it.anio : "");
}

// Quita "Alerta sanitaria sobre:" / "Informe de seguridad sobre:", que ya va en el encabezado.
function tituloCorto_(titulo) {
  return String(titulo || "").replace(/^\s*(alerta\s+sanitaria|informe\s+de\s+seguridad)\s+sobre\s*:\s*/i, "").trim() || titulo;
}

// La fecha del listado de INVIMA no es confiable (alertas 2026 con fecha 2016-10-14): si su ano no
// coincide con el de la alerta, se muestra la fecha en que el bot la detecto.
function lineaFecha_(it) {
  var anioFecha = String(it.fecha || "").slice(0, 4);
  var extra = it.clasificacion ? " · " + it.clasificacion : "";
  if (it.fecha && (!it.anio || anioFecha === String(it.anio))) return emoji_(E.FECHA) + " Publicada: " + fechaInvima_(it.fecha) + extra;
  return emoji_(E.FECHA) + " Detectada: " + Utilities.formatDate(it.fechaDeteccion || new Date(), TZ, "dd-MM-yyyy") + extra;
}

// aaaa-mm-dd -> dd-mm-aaaa, como la muestra INVIMA ("Publicada el 30-10-2026").
function fechaInvima_(f) {
  var m = String(f || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + "-" + m[2] + "-" + m[1] : String(f || "");
}

function firma_() {
  return "_Bot Alertas INVIMA · Ecosistema de Vigilancia Digital del Servicio Farmacéutico HDV_\n" +
    "_Desarrollado por el QF Juan Pablo Saavedra_";
}

// Resumen semanal sin novedades.
function lineasSinNovedades_() {
  return [
    emoji_(0x2705) + " *Sin alertas sanitarias ni informes de seguridad nuevos reportados por el INVIMA*",
    "Listados monitoreados: medicamentos y productos biológicos; dispositivos médicos y otras tecnologías.",
    "_Vigilancia activa: revisiones diarias a las " + HORAS_REVISION.map(function(h) { return h + ":00"; }).join(", ") + "._"
  ];
}

// sinRecomendacion: version mas corta (sin la recomendacion para IPS ni el motivo de la IA) cuando el texto completo no cabe
// como pie de foto.
function formatearMensaje_(it, sinRecomendacion) {
  var lineas = [
    rotuloFuente_(it),
    emojiNivel_(it.nivel) + " *PRIORIDAD " + it.nivel + "* · [INVIMA-" + it.fuente + "]",
    "*" + encabezado_(it) + "*",
    "",
    emoji_(E.TITULO) + " " + tituloCorto_(it.titulo),
    lineaFecha_(it)
  ];
  var id = [];
  if (it.idDm) id.push("ID INVIMA: " + it.idDm);
  if (it.estadoDm) id.push("Estado: " + it.estadoDm);
  if (id.length > 0) lineas.push(emoji_(E.ID) + " " + id.join(" · "));
  var ficha = [];
  if (valorDetalle_(it.registroSanitario)) ficha.push("Registro sanitario: " + it.registroSanitario);
  if (valorDetalle_(it.loteSerial)) ficha.push("Lote/Serial: " + it.loteSerial);
  if (valorDetalle_(it.titular)) ficha.push("Titular: " + it.titular);
  if (ficha.length > 0) lineas.push(emoji_(E.FICHA) + " " + ficha.join(" · "));
  var motivoIa = sinRecomendacion ? "" : lineaIa_(it); // IA.gs
  if (motivoIa) lineas.push(motivoIa);
  if (it.coincidencia) {
    lineas.push("", emoji_(E.HDV) + " *Coincidencia HDV:*");
    it.coincidencia.split("; ").forEach(function(c) { lineas.push("• " + c); });
  }
  if (it.recomendacionIps && MOSTRAR_RECOMENDACION_IPS && !sinRecomendacion) {
    lineas.push("", emoji_(E.IPS) + " *Recomendación INVIMA para IPS y profesionales:*", it.recomendacionIps);
  }
  lineas.push("", emoji_(E.PDF) + " PDF: " + it.url, lineaContacto_(), "", firma_());
  return lineas.join("\n");
}

function valorDetalle_(v) {
  return !!v && v !== "\u2014" && v !== "-";
}

// Mensaje unico cuando hay mas de MAX_MENSAJES alertas inmediatas en una ejecucion.
function formatearAgrupado_(items) {
  var lineas = ["[INVIMA] " + emoji_(E.REVISAR) + " *" + items.length + " alertas nuevas*", "_Resumen agrupado_"];
  items.forEach(function(it) {
    lineas.push("", emojiNivel_(it.nivel) + " *" + encabezado_(it) + "* · " + etiquetaFuente_(it.fuente),
      emoji_(E.TITULO) + " " + tituloCorto_(it.titulo));
    if (it.coincidencia) lineas.push(emoji_(E.HDV) + " " + it.coincidencia.split("; ")[0]);
    lineas.push(emoji_(E.ENLACE) + " " + it.url);
  });
  lineas.push("", lineaContacto_(), "", firma_());
  return lineas.join("\n");
}

// =====================================================================
// Envio GREEN-API (solo a GA_CHAT_ID)
// =====================================================================

function enviarWhatsApp_(mensaje, enviarReal) {
  if (!enviarReal) {
    Logger.log("[SIMULADO - no enviado]\n%s", mensaje);
    return { ok: true, simulado: true };
  }
  return llamarGreenApi_("sendMessage", { message: mensaje });
}

// Alerta individual: si es de una fuente con foto, envia la foto del producto (primer JPEG util del
// PDF) con el texto al pie (sendFileByUpload). Si no hay foto, el texto es muy largo o el envio de la
// foto falla por otra causa que no sea el 466, se envia como texto. Cuenta como un solo mensaje.
function enviarAlerta_(mensaje, it, enviarReal) {
  // DM (FUENTES_FOTO_ANEXO): si la pagina no trae "Registro fotografico", la foto se busca en los anexos.
  var fotoAnx = (FOTO_EN_ALERTAS && FUENTES_FOTO_ANEXO.indexOf(it.fuente) >= 0 && !(it.fotos && it.fotos.length > 0))
    ? fotoAnexos_(it) : null;
  // Si el texto completo no cabe como pie de foto, se prefiere la foto sin la recomendacion para IPS ni el motivo de la IA.
  if (mensaje.length > MAX_CARACTERES_PIE && ((it.recomendacionIps && MOSTRAR_RECOMENDACION_IPS) || lineaIa_(it)) &&
      (FUENTES_CON_FOTO.indexOf(it.fuente) >= 0 || (it.fotos && it.fotos.length > 0) || fotoAnx)) {
    var corto = formatearMensaje_(it, true);
    if (corto.length <= MAX_CARACTERES_PIE) mensaje = corto;
  }
  if (mensaje.length > MAX_CARACTERES_PIE) return enviarWhatsApp_(mensaje, enviarReal);
  // 1) Foto del "Registro fotografico" de la pagina de INVIMA (cualquier fuente): GREEN-API la toma de la URL.
  if (FOTO_EN_ALERTAS && it.fotos && it.fotos.length > 0) {
    if (!enviarReal) {
      Logger.log("[SIMULADO - foto de la pagina INVIMA %s, texto al pie]\n%s", it.fotos[0], mensaje);
      return { ok: true, simulado: true, foto: true };
    }
    var rg = llamarGreenApi_("sendFileByUrl", { urlFile: it.fotos[0], fileName: nombreFoto_(it, it.fotos[0]), caption: mensaje });
    if (rg.ok) { rg.foto = true; return rg; }
    if (rg.cuota) return rg;
    Logger.log("[%s] Foto de la pagina no enviada (%s); se intenta el PDF.", it.clave, rg.error || "");
    Utilities.sleep(ESPERA_MENSAJES_MS);
  }
  // 2) Foto JPEG del PDF (solo fuentes con foto en el PDF).
  var foto = fotoAnx || fotoProducto_(it);
  if (!foto) return enviarWhatsApp_(mensaje, enviarReal);
  if (!enviarReal) {
    Logger.log("[SIMULADO - foto %s KB %sx%s, texto al pie]\n%s", foto.kb, foto.ancho, foto.alto, mensaje);
    return { ok: true, simulado: true, foto: true };
  }
  var r = llamarGreenApi_("sendFileByUpload", {
    file: Utilities.newBlob(foto.bytes, "image/jpeg", nombreFoto_(it)),
    fileName: nombreFoto_(it),
    caption: mensaje
  });
  if (r.ok) {
    r.foto = true;
    return r;
  }
  if (r.cuota) return r;
  Logger.log("[%s] Foto no enviada (%s); se envia como texto.", it.clave, r.error || "");
  Utilities.sleep(ESPERA_MENSAJES_MS);
  return enviarWhatsApp_(mensaje, enviarReal);
}

// Pregunta de la encuesta, p. ej.:
// "<rojo> Alerta sanitaria No. 329-2026 (medicamento): ¿recibió y socializó esta información en su servicio?"
function preguntaEncuesta_(it) {
  return emojiNivel_(it.nivel) + " " + encabezado_(it) + " (" + nombreFuente_(it) + "): " +
    "\u00bfrecibi\u00f3 y socializ\u00f3 esta informaci\u00f3n en su servicio?";
}

function opcionesEncuesta_() {
  return OPCIONES_ENCUESTA.map(function(o) { return { optionName: emoji_(o[0]) + " " + o[1] }; });
}

// Encuesta de una sola respuesta despues de la alerta. Va al mismo grupo (GA_CHAT_ID): en el plan
// Developer de GREEN-API el limite es de chats distintos por mes, no de mensajes, asi que no abre chat nuevo.
function enviarEncuesta_(it, enviarReal) {
  if (!ENCUESTA_ACTIVA) return { ok: true, omitida: true };
  var datos = { message: preguntaEncuesta_(it), options: opcionesEncuesta_(), multipleAnswers: false };
  if (!enviarReal) {
    Logger.log("[SIMULADO - encuesta no enviada]\n%s\n%s", datos.message,
      datos.options.map(function(o) { return "  ( ) " + o.optionName; }).join("\n"));
    return { ok: true, simulado: true };
  }
  var r = llamarGreenApi_("sendPoll", datos);
  if (!r.ok) Logger.log("[%s] Encuesta no enviada (%s).", it.clave, r.error || "");
  return r;
}

// Descarga el PDF de la alerta solo para extraer la foto del producto; no se analiza su texto.
function fotoProducto_(it) {
  if (!FOTO_EN_ALERTAS || FUENTES_CON_FOTO.indexOf(it.fuente) < 0 || !it.url || !/(\.pdf|\/pdf)$/i.test(it.url)) return null;
  try {
    var resp = UrlFetchApp.fetch(it.url, { muteHttpExceptions: true, headers: { "User-Agent": USER_AGENT } });
    if (resp.getResponseCode() !== 200) {
      Logger.log("[%s] PDF HTTP %s: se envia sin foto.", it.clave, resp.getResponseCode());
      return null;
    }
    return elegirFoto_(extraerJpegsPdf_(resp.getBlob().getBytes()).jpegs);
  } catch (e) {
    Logger.log("[%s] No se pudo extraer la foto (%s): se envia sin foto.", it.clave, e);
    return null;
  }
}

// Foto desde los anexos PDF de la pagina de detalle (comunicado del fabricante). Revisa hasta
// MAX_ANEXOS_FOTO anexos; si ninguno muestra el dispositivo (FotoDM.gs), la alerta sale como texto.
function fotoAnexos_(it) {
  var anexos = (it.anexos || []).slice(0, MAX_ANEXOS_FOTO);
  for (var i = 0; i < anexos.length; i++) {
    try {
      var resp = UrlFetchApp.fetch(anexos[i], { muteHttpExceptions: true, headers: { "User-Agent": USER_AGENT } });
      if (resp.getResponseCode() !== 200) continue;
      var bytes = resp.getBlob().getBytes();
      if (bytes.length > MAX_KB_ANEXO * 1024) continue;
      var foto = elegirFotoDispositivo_(it, extraerJpegsPdf_(bytes).jpegs); // FotoDM.gs
      if (foto) return foto;
    } catch (e) {
      Logger.log("[%s] Anexo sin foto (%s).", it.clave, e);
    }
  }
  return null;
}

// Las imagenes del sitio de INVIMA (/web/image/<id>) son PNG y su URL no trae extension.
function nombreFoto_(it, url) {
  var m = String(url || "").match(/\.(png|jpe?g|webp)$/i);
  var ext = m ? m[1].toLowerCase() : (/\/web\/image\//.test(String(url || "")) ? "png" : "jpg");
  return String(it.clave).replace(/[^A-Za-z0-9-]+/g, "_") + "." + ext;
}

// Destino por fuente: si existe la propiedad GA_CHAT_ID_<FUENTE> (p. ej. GA_CHAT_ID_DM para dispositivos
// medicos -> grupo de Tecnovigilancia) y la alerta es de esa fuente, va a ese grupo; si no, a GA_CHAT_ID.
// FUENTE_ENVIO_ se fija antes de cada envio de una fuente: alertas, agrupados, avisos tecnicos y resumen.
var FUENTE_ENVIO_ = "";

function chatDestino_(props) {
  if (FUENTE_ENVIO_ === "DM" && DDM_WHAPI_CAIDO_) return props.getProperty("GA_CHAT_ID"); // respaldo de DestinoDM.gs
  var porFuente = FUENTE_ENVIO_ ? props.getProperty("GA_CHAT_ID_" + FUENTE_ENVIO_) : "";
  return porFuente || props.getProperty("GA_CHAT_ID");
}

// Unica salida hacia GREEN-API: siempre a un grupo (GA_CHAT_ID o el de su fuente), maneja el 466 sin reintentar.
// Excepcion: lo de dispositivos medicos sale por Whapi si dmPorWhapi_ (DestinoDM.gs) esta configurado.
function llamarGreenApi_(metodo, datos) {
  var porWhapi = dmPorWhapi_(metodo, datos);
  if (porWhapi) return porWhapi;
  var props = PropertiesService.getScriptProperties();
  var apiUrl = props.getProperty("GA_API_URL");
  var id = props.getProperty("GA_ID");
  var token = props.getProperty("GA_TOKEN");
  var chatId = chatDestino_(props);
  if (!apiUrl || !id || !token || !chatId) {
    Logger.log("Faltan propiedades GA_API_URL / GA_ID / GA_TOKEN / GA_CHAT_ID.");
    return { ok: false, error: "Faltan propiedades GA_*" };
  }
  if (!/@g\.us$/.test(chatId)) {
    Logger.log("GA_CHAT_ID no corresponde a un grupo (@g.us); envio bloqueado.");
    return { ok: false, error: "GA_CHAT_ID no es un grupo" };
  }
  var cuerpo = { chatId: chatId };
  Object.keys(datos).forEach(function(k) { cuerpo[k] = datos[k]; });
  // Los archivos van como multipart/form-data al servidor de medios (GA_MEDIA_URL o, si falta, el de la
  // API con "media" en vez de "api"); si ese servidor no responde (DNS, conexion), se intenta en el de
  // la API. Un error de conexion significa que no se entrego nada, asi que no hay riesgo de duplicar.
  // El resto de metodos va como JSON al servidor de la API.
  var archivo = metodo === "sendFileByUpload";
  var bases = archivo
    ? [props.getProperty("GA_MEDIA_URL"), apiUrl.replace(".api.", ".media."), apiUrl]
    : [apiUrl];
  bases = bases.filter(function(b, k) { return b && bases.indexOf(b) === k; });
  var opciones = archivo
    ? { method: "post", payload: cuerpo, muteHttpExceptions: true }
    : { method: "post", contentType: "application/json", payload: JSON.stringify(cuerpo), muteHttpExceptions: true };
  var ultimoError = "";
  for (var k = 0; k < bases.length; k++) {
    var resp;
    try {
      resp = UrlFetchApp.fetch(String(bases[k]).replace(/\/+$/, "") + "/waInstance" + id + "/" + metodo + "/" + token, opciones);
    } catch (err) {
      ultimoError = ocultar_(String(err), token);
      Logger.log("GREEN-API %s excepcion: %s", metodo, ultimoError);
      continue;
    }
    var codigo = resp.getResponseCode();
    if (codigo === 200) return { ok: true, codigo: codigo };
    if (codigo === 466) {
      Logger.log("GREEN-API 466 (%s): cuota mensual excedida. No se reintenta.", metodo);
      return { ok: false, cuota: true, codigo: codigo, error: "HTTP 466 cuota excedida" };
    }
    var texto = ocultar_(resp.getContentText().substring(0, 300), token);
    Logger.log("GREEN-API %s HTTP %s: %s", metodo, codigo, texto);
    return { ok: false, codigo: codigo, error: "HTTP " + codigo };
  }
  return { ok: false, error: ultimoError };
}

// Muestra el chatId de un grupo de WhatsApp sin usar getContacts ni getChats: alguien escribe
// MARCA_ID_GRUPO (p. ej. "ID BOT") en el grupo y esta funcion lo busca en los mensajes entrantes de
// las ultimas 24 h (lastIncomingMessages, solo lectura). No envia nada ni registra otros mensajes.
var MARCA_ID_GRUPO = "ID BOT";

function buscarIdGrupo() {
  var props = PropertiesService.getScriptProperties();
  var apiUrl = props.getProperty("GA_API_URL");
  var id = props.getProperty("GA_ID");
  var token = props.getProperty("GA_TOKEN");
  if (!apiUrl || !id || !token) {
    Logger.log("Faltan propiedades GA_API_URL / GA_ID / GA_TOKEN.");
    return [];
  }
  var resp;
  try {
    resp = UrlFetchApp.fetch(apiUrl.replace(/\/+$/, "") + "/waInstance" + id + "/lastIncomingMessages/" + token +
      "?minutes=1440", { method: "get", muteHttpExceptions: true });
  } catch (err) {
    Logger.log("GREEN-API lastIncomingMessages excepcion: %s", ocultar_(String(err), token));
    return [];
  }
  if (resp.getResponseCode() !== 200) {
    Logger.log("GREEN-API lastIncomingMessages HTTP %s: %s", resp.getResponseCode(),
      ocultar_(resp.getContentText().substring(0, 300), token));
    return [];
  }
  var marca = normalizar_(MARCA_ID_GRUPO);
  var vistos = {};
  JSON.parse(resp.getContentText()).forEach(function(m) {
    var texto = m.textMessage || (m.extendedTextMessage && m.extendedTextMessage.text) || "";
    if (!/@g\.us$/.test(String(m.chatId)) || normalizar_(texto).indexOf(marca) < 0) return;
    vistos[m.chatId] = m.senderName || m.senderId || "";
  });
  var grupos = Object.keys(vistos);
  if (grupos.length === 0) {
    Logger.log("No hay mensajes con \"%s\" en grupos en las ultimas 24 h. Escriba %s en el grupo (el numero del bot debe ser miembro) y vuelva a ejecutar.",
      MARCA_ID_GRUPO, MARCA_ID_GRUPO);
  }
  grupos.forEach(function(chatId) {
    Logger.log("Grupo con \"%s\" (escrito por %s): GA_CHAT_ID = %s", MARCA_ID_GRUPO, vistos[chatId], chatId);
  });
  return grupos;
}

// Evita que el token aparezca en registros o en la hoja.
function ocultar_(texto, token) {
  return token ? String(texto).split(token).join("***") : String(texto);
}

// =====================================================================
// Hoja de control
// =====================================================================

function abrirHoja_() {
  var ssId = PropertiesService.getScriptProperties().getProperty("SS_ID");
  if (!ssId) throw new Error("Falta la propiedad SS_ID.");
  return SpreadsheetApp.openById(ssId);
}

// Devuelve las filas como objetos con las claves del encabezado.
function leerFilas_(hoja) {
  if (!hoja) throw new Error("Falta una pestana de control. Ejecute inicializarHoja().");
  var datos = hoja.getDataRange().getValues();
  if (datos.length < 2) return [];
  var enc = datos[0].map(function(h) { return String(h).trim().toLowerCase(); });
  return datos.slice(1).map(function(fila) {
    var o = {};
    enc.forEach(function(h, i) { o[h] = fila[i]; });
    return o;
  });
}

// Fuentes activas de Config_Fuentes. Con soloFuente se devuelve unicamente esa (activa o no); si no
// esta en la hoja pero si en FUENTES_DEFECTO, se usa la URL por defecto.
function leerFuentes_(ss, soloFuente) {
  var filas = leerFilas_(ss.getSheetByName("Config_Fuentes")).filter(function(f) {
    if (!f.fuente || !f.url) return false;
    if (soloFuente) return String(f.fuente).trim().toUpperCase() === soloFuente;
    return normalizar_(f.activa) !== "NO";
  });
  if (filas.length === 0 && soloFuente) {
    var defecto = FUENTES_DEFECTO.filter(function(f) { return f.fuente === soloFuente; })[0];
    if (defecto) return [defecto];
    throw new Error("La fuente " + soloFuente + " no esta en Config_Fuentes ni en FUENTES_DEFECTO.");
  }
  if (filas.length === 0) throw new Error("Config_Fuentes no tiene fuentes activas.");
  return filas.map(function(f) {
    return { fuente: String(f.fuente).trim().toUpperCase(), url: migrarUrlFuente_(String(f.url).trim()) };
  });
}

function clavesHistorico_(ss) {
  var hoja = ss.getSheetByName("Historico");
  if (!hoja) throw new Error("Falta la pestana Historico. Ejecute inicializarHoja().");
  var claves = {};
  var ultima = hoja.getLastRow();
  if (ultima < 2) return claves;
  // Valor: titulo normalizado (para reconocer alertas guardadas con la clave anterior).
  // Indice adicional por fuente + titulo + fecha de publicacion: en el sitio nuevo algunas alertas
  // (p. ej. "Alerta sanitaria especial") no traen numero, aunque el sitio anterior lo daba en el PDF.
  hoja.getRange(2, 1, ultima - 1, 7).getValues().forEach(function(f) {
    if (!f[0]) return;
    claves[String(f[0])] = normalizar_(f[4]) || true;
    claves[claveTitulo_(f[1], f[4], f[6])] = true;
  });
  return claves;
}

// La alerta ya esta en el Historico, con su clave actual o con la clave anterior y el mismo titulo.
function claveTitulo_(fuente, titulo, fecha) {
  var f = fecha instanceof Date ? Utilities.formatDate(fecha, TZ, "yyyy-MM-dd") : String(fecha || "");
  return "#T#" + fuente + "|" + normalizar_(tituloCorto_(String(titulo || ""))) + "|" + f;
}

function yaRegistrada_(claves, it) {
  if (claves[it.clave]) return true;
  if (!it.numero && claves[claveTitulo_(it.fuente, it.titulo, it.fecha)]) return true;
  return !!it.claveAnterior && claves[it.claveAnterior] === normalizar_(it.titulo);
}

function persistirItems_(hoja, items, enviado) {
  if (items.length === 0) return;
  asegurarColumnasIa_(hoja); // IA.gs: columnas ia_motivo, ia_lotes e ia_tokens
  var inicio = hoja.getLastRow() + 1;
  var filas = items.map(function(it, i) {
    it.fila = inicio + i;
    it.enviado = enviado;
    return [it.clave, it.fuente, it.numero, it.anio, it.titulo, it.tipo, it.fecha, it.url,
      it.fechaDeteccion, it.nivel, it.coincidencia, enviado,
      it.registroSanitario || "", it.loteSerial || "", it.titular || "", it.idDm || ""].concat(filaIa_(it));
  });
  hoja.getRange(inicio, 1, filas.length, filas[0].length).setValues(filas);
}

function escribirLog_(ss, registros, modo) {
  var hoja = ss.getSheetByName("Log");
  if (!hoja || registros.length === 0) return;
  var ahora = new Date();
  var filas = registros.map(function(r) {
    var estado = modo.nombre === "REVISION" ? r.estado : modo.nombre + "/" + r.estado;
    return [ahora, r.fuente, r.leidos, r.nuevos, r.enviados, estado, r.error];
  });
  hoja.getRange(hoja.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
}

// =====================================================================
// Diagnostico (solo lectura: no envia mensajes ni escribe en la hoja)
// =====================================================================

function probarAcceso() {
  var objetivos = FUENTES_DEFECTO.map(function(f) {
    return { fuente: f.fuente, url: urlPagina_(f.url, 0) };
  });
  objetivos.push({ fuente: "INDICE", url: URL_INDICE_ALERTAS });

  objetivos.forEach(function(obj, i) {
    if (i > 0) Utilities.sleep(ESPERA_FUENTES_MS);
    var inicio = Date.now();
    try {
      var resp = UrlFetchApp.fetch(obj.url, {
        muteHttpExceptions: true,
        followRedirects: true,
        headers: { "User-Agent": USER_AGENT }
      });
      var html = resp.getContentText("UTF-8");
      var pdfs = (html.match(REGEX_PDF_ALERTA) || []).concat(html.match(/\/alertas-sanitarias\/\d+\/pdf/g) || []);
      Logger.log("[%s] %s", obj.fuente, obj.url);
      Logger.log("   HTTP=%s | longitud HTML=%s | enlaces PDF=%s | alertas leidas=%s | %s ms",
        resp.getResponseCode(), html.length, pdfs.length,
        obj.fuente === "INDICE" ? "-" : parsearListado_(html, obj.fuente).length, Date.now() - inicio);
      if (pdfs.length > 0) Logger.log("   Primer PDF: %s", pdfs[0]);
      else Logger.log("   Pagina sin alertas: %s", describirPagina_(html));
      registrarEnlacesAlertas_(html);
    } catch (err) {
      Logger.log("[%s] %s -> EXCEPCION: %s", obj.fuente, obj.url, err);
    }
  });
}

// Diagnostico del sitio nuevo de INVIMA (22/10/2026: las rutas de MED, DM e indice devuelven la
// misma pagina, sin el listado anterior). Registra lo necesario para ubicar el listado nuevo:
// enlaces relevantes, scripts, URLs de API/JSON en el HTML, marcadores de plataforma y un fragmento
// alrededor de la primera mencion de alertas. Solo lectura; no envia nada.
function inspeccionarSitioInvima() {
  var url = urlPagina_(FUENTES_DEFECTO[0].url, 0);
  var r = descargar_(url);
  var html = r.html || "";
  Logger.log("[INSPECCION] %s -> HTTP %s, %s caracteres", url, r.codigo, html.length);
  inspeccionHtml_(html).forEach(function(linea) { Logger.log(linea); });
}

// Analisis del sitio nuevo de INVIMA para decidir que mas puede aprovechar el bot: filtros
// (direccion, tipo, anio), formulario de busqueda, feeds RSS/JSON, tarjetas por direccion y la
// estructura de la pagina de detalle de una alerta. Solo lectura; no envia nada ni escribe en la hoja.
function analizarSitioInvima() {
  var indice = descargar_(URL_INDICE_ALERTAS);
  Logger.log("[INDICE] %s -> HTTP %s, %s caracteres", URL_INDICE_ALERTAS, indice.codigo, (indice.html || "").length);
  analisisIndice_(indice.html || "").forEach(function(l) { Logger.log(l); });

  var detalleUrl = "";
  Object.keys(DIRECCION_FUENTE).forEach(function(fuente) {
    Utilities.sleep(ESPERA_FUENTES_MS);
    var url = BASE_INVIMA + "/alertas-sanitarias?direccion=" + DIRECCION_FUENTE[fuente];
    var r = descargar_(url);
    var items = parsearListado_(r.html || "", fuente);
    var sinNumero = items.filter(function(it) { return !it.numero; }).length;
    var sinPdf = items.filter(function(it) { return !/\/pdf$/.test(it.url); }).length;
    Logger.log("[%s] %s -> HTTP %s, %s tarjetas (%s sin numero, %s sin PDF). Primeras: %s", fuente, url, r.codigo,
      items.length, sinNumero, sinPdf, items.slice(0, 3).map(function(it) {
        return (it.numero ? it.numero + "-" + it.anio : "s/n") + " " + it.titulo.substring(0, 50) + " [" + it.fecha +
          (it.clasificacion ? " · " + it.clasificacion : "") + (it.estadoDm ? " · " + it.estadoDm : "") + "]";
      }).join(" | "));
    if (!detalleUrl && items[0] && items[0].urlDetalle) detalleUrl = items[0].urlDetalle;
  });

  if (detalleUrl) {
    Utilities.sleep(ESPERA_FUENTES_MS);
    var d = descargar_(detalleUrl);
    Logger.log("[DETALLE] %s -> HTTP %s, %s caracteres", detalleUrl, d.codigo, (d.html || "").length);
    analisisDetalle_(d.html || "").forEach(function(l) { Logger.log(l); });
  }
}

function analisisIndice_(html) {
  var lineas = [];
  var unicos = function(arr) {
    var v = {};
    return arr.filter(function(x) { if (v[x]) return false; v[x] = true; return true; });
  };
  var cap = function(re, grupo) {
    var out = [], m;
    while ((m = re.exec(html)) !== null) out.push(m[grupo]);
    return unicos(out);
  };
  lineas.push("FILTROS direccion=: " + cap(/[?&]direccion=(\w+)/g, 1).join(", "));
  lineas.push("FILTROS tipo=: " + cap(/[?&]tipo=(\w+)/g, 1).join(", "));
  var otrosParametros = cap(/href="[^"]*\/alertas-sanitarias[^"]*[?&](\w+)=/g, 1).filter(function(p) { return p !== "direccion" && p !== "tipo"; });
  lineas.push("OTROS PARAMETROS en enlaces: " + (otrosParametros.join(", ") || "ninguno"));
  var forms = [];
  var reForm = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi, f;
  while ((f = reForm.exec(html)) !== null) {
    var attrs = f[1], cuerpo = f[2];
    var action = (attrs.match(/action="([^"]*)"/) || [0, "(sin action)"])[1];
    var method = (attrs.match(/method="([^"]*)"/) || [0, "get"])[1];
    var nombres = [], m2, re2 = /<(?:input|select)\b[^>]*name="([^"]+)"/g;
    while ((m2 = re2.exec(cuerpo)) !== null) nombres.push(m2[1]);
    var anios = [], re3 = /<option[^>]*value="(\d{4}|)"[^>]*>/g;
    while ((m2 = re3.exec(cuerpo)) !== null) anios.push(m2[1] || "(todos)");
    forms.push(method.toUpperCase() + " " + action + " campos=" + unicos(nombres).join(",") + (anios.length ? " anios=" + unicos(anios).join(",") : ""));
  }
  lineas.push("FORMULARIOS (" + forms.length + "): " + (forms.join(" | ") || "ninguno"));
  var feeds = cap(/<link[^>]+rel="alternate"[^>]+href="([^"]+)"/gi, 1)
    .concat(cap(/href="([^"]*(?:\.rss|\.xml|\.json|\/feed|\/api\/)[^"]*)"/gi, 1));
  lineas.push("FEEDS RSS/JSON/API: " + (unicos(feeds).join(" | ") || "ninguno"));
  lineas.push("TOTAL: " + ((html.match(/inv-lst-conteo"[^>]*>\s*([^<]+?)\s*</) || [0, "?"])[1]));
  var dirs = {}, m;
  var reDir = /inv-lst-tarjeta inv-dir--(\w+)/g;
  while ((m = reDir.exec(html)) !== null) dirs[m[1]] = (dirs[m[1]] || 0) + 1;
  lineas.push("TARJETAS en el indice por direccion: " + JSON.stringify(dirs));
  lineas.push("PAGINACION: " + cap(/href="([^"]*\/alertas-sanitarias\/page\/\d+[^"]*)"/g, 1).join(" | "));
  var clases = cap(/class="(inv-[\w-]+)/g, 1);
  lineas.push("CLASES inv-* (" + clases.length + "): " + clases.join(" "));
  return lineas;
}

function analisisDetalle_(html) {
  var lineas = [];
  var cuerpo = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
  var titulos = [], m, re = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi;
  while ((m = re.exec(cuerpo)) !== null) titulos.push("h" + m[1] + ": " + limpiarTexto_(m[2]).substring(0, 80));
  lineas.push("ENCABEZADOS: " + (titulos.join(" | ") || "ninguno"));
  var imgs = [], re2 = /<img[^>]+src="([^"]+)"/gi;
  while ((m = re2.exec(cuerpo)) !== null) {
    if (!/icono|icon|logo|direcciones\/|static\/src\/img|\.svg/i.test(m[1])) imgs.push(m[1]);
  }
  lineas.push("IMAGENES (sin iconos ni logos): " + (imgs.join(" | ") || "ninguna"));
  var pdfs = [], re3 = /href="([^"]*(?:\/pdf|\.pdf)[^"]*)"/gi;
  while ((m = re3.exec(cuerpo)) !== null) pdfs.push(m[1]);
  lineas.push("PDF: " + (pdfs.join(" | ") || "ninguno"));
  var clases = {}, re4 = /class="(inv-[\w-]+)/g;
  while ((m = re4.exec(cuerpo)) !== null) clases[m[1]] = (clases[m[1]] || 0) + 1;
  lineas.push("CLASES inv-*: " + Object.keys(clases).join(" "));
  // Campos etiquetados: "Etiqueta: valor", <dt>/<dd>, <th>/<td> o pares de spans.
  var campos = [], re5 = /<(?:dt|th|strong|b|label|span[^>]*etiqueta[^>]*)[^>]*>\s*([^<:]{2,40}):?\s*<\/(?:dt|th|strong|b|label|span)>\s*(?:<[^>]+>\s*)*([^<]{1,120})/gi;
  while ((m = re5.exec(cuerpo)) !== null && campos.length < 30) campos.push(limpiarTexto_(m[1]) + " = " + limpiarTexto_(m[2]).substring(0, 80));
  lineas.push("CAMPOS: " + (campos.join(" | ") || "ninguno reconocido"));
  var i = cuerpo.indexOf("inv-det") >= 0 ? cuerpo.indexOf("inv-det") : cuerpo.search(/<main|<article|id="wrap"/i);
  lineas.push("FRAGMENTO: " + (i < 0 ? "(no se ubico el contenido principal)" : cuerpo.substring(i, i + 3000).replace(/\s+/g, " ")));
  return lineas;
}

function inspeccionHtml_(html) {
  var lineas = [];
  var unicos = function(arr, max) {
    var vistos = {};
    return arr.filter(function(x) { if (vistos[x]) return false; vistos[x] = true; return true; }).slice(0, max);
  };
  var hrefs = [];
  var re = /href=["']([^"']+)["']/gi, m;
  while ((m = re.exec(html)) !== null) hrefs.push(m[1]);
  var relevantes = unicos(hrefs.filter(function(h) {
    return /alert|pdf|informe|medicament|dispositiv|ckfinder|seguridad|api|json/i.test(h);
  }), 60);
  lineas.push("ENLACES relevantes (" + relevantes.length + "): " + relevantes.join(" | "));
  var scripts = [];
  re = /<script[^>]+src=["']([^"']+)["']/gi;
  while ((m = re.exec(html)) !== null) scripts.push(m[1]);
  lineas.push("SCRIPTS (" + scripts.length + "): " + unicos(scripts, 40).join(" | "));
  var urls = html.match(/https?:\/\/[^"'\s<>)\\]+/g) || [];
  var api = unicos(urls.filter(function(u) { return /api|json|graphql|alert|wp-json|search|feed/i.test(u); }), 40);
  lineas.push("URLS API/JSON (" + api.length + "): " + api.join(" | "));
  var marcas = ["views-row", "alertas-invima-list", "ckfinder", "__NEXT_DATA__", "__NUXT__", "wp-json", "wp-content",
    "shopify", "drupal", "data-reactroot", "ng-version", "liferay", "sharepoint", "Alerta sanitaria", "Informe de seguridad"];
  lineas.push("MARCADORES: " + marcas.map(function(k) {
    return k + "=" + (html.split(k).length - 1);
  }).join(", "));
  var cuerpo = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
  var i = cuerpo.search(/Alerta sanitaria(?! e informes)|Informe de seguridad No|No_?\s*#?\d+-20\d\d/i);
  lineas.push(i < 0 ? "FRAGMENTO: no hay menciones de alertas fuera de scripts y estilos"
    : "FRAGMENTO: " + cuerpo.substring(Math.max(0, i - 1500), i + 1500).replace(/\s+/g, " "));
  return lineas;
}

// Registra el HTML que rodea los dos primeros enlaces PDF (alertas o informes)
// de cada fuente, para conocer el marcado real de cada item (titulo, tipo, fecha, "Ver").
function volcarMuestraHtml() {
  FUENTES_DEFECTO.forEach(function(f, i) {
    if (i > 0) Utilities.sleep(ESPERA_FUENTES_MS);
    var resp = UrlFetchApp.fetch(urlPagina_(f.url, 0), {
      muteHttpExceptions: true,
      headers: { "User-Agent": USER_AGENT }
    });
    var html = resp.getContentText("UTF-8");
    Logger.log("[%s] HTTP=%s", f.fuente, resp.getResponseCode());
    var re = new RegExp(REGEX_PDF_LISTADO.source, "gi");
    var m, n = 0, desde = 0;
    while ((m = re.exec(html)) !== null && n < 2) {
      var ini = Math.max(desde, m.index - 2500);
      var fin = Math.min(html.length, m.index + 400);
      Logger.log("[%s] MUESTRA %s:\n%s", f.fuente, n + 1, html.substring(ini, fin).replace(/\s+/g, " "));
      desde = fin;
      n++;
    }
  });
}

// Recorre las alertas de Historico (todas las fuentes y tipos), descarga su PDF, extrae las
// imagenes JPEG incrustadas y coloca la foto candidata mas grande en la pestana Diag_Imagenes.
// Trabaja por lotes: cada ejecucion continua donde quedo la anterior (claves ya presentes en
// Diag_Imagenes) y se detiene antes del limite de 6 minutos de Apps Script. No envia nada.
function diagnosticarImagenesPdf() {
  var inicio = Date.now();
  var ss = abrirHoja_();
  var hoja = hojaDiagnostico_(ss, false);
  var hechas = {};
  leerFilas_(hoja).forEach(function(f) { if (f.clave) hechas[String(f.clave)] = true; });
  var pendientes = leerFilas_(ss.getSheetByName("Historico")).filter(function(h) {
    return h.clave && h.url_pdf && !hechas[String(h.clave)];
  });
  var procesadas = 0;
  for (var k = 0; k < pendientes.length; k++) {
    if (Date.now() - inicio > MAX_MS_DIAGNOSTICO) break;
    diagnosticarPdf_(hoja, pendientes[k]);
    procesadas++;
  }
  var faltan = pendientes.length - procesadas;
  Logger.log("Lote listo: %s alertas revisadas, faltan %s.%s", procesadas, faltan,
    faltan > 0 ? " Vuelva a ejecutar diagnosticarImagenesPdf() para continuar." : "");
  if (faltan === 0) resumirDiagnostico_(hoja);
}

// Borra la pestana Diag_Imagenes para repetir el diagnostico desde cero.
function reiniciarDiagnosticoImagenes() {
  hojaDiagnostico_(abrirHoja_(), true);
  Logger.log("Diag_Imagenes reiniciada.");
}

function hojaDiagnostico_(ss, limpiar) {
  var hoja = ss.getSheetByName("Diag_Imagenes") || ss.insertSheet("Diag_Imagenes");
  var enc = ["clave", "titulo", "kb_pdf", "imagenes_en_pdf", "jpeg_encontrados", "jpeg_elegido", "nivel",
    "otras_imagenes", "foto"];
  var actual = hoja.getLastRow() > 0 ? hoja.getRange(1, 1, 1, enc.length).getValues()[0].join("|") : "";
  if (limpiar || actual !== enc.join("|")) {
    hoja.getImages().forEach(function(img) { img.remove(); });
    hoja.clear();
    hoja.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight("bold");
    hoja.setColumnWidth(8, 260);
    hoja.setColumnWidth(9, 320);
  }
  return hoja;
}

function diagnosticarPdf_(hoja, h) {
  var fila = hoja.getLastRow() + 1;
  var resultado = { kbPdf: 0, totalImagenes: 0, jpegs: [], otras: [] };
  var error = "";
  try {
    Utilities.sleep(ESPERA_FUENTES_MS);
    var resp = UrlFetchApp.fetch(String(h.url_pdf), { muteHttpExceptions: true, headers: { "User-Agent": USER_AGENT } });
    if (resp.getResponseCode() !== 200) throw new Error("HTTP " + resp.getResponseCode());
    var bytes = resp.getBlob().getBytes();
    resultado = extraerJpegsPdf_(bytes);
    resultado.kbPdf = Math.round(bytes.length / 1024);
  } catch (e) {
    error = String(e);
  }
  var elegida = elegirFoto_(resultado.jpegs);
  var jpegs = resultado.jpegs.map(function(j) { return j.kb + " KB " + j.ancho + "x" + j.alto; }).join("; ");
  hoja.getRange(fila, 1, 1, 8).setValues([[h.clave, tituloCorto_(String(h.titulo)), resultado.kbPdf,
    resultado.totalImagenes, error || jpegs || "ninguno",
    elegida ? elegida.kb + " KB " + elegida.ancho + "x" + elegida.alto : "—", h.nivel || "—",
    resultado.otras.join("; ") || "—"]]);
  if (elegida) {
    try {
      hoja.setRowHeight(fila, 160);
      var img = hoja.insertImage(Utilities.newBlob(elegida.bytes, "image/jpeg", h.clave + ".jpg"), 9, fila);
      var escala = Math.min(310 / (elegida.ancho || 310), 150 / (elegida.alto || 150), 1);
      img.setWidth(Math.round((elegida.ancho || 310) * escala)).setHeight(Math.round((elegida.alto || 150) * escala));
    } catch (e2) {
      hoja.getRange(fila, 9).setValue("No se pudo insertar: " + e2);
    }
  }
  Logger.log("[%s] PDF %s KB, %s imagenes, JPEG: %s | otras: %s -> foto: %s %s", h.clave, resultado.kbPdf,
    resultado.totalImagenes, jpegs || "ninguno", resultado.otras.join("; ") || "—",
    elegida ? elegida.kb + " KB" : "ninguna", error);
}

// Al terminar las 80 alertas: cuantas tienen foto por fuente y tipo (AS/IS).
function resumirDiagnostico_(hoja) {
  var conteo = {};
  leerFilas_(hoja).forEach(function(f) {
    var partes = String(f.clave).split(":");
    var grupo = partes[0] + ":" + partes[1];
    conteo[grupo] = conteo[grupo] || { total: 0, foto: 0 };
    conteo[grupo].total++;
    if (f.jpeg_elegido && f.jpeg_elegido !== "—") conteo[grupo].foto++;
  });
  Object.keys(conteo).sort().forEach(function(g) {
    Logger.log("RESUMEN %s: %s de %s con foto", g, conteo[g].foto, conteo[g].total);
  });
}

// Extrae las imagenes JPEG (/DCTDecode) incrustadas en un PDF a partir de sus bytes.
function extraerJpegsPdf_(bytes) {
  var s = Utilities.newBlob(bytes).getDataAsString("ISO-8859-1"); // 1 caracter = 1 byte
  var total = (s.match(/\/Subtype\s*\/Image/g) || []).length;
  var jpegs = [];
  var pos = 0;
  var idx;
  while ((idx = s.indexOf("/DCTDecode", pos)) >= 0) {
    pos = idx + 10;
    var inicioDic = s.lastIndexOf("<<", idx);
    var st = s.indexOf("stream", idx);
    if (st < 0) break;
    var ini = st + 6;
    if (s.charAt(ini) === "\r") ini++;
    if (s.charAt(ini) === "\n") ini++;
    if (s.charCodeAt(ini) !== 0xFF || s.charCodeAt(ini + 1) !== 0xD8) continue;
    var fin = s.indexOf("endstream", ini);
    if (fin < 0) break;
    while (fin > ini && (s.charAt(fin - 1) === "\n" || s.charAt(fin - 1) === "\r")) fin--;
    var dic = s.substring(inicioDic, st);
    jpegs.push({
      bytes: bytes.slice(ini, fin),
      kb: Math.round((fin - ini) / 1024),
      ancho: Number((dic.match(/\/Width\s+(\d+)/) || [0, 0])[1]),
      alto: Number((dic.match(/\/Height\s+(\d+)/) || [0, 0])[1])
    });
    pos = fin;
  }
  return { totalImagenes: total, jpegs: jpegs, otras: describirOtrasImagenesPdf_(s) };
}

// Describe las imagenes que no son JPEG (p. ej. /FlateDecode) para decidir si vale la pena extraerlas:
// "1200x800 FlateDecode DeviceRGB pred15 450 KB". Solo lee el diccionario y el tamano del stream.
function describirOtrasImagenesPdf_(s) {
  var otras = [];
  var re = /\/Subtype\s*\/Image/g;
  var m;
  while ((m = re.exec(s)) !== null) {
    var inicioDic = s.lastIndexOf("<<", m.index);
    var st = s.indexOf("stream", m.index);
    if (inicioDic < 0 || st < 0) continue;
    var dic = s.substring(inicioDic, st);
    if (dic.indexOf("/DCTDecode") >= 0) continue;
    var fin = s.indexOf("endstream", st);
    var filtro = (dic.match(/\/Filter\s*\[?\s*\/(\w+)/) || [0, "sin filtro"])[1];
    var color = (dic.match(/\/ColorSpace\s*\/(\w+)/) || [0, "otro"])[1];
    var pred = (dic.match(/\/Predictor\s+(\d+)/) || [0, ""])[1];
    otras.push(Number((dic.match(/\/Width\s+(\d+)/) || [0, 0])[1]) + "x" +
      Number((dic.match(/\/Height\s+(\d+)/) || [0, 0])[1]) + " " + filtro + " " + color +
      (pred ? " pred" + pred : "") + (dic.indexOf("/SMask") >= 0 ? " alfa" : "") + " " +
      Math.round(Math.max(0, fin - st) / 1024) + " KB");
  }
  return otras;
}

// Fotos candidatas, de mayor a menor: se descartan logos y sellos (< 15 KB) y franjas de
// encabezado o pie de pagina (un lado mas de 5 veces el otro, p. ej. 1649x195).
function fotosCandidatas_(jpegs) {
  return jpegs.filter(function(j) {
    var franja = j.ancho > 0 && j.alto > 0 && Math.max(j.ancho / j.alto, j.alto / j.ancho) > PROPORCION_MAX_FOTO;
    return j.kb >= 15 && !franja;
  }).sort(function(a, b) { return b.bytes.length - a.bytes.length; });
}

// La foto del producto suele ser la candidata mas grande.
function elegirFoto_(jpegs) {
  return fotosCandidatas_(jpegs)[0] || null;
}

// Registra los enlaces internos a /alertas/... para verificar rutas.
function registrarEnlacesAlertas_(html) {
  var vistos = {};
  var re = /href=["']([^"']*\/alertas\/[^"'?#]+)["']/gi;
  var m;
  while ((m = re.exec(html)) !== null) vistos[m[1]] = true;
  var lista = Object.keys(vistos);
  if (lista.length > 0) Logger.log("   Rutas /alertas/ encontradas: %s", lista.join(" | "));
}
