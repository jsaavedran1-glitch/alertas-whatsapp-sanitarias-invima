/* =====================================================================
 * Destino de las alertas de dispositivos medicos (23/12/2026)
 * Pedido del QF: desde el 01/01/2027 las alertas DM van al grupo de Tecnovigilancia por GREEN-API
 * (el cupo mensual de 3 chats se reinicia ese dia: PROA, FV y TV).
 * Codigo.gs ya usa GA_CHAT_ID_DM si existe (chatDestino_).
 * Whapi: si ademas existe la propiedad WHAPI_TOKEN, todo lo de DM sale por Whapi (no gasta cupo de GREEN-API)
 * y se puede activar antes del 01/01/2027 con pasarDmAWhapi(). Si Whapi falla, el texto de la alerta sale por
 * GREEN-API al grupo por defecto (GA_CHAT_ID), para que no se pierda. El token lo pega el QF; no se registra.
 * Ojo: instalarDisparadores() borra todos los activadores; si se corre antes del 01/01/2027 hay que
 * volver a correr programarDmEnTv().
 * ===================================================================== */

var DDM_GRUPO_TV = "120363390348790920@g.us";
var DDM_FECHA = "2027-01-01T05:00:00-05:00"; // antes de la revision de las 6
var DDM_FUNCION = "activarDmEnTv";
var DDM_GRUPO_PRUEBA = "120363412506101174@g.us"; // PRUEBA BOT
var DDM_WHAPI = "https://gate.whapi.cloud";
var DDM_WHAPI_CAIDO_ = false; // tras un fallo, el resto de la ejecucion usa GREEN-API y GA_CHAT_ID

/** Crea un activador de una sola vez para DDM_FECHA. No cambia el destino hoy ni toca los demas activadores. */
function programarDmEnTv() {
  ddmQuitar_();
  ScriptApp.newTrigger(DDM_FUNCION).timeBased().at(new Date(DDM_FECHA)).create();
  verDestinosDm();
}

/** Activador del 01/01/2027: las alertas DM pasan al grupo de TV. Antes de esa fecha no hace nada. */
function activarDmEnTv() {
  if (new Date().getTime() < new Date(DDM_FECHA).getTime() - 30 * 60 * 1000) {
    Logger.log("Aun no es la fecha (%s): no se cambia el destino.", DDM_FECHA);
    return;
  }
  PropertiesService.getScriptProperties().setProperty("GA_CHAT_ID_DM", DDM_GRUPO_TV);
  ddmQuitar_();
  verDestinosDm();
}

/** Vuelve las alertas DM al grupo por defecto (GA_CHAT_ID) y quita el activador pendiente. */
function volverDmAlGrupoPorDefecto() {
  PropertiesService.getScriptProperties().deleteProperty("GA_CHAT_ID_DM");
  ddmQuitar_();
  verDestinosDm();
}

function ddmQuitar_() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === DDM_FUNCION) ScriptApp.deleteTrigger(t);
  });
}

/** SOLO LECTURA: grupos de destino y activadores del proyecto. No muestra credenciales. */
function verDestinosDm() {
  var props = PropertiesService.getScriptProperties(), n = {};
  ScriptApp.getProjectTriggers().forEach(function(t) { var f = t.getHandlerFunction(); n[f] = (n[f] || 0) + 1; });
  Logger.log("GA_CHAT_ID: %s | GA_CHAT_ID_DM: %s", props.getProperty("GA_CHAT_ID"), props.getProperty("GA_CHAT_ID_DM") || "sin definir (DM va a GA_CHAT_ID)");
  Logger.log("Activadores: %s", JSON.stringify(n));
}

// Salida de los mensajes DM por Whapi. La llama llamarGreenApi_ (Codigo.gs) con el metodo de GREEN-API.
// Devuelve null si el mensaje no es de DM, falta WHAPI_TOKEN o GA_CHAT_ID_DM, o si hay que usar GREEN-API.
// Nunca devuelve cuota: un limite de Whapi no debe detener los envios de medicamentos por GREEN-API.
function dmPorWhapi_(metodo, datos) {
  if (FUENTE_ENVIO_ !== "DM" || DDM_WHAPI_CAIDO_) return null;
  var props = PropertiesService.getScriptProperties();
  var token = String(props.getProperty("WHAPI_TOKEN") || "").trim();
  var grupo = props.getProperty("GA_CHAT_ID_DM");
  if (!token || !/@g\.us$/.test(String(grupo || ""))) return null;
  var r = ddmWhapi_(metodo, datos, grupo, token);
  if (r.ok || metodo !== "sendMessage") return r;
  DDM_WHAPI_CAIDO_ = true;
  Logger.log("Whapi no entrego la alerta DM (%s): sale por GREEN-API al grupo por defecto.", r.error);
  return null;
}

