// =====================================================================
// FotoDM.gs - Foto del dispositivo en las alertas DM (23/12/2026, pedido del referente)
// La pagina de INVIMA no publica foto en las alertas DM y su PDF solo trae la plantilla (36 de 36
// alertas revisadas el 23/12/2026). Las imagenes estan en el comunicado del fabricante ("Anexos"),
// mezcladas con logos, firmas, QR, tablas y capturas de pantalla. Elegir la mas grande enviaba
// logos: aqui Claude mira las imagenes y dice cual muestra el dispositivo, o ninguna.
// Los anexos son publicos: a la API no sale ningun dato del HDV ni de pacientes.
// Si la IA esta apagada, falla o no reconoce el dispositivo, la alerta sale como texto.
// =====================================================================

var FDM_MIN_KB = 5;
var FDM_MAX_KB = 3500;          // limite por imagen para la API
var FDM_MIN_ANCHO = 130;
var FDM_MIN_ALTO = 100;
var FDM_MAX_IMAGENES = 12;
var FDM_MAX_TOKENS = 2048;

var FDM_SISTEMA = [
  "Recibes las imagenes incrustadas en el comunicado de un fabricante sobre un dispositivo medico o un reactivo de diagnostico.",
  "Elige la imagen que mejor permite reconocer el producto fisico en el hospital.",
  "Reglas:",
  "- Prefiere una fotografia del producto completo o de su empaque. Si no hay fotografia, sirve una ilustracion clara del producto.",
  "- No sirven logos, firmas, sellos, codigos QR o de barras, etiquetas de datos, tablas, graficas, capturas de pantalla, " +
    "paginas de texto, pictogramas ni imagenes de solo una parte del cuerpo.",
  "- Si ninguna imagen muestra el producto, responde imagen 0. Es preferible 0 a una imagen equivocada."
].join("\n");

var FDM_ESQUEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    imagen: { type: "integer", description: "Numero de la imagen elegida, desde 1. 0 si ninguna muestra el producto." },
    clase: { type: "string", enum: ["fotografia", "ilustracion", "ninguna"] },
    descripcion: { type: "string", description: "Que muestra la imagen elegida, en maximo 12 palabras." }
  },
  required: ["imagen", "clase", "descripcion"]
};

// JPEG que pueden ser una foto: sin iconos, franjas ni repetidas; de mayor a menor.
function fdmCandidatas_(jpegs) {
  var vistas = {};
  return jpegs.filter(function(j) {
    if (j.kb < FDM_MIN_KB || j.kb > FDM_MAX_KB || j.ancho < FDM_MIN_ANCHO || j.alto < FDM_MIN_ALTO) return false;
    if (Math.max(j.ancho / j.alto, j.alto / j.ancho) > PROPORCION_MAX_FOTO) return false;
    var huella = j.ancho + "x" + j.alto + ":" + j.bytes.length;
    if (vistas[huella]) return false;
    vistas[huella] = true;
    return true;
  }).sort(function(a, b) { return b.bytes.length - a.bytes.length; }).slice(0, FDM_MAX_IMAGENES);
}

// La imagen del anexo que muestra el dispositivo, o null. No lanza error.
function elegirFotoDispositivo_(it, jpegs) {
  var candidatas = fdmCandidatas_(jpegs);
  if (candidatas.length === 0) return null;
  var cfg = iaConfig_();
  if (!cfg.activa) {
    Logger.log("[%s] Foto: IA no disponible (%s); sale como texto.", it.clave, cfg.motivo);
    return null;
  }
  try {
    var r = fdmPreguntar_(it, candidatas, cfg);
    Logger.log("[%s] Foto: %s de %s candidatas (%s: %s); tokens %s/%s.", it.clave, r.imagen, candidatas.length,
      r.clase, r.descripcion, r.entrada, r.salida);
    return r.imagen >= 1 && r.imagen <= candidatas.length && r.clase !== "ninguna" ? candidatas[r.imagen - 1] : null;
  } catch (e) {
    Logger.log("[%s] Foto: %s; sale como texto.", it.clave, ocultar_(String(e), cfg.clave));
    return null;
  }
}

function fdmPreguntar_(it, candidatas, cfg) {
  var contenido = [];
  candidatas.forEach(function(j, n) {
    contenido.push({ type: "text", text: "Imagen " + (n + 1) + ":" });
    contenido.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: Utilities.base64Encode(j.bytes) } });
  });
  contenido.push({ type: "text", text: "Producto de la alerta: " + it.titulo +
    (valorDetalle_(it.productoDetalle) ? "\nProducto segun INVIMA: " + it.productoDetalle : "") +
    "\nCual de las " + candidatas.length + " imagenes muestra el producto?" });
  var resp = UrlFetchApp.fetch(IA_URL, {
    method: "post",
    contentType: "application/json",
    muteHttpExceptions: true,
    headers: { "x-api-key": cfg.clave, "anthropic-version": IA_VERSION_API },
    payload: JSON.stringify({
      model: cfg.modelo,
      max_tokens: FDM_MAX_TOKENS,
      system: FDM_SISTEMA,
      output_config: { effort: "low", format: { type: "json_schema", schema: FDM_ESQUEMA } },
      messages: [{ role: "user", content: contenido }]
    })
  });
  if (resp.getResponseCode() !== 200) throw new Error("API HTTP " + resp.getResponseCode() + ": " + resp.getContentText().substring(0, 200));
  var datos = JSON.parse(resp.getContentText());
  if (datos.stop_reason !== "end_turn") throw new Error("respuesta incompleta (" + datos.stop_reason + ")");
  var bloque = (datos.content || []).filter(function(b) { return b.type === "text" && b.text; })[0];
  if (!bloque) throw new Error("respuesta sin texto");
  var x = JSON.parse(bloque.text);
  return { imagen: Number(x.imagen) || 0, clase: x.clase, descripcion: limpiarIa_(x.descripcion),
    entrada: (datos.usage && datos.usage.input_tokens) || 0, salida: (datos.usage && datos.usage.output_tokens) || 0 };
}

// Reemplaza a probarFotoAnexos(). SIN ENVIOS NI ESCRITURA: elige la foto de las alertas DM de la primera pagina de INVIMA y muestra el
// mensaje de la mas reciente. Usa la API de Claude (una consulta por alerta con imagenes candidatas).
function probarFotoDm() {
  var ss = abrirHoja_(), reglas = cargarReglas_(ss), con = 0, total = 0, primero = "";
  leerFuentes_(ss).forEach(function(f) {
    if (FUENTES_FOTO_ANEXO.indexOf(f.fuente) < 0) return;
    var r = descargar_(urlPagina_(f.url, 0));
    ((r.codigo === 200) ? parsearListado_(r.html, f.fuente) : []).forEach(function(it) {
      leerDetalle_(it);
      clasificar_(it, reglas);
      var foto = fotoAnexos_(it), mensaje = formatearMensaje_(it, true);
      total++;
      if (foto) con++;
      if (!primero) primero = mensaje;
      Logger.log("[%s] %s | anexos: %s | foto: %s | texto al pie: %s caracteres%s", it.clave, nombreFuente_(it), (it.anexos || []).length,
        foto ? foto.kb + " KB " + foto.ancho + "x" + foto.alto : "ninguna", mensaje.length,
        foto && mensaje.length > MAX_CARACTERES_PIE ? " (NO CABE)" : "");
    });
  });
  Logger.log("Alertas DM con foto: %s de %s\n\n%s", con, total, primero);
}
