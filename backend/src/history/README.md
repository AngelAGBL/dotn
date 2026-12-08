# Historial

`mountHistory(app, { db })` registra `GET /api/history`. Debe montarse después
del middleware de sesión y de inicializar las tablas de colaboración.

La sesión autenticada debe contener `session.user` como cadena no vacía. Sin
ella responde `401 {"error":"Authentication required"}`. Con sesión responde
`200 {"operations":[...]}`, con hasta 100 actualizaciones del propio usuario,
ordenadas por `seq` descendente. Cada operación contiene exactamente `seq`
(número), `document_id`, `sender` y `received_at` (cadenas; la fecha usa el
formato UTC de SQLite). Si falla la consulta responde
`500 {"error":"History unavailable"}`.

Solo se registran actualizaciones colaborativas aceptadas; no son un historial
completo de acciones ni de ediciones externas. Los blobs Yjs no se exponen:
para esas operaciones no hay diferencias textuales almacenadas ni versiones iniciales históricas que
permitan reconstruirlas de forma fiable. Tampoco existen permisos por documento
en este esquema; la consulta solo devuelve operaciones cuyo `sender` coincide
con el usuario de la sesión, y no garantiza que siga teniendo acceso al documento.

## Snapshots colaborativos

`createSnapshotHistory({ db, authenticate })`, exportado por `./index` y `./snapshots`,
crea una tabla independiente; no modifica ni reconstruye operaciones antiguas.
`authenticate(credential, documentId, action)` debe verificar identidad vigente
y permisos por documento, devolver un identificador no vacío o rechazar el
acceso. Se invoca para cada registro (`write`) y consulta (`read`).

- `await history.record(documentId, credential, content)` registra texto UTF-8
  y emisor y devuelve su identificador numérico. Rechaza textos mayores de 8 MiB.
- `await history.diff(documentId, credential, fromId, toId)` devuelve bloques
  `{type: 'equal'|'removed'|'added', lines: string[]}`. Los saltos de línea
  forman parte de cada línea, incluso para distinguir un salto final ausente.
  Ambas versiones deben existir y pertenecer al documento autorizado.
- `await history.list(documentId, credential)` devuelve hasta 100 metadatos
  (`id`, `sender`, `created_at`), del más reciente al más antiguo. `sender` vacío
  identifica una base, no un autor; la fecha es la de captura real.

Para activar las rutas HTTP, montar `mountHistory(app, { db, authenticate })`
con un callback que reciba `(sessionUser, documentId, 'read')` y compruebe
permisos vigentes sobre el documento y sus versiones históricas. La sesión
debe estar autenticada antes del montaje. Sin callback las rutas responden 503.
El montaje principal permite leer a cualquier usuario con sesión si `taskStore`
valida el documento existente; no hay permisos individuales por documento.

- `GET /api/history/snapshots?document=ruta.md` devuelve `{snapshots: [...]}`.
- `GET /api/history/snapshots/diff?document=ruta.md&from=1&to=2` devuelve
  `{diff: [...]}`. Los identificadores provienen de la lista, no de operaciones
  antiguas. Respuestas: 401 sin sesión, 403 sin permiso, 400 parámetros inválidos,
  404 si falta algún snapshot del documento y 500 ante otros errores.
  Ambas respuestas llevan `Cache-Control: no-store`.

El diff conserva el prefijo y sufijo comunes y agrupa el resto como eliminado y
añadido; no pretende minimizar cambios independientes. El primer snapshot es
una base explícita, no una diferencia frente a un documento vacío inventado.
Realtime registra la base al crear el estado o, para un estado anterior sin
snapshots, al abrirlo por primera vez tras la integración. La base refleja el
estado Yjs en ese momento, no una versión antigua reconstruida. Cada paquete
aceptado registra su estado resultante y su emisor en la misma transacción que
la actualización, antes del ACK. El emisor del paquete no es necesariamente
autor de los cambios, que pueden incluir datos combinados o dependencias Yjs.
Los reenvíos idénticos no crean snapshots adicionales.

Los snapshots contienen el documento completo, incluidos datos sensibles:
proteger la base de datos y sus copias como los documentos originales. No hay
retención, compactación ni cuota global. El límite por documento es 32 MiB de
texto UTF-8 y 10.000 snapshots; al alcanzarlo se rechazan nuevas actualizaciones
sin borrar historial. Incorporar una política antes de usarlo en producción. La autorización de lectura
debe cubrir explícitamente también el acceso a versiones históricas.
