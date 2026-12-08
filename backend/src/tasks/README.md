# TaskMD: integración

Después del middleware de sesión, montar una vez:

```js
const { mountTasks } = require('./tasks');
mountTasks(app, { root: process.env.TASKS_ROOT || './tasks' });
```

`root` debe existir, ser un directorio persistente provisionado por el despliegue y no contener enlaces simbólicos en sus componentes. Requiere Linux con `/proc/self/fd` y el paquete `yaml`.

`POST /api/tasks` requiere sesión y `Origin` igual a `origin` (opción de montaje; por defecto `APP_ORIGIN` o `http://localhost:5173`). Recibe JSON `{ "title": "Título", "path": "directorio" }`; `path` es opcional y señala un directorio existente, relativo a la raíz. Responde 201 con `{ id, path }`, 400 si los datos o el directorio son inválidos, 401 sin sesión y 403 si el origen no coincide. El ID y nombre se generan aleatoriamente y el archivo se crea sin sobrescribir. Un error de E/S o sincronización puede ocurrir después de crear el archivo.

`POST /api/tasks/convert` recibe `{ "path": "directorio/tarea.md" }` y exige sesión y origen como la creación. Convierte la tarea a `directorio/tarea/index.md`, preservando sus bytes y metadatos de archivo; responde 200 con `{ status: 200, id, path }`. El directorio destino debe no existir. Devuelve 400 para ruta inválida y 409 si existe destino, el árbol es inválido, falta coordinación, existe estado colaborativo o falla la operación. El montaje debe recibir `collaboration`, la instancia del núcleo usada por el transporte; sin ella falla cerrado. La operación está serializada con el núcleo y rechaza incluso estado colaborativo guardado, para no perder historial ni ediciones.

La conversión crea el directorio y un enlace físico antes de retirar el original, sin sobrescribir. Tras un fallo o interrupción puede quedar el directorio vacío, o ambos nombres enlazados al mismo archivo; inspeccione ambas rutas antes de borrar manualmente el directorio vacío o uno de los dos enlaces. Si falla la sincronización final, la conversión podría estar ya completada pese al 409. Mientras queden ambos enlaces, el escáner los rechazará hasta la recuperación. El escáner conserva `index.md` como descripción y también lo incluye una sola vez como tarea si su frontmatter tiene `id` y `title` válidos.

La coordinación cubre únicamente una instancia del núcleo en este proceso. Escritores externos o procesos adicionales pueden modificar, sustituir o eliminar archivos durante la conversión; deben detenerse o coordinarse externamente. No hay recuperación automática tras una caída.

`GET /api/tasks` requiere `req.session.user` establecido por la autenticación existente. Devuelve `{ tree, tasks, available, errors }`: `tree` contiene `{ path, description, children, tasks }`, donde `description` es el contenido completo de `index.md` o `null`, y `tasks` contiene IDs directos. Cada `index.md` existente debe tener frontmatter TaskMD con `id` y `title`; si no lo tiene se informa en `errors` sin modificar el archivo. `tasks` y `available` contienen objetos de frontmatter con `path`, `body`, `group` y `dependencies`. `available` está ordenado por prioridad descendente e ID; una prioridad ausente equivale a baja. `errors` contiene problemas de validación; no se modifican archivos inválidos.

Cada tarea incluye `dependenciesComplete`, calculado contra todas las tareas, incluidas las archivadas; las dependencias inexistentes, inválidas, duplicadas o no completadas no se consideran satisfechas.

`GET /api/tasks?path=directorio/subdirectorio` limita árbol y listas al subárbol, pero valida dependencias contra toda la raíz. Responde 401 sin sesión, 400 ante ruta inválida, enlace simbólico o entrada ilegible, 404 si el subárbol no existe y 500 si la raíz no está disponible. La ruta nunca se usa para abrir archivos.

`scanTasks(root)` ofrece la misma lectura sin autenticación para uso interno y devuelve el mismo objeto. El llamador debe protegerla; no acepta rutas de usuario. El árbol excluye directorios ocultos, de compilación y `archive`; las tareas archivadas se usan para validar y resolver dependencias. Los archivos de tareas deben incluir `id` y `title` de tipo cadena en frontmatter YAML. No se derivan del nombre.

`require('./tasks/store').createTaskStore(root)` devuelve `read(id)` y `write(id, text)` para el núcleo colaborativo. El ID es una ruta relativa a `root` de un archivo Markdown existente, incluido `index.md`. Se rechazan enlaces simbólicos y archivos con múltiples enlaces físicos. La escritura reemplaza el archivo atómicamente y sincroniza tanto el contenido como el directorio; requiere permisos para conservar propietario, grupo y modo. Una falla al sincronizar el directorio puede notificarse después de haber reemplazado el archivo.

No hay exclusión mutua con escritores externos: pueden modificar o sustituir el archivo entre la comprobación y el reemplazo, causando pérdida de cambios o recreando un archivo eliminado. Para evitarlo todos los escritores deben coordinarse mediante un mecanismo externo. Como en el escáner, se requiere Linux con `/proc/self/fd` y una raíz persistente sin enlaces simbólicos.
