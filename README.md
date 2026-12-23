# Alertas WhatsApp - Alertas sanitarias INVIMA HDV

Bot de Google Apps Script (`alertas-sanitarias-invima-hdv`) del Servicio Farmacéutico del Hospital Departamental de Villavicencio E.S.E. Revisa los listados de alertas sanitarias e informes de seguridad de INVIMA (medicamentos y dispositivos médicos), los clasifica según su relevancia para el HDV y publica las relevantes en el grupo de WhatsApp vía [GREEN-API](https://green-api.com/).

Proyecto hermano de [alertas-whatsapp-farmacovigilancia](https://github.com/jsaavedran1-glitch/alertas-whatsapp-farmacovigilancia): misma instancia GREEN-API (`710722693364`), Script Properties independientes.

> **Estado: en operación.** `Codigo.gs` es la copia del proyecto vivo `alertas-sanitarias-invima-hdv` (sincronizada el 2026-10-20). Puesta en marcha: `inicializarHoja()` → `cargaInicial()` → `probarSinEnviar()` → `instalarDisparadores()`. Operación por disparador: `revisarAlertas()` (6, 10, 14 y 18 h) y `resumenSemanal()` (lunes 7 h).

## Encuesta de socialización (apagada)

**Apagada desde el 23/12/2026 por decisión del referente, en medicamentos y en dispositivos médicos** (`ENCUESTA_ACTIVA = false`): cada alerta es un solo mensaje. Los diagramas de abajo muestran el flujo con la encuesta activa. Para reactivarla, `ENCUESTA_ACTIVA = true`.

Con la encuesta activa, después de cada alerta enviada de forma individual, el bot envía al mismo grupo una encuesta de WhatsApp (`sendPoll` de GREEN-API, una sola respuesta):

```
🔴 Alerta sanitaria No. 329-2026 (medicamento): ¿recibió y socializó esta información en su servicio?
( ) ✅ Sí
( ) ❌ No
```

- El círculo de color es el nivel de la alerta (🔴 ALTA, 🟠 MEDIA); los informes de seguridad dicen "Informe de seguridad No. …".
- WhatsApp exige al menos 2 opciones. Se configuran en `OPCIONES_ENCUESTA` (máximo 12, distintas entre sí); `ENCUESTA_ACTIVA = false` la apaga.
- No se envía si la alerta falló, ni con el mensaje agrupado (más de `MAX_MENSAJES` alertas en una ejecución), ni en `probarSinEnviar()` (allí solo se registra). `enviarPruebaAlerta()` sí la envía, para verlo en PRUEBA BOT.
- Cuota: la instancia está en el plan Developer (gratis) de GREEN-API, que no limita mensajes sino **chats distintos por mes (3, contando entrantes; se reinicia el día 1)**. La encuesta va al mismo grupo que la alerta, así que no consume cupo de chats. Esta instancia es compartida con los bots de Farmacovigilancia, Tecnovigilancia y PROA y usa 2 de los 3 chats (grupo de producción y PRUEBA BOT): cualquier chat adicional, incluido alguien que le escriba al número del bot por privado, puede agotar el cupo y producir el error 466 hasta el día 1.
- Si la encuesta falla, la alerta sigue marcada como enviada; si responde 466, se detienen los envíos siguientes de esa ejecución.
- Las respuestas se ven en el propio WhatsApp; el bot no las lee ni las registra en la hoja.

Pruebas locales: `npm test` (incluye `test/encuesta.js`, sin red ni credenciales).

## Flujo de funcionamiento

### 1. Vista general

De la publicación de INVIMA a la evidencia de socialización en los servicios del HDV.

```mermaid
flowchart LR
    INV["INVIMA<br/>invima.gov.co/alertas-sanitarias<br/>MED (dm) y DM (dd)"] -->|"lectura HTML<br/>6, 10, 14 y 18 h"| BOT["Bot Apps Script<br/>alertas-sanitarias-invima-hdv"]
    HOJA[("Hoja de control<br/>Listado_Terapeutico · Vigilancia<br/>Reglas · Historico · Log")] <-->|"reglas / registro"| BOT
    BOT -->|"GREEN-API<br/>instancia 710722693364"| WA["Grupo WhatsApp<br/>Farmacovigilancia HDV"]
    WA --> SERV["Servicios asistenciales<br/>leen, verifican y socializan"]
    SERV -->|"votan la encuesta<br/>Sí / No"| WA
    SERV -.->|"❓ Dudas: wa.me"| QF["QF referente<br/>Servicio Farmacéutico"]
    WA -.->|"Ver votos = evidencia"| COM["Comités de Farmacovigilancia<br/>y Tecnovigilancia"]
    style WA fill:#1b2a4a,color:#fff
    style HOJA fill:#dbe7f5,color:#1b2a4a
```

### 2. Revisión de alertas (`revisarAlertas`, cada disparador)

```mermaid
flowchart TD
    T["Disparador diario<br/>6, 10, 14 y 18 h (±15 min)"] --> L{"LockService:<br/>¿otra ejecución en curso?"}
    L -->|sí| FIN0["Se omite"]
    L -->|no| F["Lee Config_Fuentes (MED, DM)"]
    F --> P["Descarga la primera página de cada fuente"]
    P --> PA["parsearListado_: título, tipo, número, fecha,<br/>clasificación, estado y PDF de cada tarjeta"]
    PA -->|"0 ítems o HTTP ≠ 200"| AV["Log ERROR + aviso técnico<br/>[INVIMA] ⚠️ (máx. 1 por día)"]
    PA --> K["Clave FUENTE:AS|IS:NÚMERO-AÑO<br/>(sin número: título normalizado)"]
    K --> H{"¿Clave ya en Historico?"}
    H -->|sí| SKIP["Se ignora"]
    H -->|no| PG{"¿Toda la página era nueva?"}
    PG -->|"sí (máx. 3 páginas)"| P2["Lee la página siguiente"] --> PA
    PG -->|no| C["clasificar_ sobre el título"]
    C -->|"🔴 ALTA / 🟠 MEDIA / ⚪ BAJA"| PEND["Historico = PENDIENTE<br/>(antes de enviar: idempotencia)"]
    PEND --> N{"¿Más de 10 alertas?"}
    N -->|no| IND["Envío individual (ALTA primero, 2 s entre mensajes)"]
    N -->|sí| AGR["Un solo mensaje agrupado [INVIMA]<br/>sin foto ni encuesta"]
    IND --> ENV["Ver 4. Envío de una alerta"]
    ENV --> EST["Historico = SI / ERROR / NO_ENVIADO_466"]
    AGR --> EST
    EST --> LOG["Log: leídos, nuevos, enviados, estado"]
```

### 3. Clasificación (`clasificar_`)

Se compara el **título** del listado (mayúsculas, sin tildes, palabras completas, tolerando plurales) contra la hoja de control:

```mermaid
flowchart TD
    A["Título de la alerta"] --> B{"¿Lote dispensado en el HDV?<br/>(Listado_Terapeutico · lote)"}
    B -->|sí| ALTA["🔴 ALTA"]
    B -->|no| C{"¿Principio activo o marca del<br/>Listado_Terapeutico, Vigilancia<br/>(PROA, control especial) o regla ALTA<br/>(53 marcas de uso frecuente)?"}
    C -->|sí| ALTA
    C -->|no| D{"¿Término BAJA?<br/>(suplemento, homeopático, CBD,<br/>comercio electrónico)"}
    D -->|sí| BAJA["⚪ BAJA"]
    D -->|no| E{"¿Término MEDIA, informe de seguridad<br/>o laboratorio proveedor del HDV?"}
    E -->|sí| MEDIA["🟠 MEDIA"]
    E -->|no| BAJA
    style ALTA fill:#c62828,color:#fff
    style MEDIA fill:#ef6c00,color:#fff
    style BAJA fill:#9e9e9e,color:#fff
```

La coincidencia que justifica el nivel va en el mensaje (`🏥 Coincidencia HDV`), p. ej. `Lote F0537A dispensado en HDV`, `Vigilancia: GENTAMICINA` (solo en medicamentos) o `Uso frecuente: BUSCAPINA`.

### 4. Envío de una alerta al grupo

```mermaid
sequenceDiagram
    autonumber
    participant B as Bot (Apps Script)
    participant I as INVIMA (PDF)
    participant G as GREEN-API
    participant W as Grupo WhatsApp
    alt Medicamento (MED) y texto ≤ 1.024 caracteres
        B->>I: Descarga el PDF (solo para la foto)
        I-->>B: PDF
        B->>B: Extrae el JPEG más grande ≥ 15 KB<br/>(descarta logos y franjas de encabezado)
        B->>G: sendFileByUpload (foto + texto al pie)
        alt Foto falla (no 466) o el PDF no trae foto
            B->>G: sendMessage (solo texto)
        end
    else Dispositivo médico (DM)
        B->>I: Descarga el anexo del fabricante
        B->>B: La API de Claude elige la imagen del dispositivo, o ninguna (FotoDM.gs)
        B->>G: Foto + texto al pie, o solo texto (por Whapi si está configurado)
    end
    G->>W: Alerta
    opt Solo 🔴 ALTA y 🟠 MEDIA
        B->>G: sendPoll "¿recibió y socializó esta información en su servicio?" ✅ Sí / ❌ No
        G->>W: Encuesta
    end
    Note over B,G: HTTP 466 (cuota): se registra en Log,<br/>no se reintenta y se detienen los envíos de la ejecución
```

Mensaje que llega al grupo:

```
[foto del producto, si la hay]
💊 *MEDICAMENTO · FARMACOVIGILANCIA*
🔴 *PRIORIDAD ALTA* · [INVIMA-MED]
*Alerta sanitaria No. 329-2026*

📌 FALSIFICACIÓN DEL PRODUCTO BUSCAPINA® COMPOSITUM NF ... LOTE F0537A
📅 Detectada: 20-10-2026

🏥 *Coincidencia HDV:*
• BUSCAPINA COMPOSITUM: HIOSCINA+DIPIRONA 2.5G+20MG 5ML AMP (...)
• Uso frecuente: BUSCAPINA

📄 PDF: https://www.invima.gov.co/alertas-sanitarias/12905/pdf
❓ Dudas: QF Juan Pablo Saavedra HDV · https://wa.me/573245844408

_Bot Alertas INVIMA · Ecosistema de Vigilancia Digital del Servicio Farmacéutico HDV_
_Desarrollado por el QF Juan Pablo Saavedra_

🔴 Alerta sanitaria No. 329-2026 (medicamento): ¿recibió y socializó esta información en su servicio?
( ) ✅ Sí
( ) ❌ No
```

### 5. Estados de cada alerta en `Historico` (columna `enviado`)

```mermaid
stateDiagram-v2
    [*] --> CARGA_INICIAL: cargaInicial() (histórico, sin enviar)
    [*] --> PENDIENTE: nueva (🔴 / 🟠 / ⚪)
    [*] --> RESUMEN_SEMANAL: ⚪ BAJA con ENVIAR_BAJA = false
    PENDIENTE --> SI: GREEN-API 200
    PENDIENTE --> ERROR: otro error de envío
    PENDIENTE --> NO_ENVIADO_466: cuota agotada
    RESUMEN_SEMANAL --> [*]: listada el lunes 7 h
    SI --> [*]
    ERROR --> SI: reintento en la siguiente revisión (hasta 3 días)
    ERROR --> [*]: pasados 3 días, revisión manual
    NO_ENVIADO_466 --> [*]: revisión manual
```

La alerta queda registrada **antes** de enviarse, así que una ya enviada no se repite. Las que quedan en `ERROR` o `PENDIENTE` se reintentan en cada revisión durante 3 días desde su detección (`DIAS_REINTENTO`), sobre la misma fila y sin avisos por correo. Si una ejecución se corta a mitad de un envío, esa alerta puede llegar dos veces. `NO_ENVIADO_466` no se reintenta: se revisa a mano.

### 6. Calendario

| Cuándo | Qué hace | ¿Escribe al grupo? |
|---|---|---|
| Diario 6, 10, 14 y 18 h | `revisarAlertas()`: revisa MED y DM | Solo si INVIMA publicó alertas desde la revisión anterior (🔴, 🟠 o ⚪), o el aviso técnico si INVIMA no responde (máx. 1 por día) |
| Lunes 7 h | `resumenSemanal()`: conteo de la semana por fuente y nivel | Siempre (sin novedades: "✅ *Sin alertas sanitarias ni informes de seguridad nuevos reportados por el INVIMA*", con el detalle del monitoreo y las horas de revisión) |
| Día 1 de cada mes | GREEN-API reinicia el cupo de chats del plan Developer | — |

### 7. Responsables

| Rol | Tarea |
|---|---|
| Bot | Lee INVIMA, clasifica, publica, registra en `Historico` y `Log`. No lee las respuestas de la encuesta. |
| QF referente (Servicio Farmacéutico) | Mantiene `Listado_Terapeutico`, `Vigilancia` y `Reglas`; atiende las dudas (`wa.me`); revisa `ERROR`/`NO_ENVIADO_466`; consulta "Ver votos" para el comité. |
| Servicios asistenciales | Leen la alerta, verifican el producto o lote en su servicio, socializan y responden la encuesta. |

## Arquitectura

- **Proyecto:** Apps Script independiente (standalone), propiedad de `controldecalidadgases@hdv.gov.co`. Sin clasp (misma convención que el bot de Farmacovigilancia): el código se copia de `Codigo.gs` al editor.
- **Hoja de control:** Google Sheets indicada en `SS_ID`.
- **Fuentes:** listado de [www.invima.gov.co/alertas-sanitarias](https://www.invima.gov.co/alertas-sanitarias) (sitio Odoo desde el 22/10/2026), filtrado por dirección: `?direccion=dm` (medicamentos) y `?direccion=dd` (dispositivos médicos). Cada página trae 12 tarjetas. En operación normal se lee la primera página y, solo si toda es nueva, la siguiente (`/page/2`, hasta 3 páginas), para no perder alertas cuando INVIMA publica muchas el mismo día. Las URL del sitio anterior (`app.invima.gov.co/alertas/...`) en `Config_Fuentes` se traducen solas.
- **Disparadores:** `revisarAlertas` diario a las 6, 10, 14 y 18 h; `resumenSemanal` los lunes a las 7 h (America/Bogota, ±15 min).

El detalle está en [Flujo de funcionamiento](#flujo-de-funcionamiento).

## Archivos

| Archivo | Descripción |
|---|---|
| `Codigo.gs` | Lógica completa del bot. |
| `IA.gs` | Lectura del PDF de cada alerta nueva con la API de Claude (segundo archivo del proyecto; ver [Lectura del PDF con IA](#lectura-del-pdf-con-ia-iags)). |
| `appsscript.json` | Manifiesto: `America/Bogota`, V8, scopes mínimos (`script.external_request`, `spreadsheets`, `script.scriptapp`). |
| `test/dry-run.js` | Pruebas en Node.js con servicios de Apps Script simulados y HTML real de ejemplo. Sin red ni credenciales. |
| `test/encuesta.js` | Pruebas de la encuesta de socialización. |
| `package.json` | `npm test` ejecuta `test/dry-run.js` y `test/encuesta.js` (usado por el workflow Node.js CI). |
| `CLAUDE.md` | Reglas operativas para asistentes de IA. |
| `CHANGELOG.md` | Historial de cambios. |

## Propiedades del script requeridas

Configuración del proyecto → Propiedades de las secuencias de comandos:

| Propiedad | Descripción |
|---|---|
| `GA_API_URL` | URL base de la instancia GREEN-API (p. ej. `https://7107.api.greenapi.com`). |
| `GA_ID` | ID de la instancia (`710722693364`). |
| `GA_TOKEN` | Token de la instancia. **Secreto: no versionar, no compartir.** |
| `GA_CHAT_ID` | chatId del grupo destino (debe terminar en `@g.us`; el código bloquea cualquier otro). Durante las pruebas: grupo "PRUEBA BOT". En producción: grupo "Farmacovigilancia HDV" (`120363427014560329@g.us`) desde el 2/12/2026; hasta el 30/11/2026 fue "Nuevo SF-HDV-SyD-InterSalud" (`120363426937928040@g.us`). El cambio del 13/11/2026 a "Farmacovigilancia HDV" se revirtió porque ese grupo era el cuarto chat del mes y el plan Developer de GREEN-API solo permite 3 por instancia (error 466). |
| `GA_MEDIA_URL` | Recomendada. Servidor de medios de GREEN-API para `sendFileByUpload`: copiar el valor **mediaUrl** de la instancia en la consola de GREEN-API (en la instancia `710722693364` es `https://7107.api.greenapi.com`, verificado el 20/10/2026). Si falta, se intenta `GA_API_URL` con `media` en lugar de `api` y, si ese servidor no existe, el propio `GA_API_URL`. |
| `SS_ID` | ID de la hoja de control (`1rN_yIfqk1388zqUBr-P0zfbTBiSVlDDl-D44INlXsgo`). |
| `ANTHROPIC_API_KEY` | Opcional. Clave de la API de Claude para `IA.gs`. **Secreto: no versionar.** Sin ella el bot funciona igual que antes. |
| `CLAUDE_MODEL` | Opcional. Modelo de `IA.gs` (por defecto `claude-sonnet-5-5`). |
| `IA_ACTIVA` | Opcional. `NO` apaga la lectura con IA sin tocar el código. |

`ULTIMO_AVISO_TECNICO` la crea el bot (fecha del último aviso de listado ilegible).

## Lectura del PDF con IA (`IA.gs`)

Desde el 2026-11-07, por cada alerta **nueva** (no en la carga inicial) el bot descarga el PDF y se lo envía a la API de Claude, que devuelve en JSON con esquema fijo (*structured outputs*; Sonnet 5.5 no admite `tool_choice` forzado) el producto, principios activos, marcas, registros sanitarios, lotes/seriales, titular o fabricante, tipo de problema y el motivo en una frase. Con eso:

1. completa la ficha (registro sanitario, lote/serial, titular) cuando la página de detalle de INVIMA la trae vacía;
2. suma esos datos (`it.textoIa`) al texto que `clasificar_()` cruza con `Listado_Terapeutico`, `Vigilancia` y `Reglas`. La prioridad la siguen decidiendo las reglas de la hoja y **nunca baja**: si con el PDF sale un nivel menor que con el título, se conserva el del título;
3. agrega al mensaje la línea `🤖 *Motivo:* … _(lectura automática del PDF)_` (`MOSTRAR_MOTIVO_IA`) y guarda en `Historico` las columnas `ia_motivo`, `ia_lotes` e `ia_tokens`.

Límites: 30 alertas por ejecución (`IA_MAX_POR_EJECUCION`; 8 hasta el 13/11/2026), 150 s para la fase de IA, PDF de hasta 15 MB. Si la API falla (sin créditos, clave inválida, límite de uso, caída), la alerta sale sin IA y queda en el registro; la clave nunca se registra. Los PDF de INVIMA son públicos: a la API no sale ningún dato del HDV ni de pacientes. Costo aproximado: USD 0,02 por alerta. `probarIa()` lee con la IA la alerta más reciente de cada fuente y muestra el resultado en el registro, sin enviar ni escribir en la hoja.

## Despliegue y orden de ejecución inicial

1. En [script.google.com](https://script.google.com) con `controldecalidadgases@hdv.gov.co`, abrir el proyecto `alertas-sanitarias-invima-hdv`.
2. Mostrar `appsscript.json` (Configuración del proyecto) y pegar su contenido; pegar `Codigo.gs`. Guardar.
3. Cargar las propiedades del script (tabla anterior), con `GA_CHAT_ID` = PRUEBA BOT.
4. Ejecutar, en este orden, verificando en el selector la función antes de pulsar "Ejecutar":
   1. **`inicializarHoja()`**: crea las pestañas con encabezados; precarga `Config_Fuentes` y `Reglas`. No modifica pestañas que ya tienen datos.
   2. Cargar `Listado_Terapeutico` y `Vigilancia` en la hoja.
   3. **`cargaInicial()`**: lee 5 páginas por fuente y llena el `Historico` con `enviado = CARGA_INICIAL`, **sin enviar mensajes**. Evita que el primer día se disparen alertas viejas. **Obligatorio antes de activar disparadores.**
   4. **`probarSinEnviar()`** (y, si quiere ver el formato con alertas ya registradas, **`vistaPrevia()`**): ejecuta todo el flujo y escribe los mensajes en el registro de ejecución (`[SIMULADO - no enviado]`), sin enviar ni escribir en `Historico`. Incluye el texto del resumen semanal.
   5. **`instalarDisparadores()`**: borra los disparadores del proyecto y crea los del bot.
5. Pasar a producción: cambiar `GA_CHAT_ID` al grupo "Farmacovigilancia HDV" (solo con autorización explícita del referente).

## Hoja de control

| Pestaña | Columnas | Quién la llena |
|---|---|---|
| `Config_Fuentes` | fuente, url, activa | Precargada: MED y DM activas; ALI (alimentos y bebidas, `?direccion=da`) y COS (cosméticos, aseo y plaguicidas, `?direccion=dc`) definidas pero con `activa` = `NO`: no aplican al HDV. Para activar una, correr antes `cargaInicialAlimentos()` / `cargaInicialCosmeticos()`. Editable. |
| `Historico` | clave, fuente, numero, anio, titulo, tipo, fecha_publicada, url_pdf, fecha_deteccion, nivel, coincidencia, enviado, registro_sanitario, lote_serial, titular, id_invima | El bot. Las 4 últimas columnas vienen de la página de detalle (desde el 30/10/2026). |
| `Listado_Terapeutico` | codigo, descripcion, principio_activo, marca, tipo (MED/DM), subgrupo, lote, laboratorio | Cargado desde `DTSUMINISTRO` (ver abajo). Editable. |
| `Aux_Productos` | Productos distintos y pares producto–LoteSerial de `DTSUMINISTRO`, con laboratorio y lote separados | Fórmulas. No borrar: `Listado_Terapeutico` lee de aquí lote y laboratorio. |
| `Reglas` | termino, nivel (ALTA/MEDIA/BAJA), motivo | Precargada: términos MEDIA/BAJA y 53 marcas comerciales de medicamentos de uso frecuente (ALTA, motivo "Uso frecuente"). Editable. |
| `Vigilancia` | principio_activo, motivo | Precargada con antimicrobianos PROA y medicamentos de control especial del catálogo. Editable. |
| `Log` | fecha, fuente, leidos, nuevos, enviados, estado, error | El bot. |

### Listado Terapéutico de Medicamentos y Dispositivos Médicos (desde `DTSUMINISTRO`)

- **codigo, descripcion, subgrupo:** productos distintos dispensados (pestaña `DTSUMINISTRO`, 1.212 productos: 503 MED, 709 DM).
- **principio_activo (MED):** texto de `NombreProducto` antes de la concentración o forma farmacéutica, sin sales; combinaciones con `+` o `/` (p. ej. `PIPERACILINA/TAZOBACTAM`), que el bot separa en términos.
- **principio_activo (DM):** nombre genérico del dispositivo (`CATETER`, `SONDA`, `SUTURA`…). **marca:** marcas comerciales reconocibles (`AQUACEL`, `PROLENE`, `BUSCAPINA`…).
- **lote y laboratorio:** fórmulas (`BYROW`) sobre `Aux_Productos`, que separa `LoteSerial` (`LABORATORIO-LOTE-...`). Se actualizan solas si se reemplaza el contenido de `DTSUMINISTRO`. Los productos nuevos de un mes posterior sí deben agregarse como filas en `Listado_Terapeutico`.
- El bot ignora lotes de menos de 5 caracteres o sin dígitos y prefijos genéricos de laboratorio (`GLOBAL`, `LIFE`, `AMERICAN`…; lista `LABORATORIOS_GENERICOS` en `Codigo.gs`).

Valores de `enviado`: `SI`, `PENDIENTE` (se escribe antes de enviar), `ERROR`, `NO_ENVIADO_466`, `RESUMEN_SEMANAL` (BAJA), `CARGA_INICIAL`. `ERROR` y `PENDIENTE` se reintentan durante 3 días; `NO_ENVIADO_466` no, revisarla manualmente.

## Reglas de negocio

- **Clave única:** `FUENTE:TIPO:NUMERO-AÑO`, con TIPO `AS` (alerta sanitaria) o `IS` (informe de seguridad), p. ej. `MED:AS:330-2026`, `DM:IS:148-2026`. El número se extrae del nombre del PDF (`No_ #355-2026`). Si no hay número, la clave es `FUENTE:url_pdf` cuando el enlace es un PDF; si INVIMA enlaza otra cosa (p. ej. `ckfinder.html`, el 20/10/2026), es `FUENTE:AS:T:<título normalizado>`.
- **La fecha del listado no es confiable** (alertas 2026 con fecha 2016-10-14): nunca se filtra por fecha.
- **Página de detalle (sitio nuevo):** de cada alerta **nueva** (no en la carga inicial) el bot lee `/alertas-sanitarias/<slug>` y toma la tabla *Producto* (registro sanitario, titular, lote/serial), la ficha (`No. de identificación interno`, programa de vigilancia, categoría, fuente) y la sección *Recomendaciones para IPS, EAPB y profesionales de la salud* (se guarda; en el mensaje solo si `MOSTRAR_RECOMENDACION_IPS = true`). Lote/serial, titular y producto entran en la clasificación (un lote afectado que el HDV dispensó → 🔴 ALTA; un titular proveedor → 🟠 MEDIA). Si el detalle no responde, la alerta sale solo con los datos del listado. `LEER_DETALLE = false` lo desactiva. Análisis del sitio del 30/10/2026: no hay RSS, JSON ni API; las fotos del producto solo están en el PDF.
- **Clasificación** (mayúsculas, sin tildes, por palabras completas, sobre el título y, si hay detalle, producto, lote/serial y titular):
  - 🔴 **ALTA:** coincide con `principio_activo`, `marca` o un **lote dispensado** de `Listado_Terapeutico` (del mismo tipo MED/DM, o sin tipo), con `Vigilancia` (solo alertas de medicamentos: en un dispositivo el principio activo es un componente, p. ej. cemento óseo con gentamicina), o con una regla ALTA (p. ej. una marca comercial de uso frecuente: `Uso frecuente: OZEMPIC`). La coincidencia por lote se muestra primero: `Lote F0537A dispensado en HDV: ...`.
  - ⚪ **BAJA:** contiene un término BAJA y no tiene coincidencias ALTA.
  - 🟠 **MEDIA:** contiene un término MEDIA, es un informe de seguridad, o nombra un **laboratorio proveedor** del HDV (`Laboratorio proveedor HDV: GENFAR`).
  - ⚪ **BAJA:** el resto. También se envía (`ENVIAR_BAJA`), sin encuesta.
  - En el Listado Terapéutico y en Vigilancia se ignoran términos de menos de 4 caracteres (evita falsos positivos). En `Reglas` no hay mínimo (p. ej. `CBD`).
  - Se toleran plurales (`CATÉTERES` coincide con `CATETER`).
  - La coincidencia muestra un renglón por término encontrado, el más específico primero, con un producto de ejemplo: `ENDOTRAQUEAL: TUBO ENDOTRAQUEAL Nº 3.0 SIN NEUMO (UT1518020014356) y 18 más`.
  - En `principio_activo` se pueden poner varios términos separados por `;` (p. ej. `PLACA DE OSTEOSINTESIS; PLACA BLOQUEADA`). Use términos específicos: una palabra suelta como `PLACA` o `BALON` coincide también con "placas de Petri" o "tubo con balón".
  - La coincidencia es solo sobre el **título** del listado: si INVIMA nombra el lote únicamente dentro del PDF, no se detecta (el PDF solo se descarga para extraer la foto; su texto no se analiza).
- **Envío:** todas las alertas nuevas (🔴 ALTA, 🟠 MEDIA y ⚪ BAJA) en la revisión en que se detectan, ALTA primero, 2 s entre mensajes, máximo 10 por ejecución; si hay más, un único mensaje agrupado `[INVIMA]`. Solo se envía lo que no estaba en `Historico`: lo que INVIMA publicó desde la revisión anterior. Decisión del referente del 22/10/2026; con `ENVIAR_BAJA = false` las BAJA vuelven a quedar solo para el resumen del lunes. La encuesta va solo después de ALTA y MEDIA (`ENCUESTA_EN_BAJA`).
- **Contacto para dudas:** cada alerta termina con `❓ Dudas: QF Juan Pablo Saavedra HDV · https://wa.me/573245844408` (`CONTACTO_DUDAS`): el enlace abre el chat del QF, sin envío ni consumo de cuota.
- **Listado ilegible** (HTTP ≠ 200 o 0 ítems en la primera página; el `Log` guarda título y texto de la página recibida): fila de error en `Log` y un aviso `[INVIMA] ⚠️ No se pudo leer el listado` como máximo una vez al día.
- **Foto del producto:** si la página de detalle trae *Registro fotográfico* (imágenes PNG del sitio, cualquier categoría), la alerta se envía con la primera imagen y el texto al pie (`sendFileByUrl`: GREEN-API la toma de la URL de INVIMA). Si no hay galería, en medicamentos se intenta la foto JPEG del PDF (el JPEG más grande ≥ 15 KB, sin las franjas de encabezado) con el texto completo de la alerta al pie (`sendFileByUpload`, al servidor de medios `GA_MEDIA_URL` o, si no existe, el de `GA_API_URL` con `media` en lugar de `api`). Si no hay galería ni foto en el PDF, el texto pasa de 1.024 caracteres o el envío de la foto falla (salvo 466), sale como texto. Cuenta como un mensaje. Los PDF del sitio nuevo (30/10/2026) guardan las fotos del producto en PNG, que el bot no puede extraer; por eso la galería de la página es la fuente principal. Se desactiva con `FOTO_EN_ALERTAS = false`.
- **Foto en dispositivos médicos (`FotoDM.gs`):** la página y el PDF de INVIMA no traen foto; se busca en el anexo del fabricante y la API de Claude elige la imagen que muestra el dispositivo. Si ninguna sirve, la alerta sale como texto.
- **Whapi en dispositivos médicos (`DestinoDM.gs`):** con `WHAPI_TOKEN` y `GA_CHAT_ID_DM`, lo de DM sale por Whapi; si falla, por GREEN-API a `GA_CHAT_ID`.
- **GREEN-API:** solo `sendMessage`, `sendFileByUrl`, `sendFileByUpload` y `sendPoll` a `GA_CHAT_ID`, y `lastIncomingMessages` (lectura) en `buscarIdGrupo()`. No se usan `checkWhatsapp` ni `getContacts`. Ante HTTP 466 (cuota) se registra en `Log` y no se intenta ningún otro envío en esa ejecución.

## Formato del mensaje

Usa el formato de WhatsApp (`*negrita*`, `_cursiva_`, viñetas) y emojis (generados con `String.fromCodePoint`).

```
🩺 *DISPOSITIVO MÉDICO · TECNOVIGILANCIA*
🔴 *PRIORIDAD ALTA* · [INVIMA-DM]
*Informe de seguridad No. 149-2026*

📌 Cementos óseos con gentamicina Heraeus® ... PALACOS® R+G...
📅 Publicada: 19-10-2026
🆔 ID INVIMA: DI2609-00541 · Estado: En seguimiento
🧾 Registro sanitario: 2020DM-0003812-R1 · Lote/Serial: Todos los lotes   (tal como aparece en la página de INVIMA; los valores vacíos no se muestran)

🤖 *Motivo:* … _(lectura automática del PDF)_         (si IA.gs leyó el PDF)

🏥 *Coincidencia HDV:*                                 (si aplica)
• CEMENTO OSEO: CEMENTO OSEO ALTA VISCOCIDAD ... y 1 más
• Vigilancia: GENTAMICINA

📄 PDF: https://www.invima.gov.co/alertas-sanitarias/12905/pdf
❓ Dudas: QF Juan Pablo Saavedra HDV · https://wa.me/573245844408

_Bot Alertas INVIMA · Ecosistema de Vigilancia Digital del Servicio Farmacéutico HDV_
_Desarrollado por el QF Juan Pablo Saavedra_
```

- Primera línea por clase de producto: `💊 *MEDICAMENTO · FARMACOVIGILANCIA*`, `🩺 *DISPOSITIVO MÉDICO · TECNOVIGILANCIA*` o `🧪 *REACTIVO DE DIAGNÓSTICO · REACTIVOVIGILANCIA*`.
- En el resumen semanal y los agrupados, categorías con el nombre oficial de INVIMA: `💊 Medicamentos y productos biológicos`, `🩺 Dispositivos médicos y otras tecnologías`, `🍽️ Alimentos y bebidas`, `🧴 Cosméticos, aseo y plaguicidas`. Nivel: 🔴 ALTA, 🟠 MEDIA, ⚪ BAJA.
- El título se muestra sin "Alerta sanitaria sobre:" (ya va en el encabezado).
- La fecha se muestra como la publica INVIMA (`dd-mm-aaaa`), tomada de la página de detalle (*Publicada el …*) o, si no, del listado. Si el año no coincide con el de la alerta, se muestra `📅 Detectada: <fecha>`.
- Con `MOSTRAR_RECOMENDACION_IPS = true` se agrega `🩺 Recomendación INVIMA para IPS y profesionales` (≤ 350 caracteres); si con ella el texto no cabe como pie de foto, la alerta de medicamentos sale con la foto y sin la recomendación.
- El resumen semanal y el mensaje agrupado siguen el mismo estilo.

## Cómo agregar fuentes o reglas

- **Fuente nueva:** agregar una fila en `Config_Fuentes` (`fuente` corta en mayúsculas, p. ej. `COS`; `url` del listado, p. ej. `https://www.invima.gov.co/alertas-sanitarias?direccion=dc`; `activa` = `NO` mientras se carga). El prefijo del mensaje será `[INVIMA-COS]`. Ejecutar `cargaInicialFuente("COS")` para registrar su histórico sin enviarlo y después poner `activa` = `SI`. Para una dirección distinta de `da`/`dm`/`dd`/`dc` hay que agregarla también a `DIRECCION_FUENTE` y a `etiquetaFuente_` en `Codigo.gs`. Para desactivar una fuente: `activa` = `NO`.
- **Regla nueva:** fila en `Reglas` con `termino`, `nivel` y, opcionalmente, `motivo` (se muestra en el mensaje, p. ej. `Uso frecuente: DOLEX`). Se aplica en la siguiente ejecución.
- **Medicamento o dispositivo del HDV:** fila en `Listado_Terapeutico`. **Vigilancia:** fila en `Vigilancia`.

## Funciones

| Función | Uso | ¿Envía WhatsApp? |
|---|---|---|
| `inicializarHoja()` | Crea pestañas y encabezados | No |
| `cargaInicial(paginas = 5)` | Pobla `Historico` sin enviar. Lo publicado el mismo día no se registra: lo envía la revisión siguiente | No |
| `cargaInicialFuente(fuente, paginas = 5)` | Carga inicial de una sola fuente nueva (p. ej. `"ALI"`), aunque esté con `activa` = `NO`; no toca las demás | No |
| `cargaInicialAlimentos()`, `cargaInicialCosmeticos()` | Atajos de `cargaInicialFuente` para ALI y COS, ejecutables desde el selector del editor | No |
| `probarSinEnviar()` | Flujo completo simulado | No |
| `instalarDisparadores()` | Recrea los disparadores | No |
| `revisarAlertas()` | Función principal | **Sí** |
| `probarIa()` (`IA.gs`) | Lee con la API de Claude el PDF de la alerta más reciente de cada fuente y muestra en el registro lo extraído y el mensaje que saldría | No |
| `probarFotoDm()` (`FotoDM.gs`) | Elige la foto de las alertas DM de la primera página y muestra el mensaje de la más reciente (usa la API de Claude) | No |
| `verDestinosDm()`, `canalWhapiDm()` (`DestinoDM.gs`) | Grupos de destino, activadores y canal de Whapi | No |
| `pasarDmAWhapi()`, `volverDmAlGrupoPorDefecto()`, `programarDmEnTv()` (`DestinoDM.gs`) | Cambian el destino de las alertas DM | No |
| `enviarPruebaDmWhapi()` (`DestinoDM.gs`) | Alerta DM de prueba con foto, solo por Whapi y solo a PRUEBA BOT | **Sí** (1 mensaje) |
| `enviarPruebaAlerta()` | Mensaje marcado como prueba (con la foto del producto si es MED), con una alerta ALTA real; no escribe en la hoja. Solo sale si el destino es PRUEBA BOT; con los grupos de producción no envía | **Sí** (1 mensaje) |
| `resumenSemanal()` | Resumen semanal | **Sí** |
| `vistaPrevia()` | Muestra en el registro el mensaje de cada alerta de la página 0, esté o no en el `Historico` | No |
| `diagnosticarImagenesPdf()` | Recorre las alertas de `Historico` por lotes (≈4,5 min por ejecución; la siguiente continúa donde quedó), descarga cada PDF, extrae las imágenes JPEG y pone la foto candidata en la pestaña `Diag_Imagenes`. Al terminar registra cuántas alertas tienen foto por fuente y tipo | No |
| `buscarIdGrupo()` | Muestra el `GA_CHAT_ID` del grupo donde alguien escribió `ID BOT` en las últimas 24 h (GREEN-API `lastIncomingMessages`, solo lectura; no usa `getContacts` ni `getChats` y no registra otros mensajes). El número del bot debe ser miembro del grupo | No |
| `reiniciarDiagnosticoImagenes()` | Vacía `Diag_Imagenes` para repetir el diagnóstico desde cero | No |
| `probarAcceso()`, `inspeccionarSitioInvima()`, `analizarSitioInvima()`, `volcarMuestraHtml()` | Diagnóstico del sitio INVIMA (`inspeccionarSitioInvima` resume enlaces, scripts y marcado del listado; `analizarSitioInvima` resume filtros, buscador, feeds, tarjetas por dirección y la página de detalle de una alerta) | No |

## Pruebas locales

```bash
npm test
```

## Alcance

Exclusivo HDV E.S.E. (Villavicencio). Los PDF se descargan para extraer la foto del producto (autorizado por el referente el 20/10/2026) y, desde el 2026-11-07, para que `IA.gs` los lea con la API de Claude (autorizado por el referente); el bot sigue sin analizar el texto del PDF por su cuenta. Marco: Resolución 4816 de 2008 (tecnovigilancia), programa de farmacovigilancia, alertas sanitarias INVIMA.