function ddmWhapi_(metodo, datos, grupo, token) {
  var json = function(cuerpo) { return { contentType: "application/json", payload: JSON.stringify(cuerpo) }; };
  var ruta, opciones;
  if (metodo === "sendMessage") {
    ruta = "text"; opciones = json({ to: grupo, body: datos.message });
  } else if (metodo === "sendFileByUpload") {
    ruta = "image"; opciones = { payload: { to: grupo, caption: datos.caption, media: datos.file } };
  } else if (metodo === "sendFileByUrl") {
    ruta = "image"; opciones = json({ to: grupo, caption: datos.caption, media: datos.urlFile });
  } else if (metodo === "sendPoll") {
    ruta = "poll"; opciones = json({ to: grupo, title: datos.message, options: datos.options.map(function(o) { return o.optionName; }),
      count: datos.multipleAnswers ? 0 : 1 });
  } else {
    return { ok: false, error: "metodo sin equivalente en Whapi: " + metodo };
  }
  opciones.method = "post";
  opciones.muteHttpExceptions = true;
  opciones.headers = { Authorization: "Bearer " + token };
  try {
    var resp = UrlFetchApp.fetch(DDM_WHAPI + "/messages/" + ruta, opciones);
    var codigo = resp.getResponseCode();
    if (codigo >= 200 && codigo < 300) return { ok: true, codigo: codigo };
    Logger.log("Whapi %s HTTP %s: %s", ruta, codigo, ocultar_(resp.getContentText().substring(0, 200), token));
    return { ok: false, codigo: codigo, error: "Whapi HTTP " + codigo };
  } catch (e) {
    return { ok: false, error: "Whapi: " + ocultar_(String(e), token) };
  }
}

/** SOLO LECTURA: de que canal de Whapi es el token y si esta conectado. No envia ni muestra el token. */
function canalWhapiDm() {
  var token = String(PropertiesService.getScriptProperties().getProperty("WHAPI_TOKEN") || "").trim();
  if (!token) { Logger.log("No existe WHAPI_TOKEN: DM sigue por GREEN-API."); return ""; }
  try {
    var r = UrlFetchApp.fetch(DDM_WHAPI + "/health", { headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
    var j = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : {};
    var estado = (j.status && j.status.text) || "HTTP " + r.getResponseCode();
    Logger.log("Whapi: canal %s, estado %s", j.channel_id || "(sin dato)", estado);
    return estado;
  } catch (e) {
    Logger.log("Whapi: sin conexion (%s)", ocultar_(String(e), token));
    return "";
  }
}

/** Las alertas DM pasan ya al grupo de TV por Whapi. No envia nada. Sin token conectado no cambia nada. */
function pasarDmAWhapi() {
  if (canalWhapiDm() !== "AUTH") { Logger.log("Whapi no esta conectado: el destino de DM no cambia."); return; }
  PropertiesService.getScriptProperties().setProperty("GA_CHAT_ID_DM", DDM_GRUPO_TV);
  ddmQuitar_();
  verDestinosDm();
}

/** ENVIA DE VERDAD, solo por Whapi y solo a PRUEBA BOT: la alerta DM mas reciente que tenga foto (y la encuesta, si esta activa). */
function enviarPruebaDmWhapi() {
  var token = String(PropertiesService.getScriptProperties().getProperty("WHAPI_TOKEN") || "").trim();
  if (!token) { Logger.log("No existe WHAPI_TOKEN: la prueba no sale (por GREEN-API no se prueba)."); return; }
  var ss = abrirHoja_(), reglas = cargarReglas_(ss);
  var fuente = leerFuentes_(ss).filter(function(f) { return f.fuente === "DM"; })[0];
  var items = parsearListado_(descargar_(urlPagina_(fuente.url, 0)).html, "DM");
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    leerDetalle_(it);
    var foto = fotoAnexos_(it);
    if (!foto) continue;
    clasificar_(it, reglas);
    var pie = "*PRUEBA* - no es una alerta nueva\n" + formatearMensaje_(it, true);
    var r = ddmWhapi_("sendFileByUpload", { caption: pie, file: Utilities.newBlob(foto.bytes, "image/jpeg", nombreFoto_(it)) }, DDM_GRUPO_PRUEBA, token);
    if (!ENCUESTA_ACTIVA) { Logger.log("[%s] Prueba a PRUEBA BOT por Whapi: foto %s", it.clave, r.ok ? "enviada" : r.error); return; }
    Utilities.sleep(ESPERA_MENSAJES_MS);
    var q = ddmWhapi_("sendPoll", { message: preguntaEncuesta_(it), options: opcionesEncuesta_(), multipleAnswers: false }, DDM_GRUPO_PRUEBA, token);
    Logger.log("[%s] Prueba a PRUEBA BOT por Whapi: foto %s, encuesta %s", it.clave, r.ok ? "enviada" : r.error, q.ok ? "enviada" : q.error);
    return;
  }
  Logger.log("Ninguna alerta DM de la primera pagina tiene foto: no se envio nada.");
}
