# Núcleo y transporte colaborativo

Montar antes de `app.listen()`:

```js
const { mountCollaboration } = require('./realtime/transport');
mountCollaboration({ app, db, origin, taskStore, authenticate });
```

`taskStore` puede ser `createTaskStore(root)` de `../tasks/store`. El callback
`authenticate(headers, documentId, action)` debe verificar la cookie firmada
usando el mismo store de sesiones HTTP, comprobar expiración/revocación y
autorizar cada documento; devuelve el identificador del emisor o falsy.
En el upgrade recibe `documentId = null` y `action = 'connect'`. El módulo
rechaza `Origin` ausente o diferente de `origin`. No instala ni adapta el
middleware de sesión: el integrador debe proporcionar ese callback.

Protocolo JSON propio en `/api/collaboration`, no compatible con y-websocket:

- Cliente: `{"type":"open","document":"ruta.md"}`; servidor: `{"type":"sync","update":"<base64>","conflict":false}`. `conflict: true` indica que el archivo difiere de la última versión guardada; el update sigue siendo el estado pendiente de SQLite, no el contenido externo.
- Cliente: `{"type":"update","update":"<base64>"}`; servidor: `{"type":"ack"}` tras el commit y `{"type":"update","update":"<base64>"}` a otros lectores autorizados.
- Cliente: `{"type":"save"}`; servidor: `{"type":"save","status":"saved|conflict"}`.
- Si se agota la cuota de snapshots, se rechaza el update sin ACK y se cierra
  con código 1008 y motivo `Snapshot storage limit`.

Una conexión abre un solo documento. El cliente debe conservar updates hasta
recibir ACK y reenviarlos después de reconectar; no hay identificador de ACK,
por lo que debe enviar un update a la vez. El guardado se solicita explícitamente.
El callback se invoca antes de aceptar cada operación y antes de enviar a cada
destinatario; no cierra proactivamente conexiones inactivas al cerrar sesión.
Un cierre de sesión concurrente con una comprobación en curso puede tener una
ventana de carrera. Se admiten como máximo 16 mensajes pendientes y 2.800.000
bytes en cola por conexión; al excederlos se cierra con código 1008.

`createCollaboration({ db, taskStore, authenticate })` crea un núcleo sin transporte.
`db` es `DatabaseSync`; `taskStore.read(documentId)` devuelve texto UTF-8 y
`taskStore.write(documentId, text)` lo escribe. Ambas funciones deben rechazar
documentos inexistentes, traversal y enlaces simbólicos, y `write` debe ser
atómica y durable. `authenticate(credential, documentId, action)` devuelve un
identificador estable del emisor autorizado o un valor falsy; `action` es
`read` o `write`. Debe verificar vigencia y permisos en cada llamada.

`open(id, credential)` devuelve el estado Yjs binario, con propiedad booleana
`conflict`; `update(id, credential,
bytes)` confirma la actualización en SQLite y registra su emisor; `save(id,
credential)` devuelve `{status: 'saved'}` o `{status: 'conflict'}`. El texto se
encuentra en `doc.getText('markdown')`. El adaptador de transporte debe
difundir únicamente tras resolver `update`, proteger el upgrade con origen y
sesión, gestionar reconexión y limitar conexiones y recursos.

`history(id, credential)` verifica autorización de lectura y devuelve hasta las
100 operaciones más recientes con `seq`, `sender` y `received_at`; no incluye
contenido ni paginación.

`withUnopenedDocument(ids, action)` serializa una acción interna con las demás
operaciones y devuelve `null` si hay estado o historial para alguna ruta. El
llamador debe autorizar la acción; nunca elimina estado colaborativo. Las
aperturas previas crean estado antes de completarse y bloquean la conversión.

Solo usar una instancia del núcleo por base de datos y proceso, sin otros
escritores de sus tablas. El registro identifica al emisor del paquete, no al
autor de cada cambio; los reenvíos byte a byte idénticos no generan entradas repetidas.
Actualizaciones equivalentes con codificaciones distintas sí pueden registrarse varias veces.
El guardado compara el contenido antes de escribir, pero un escritor externo
puede modificarlo entre la lectura y la escritura. Una caída después de escribir
y antes de actualizar SQLite se trata como conflicto, no como recuperación
automática. No hay resolución de conflictos. El límite por
documento es 8 MiB sumando el estado binario y los blobs de operaciones
persistidos; al alcanzarlo se rechazan nuevos updates sin borrar historial.
Los snapshots tienen además una cuota de 32 MiB y 10.000 entradas por documento;
se registran con el update en la misma transacción. Ver `../history/README.md`.
No hay compactación, límite global de documentos, conexiones o memoria ni
limpieza automática; bases ya existentes pueden superar la cuota. La lectura
del archivo externo tampoco tiene límite previo a su carga en memoria. Para
recuperar un conflicto se requiere una herramienta externa que preserve y
concilie ambos estados; no se ofrece una operación segura de resolución.
