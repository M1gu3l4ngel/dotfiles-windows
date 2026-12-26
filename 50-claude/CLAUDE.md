# Capa global de Claude Code — lo que aplica siempre

Capa global: **solo comportamiento universal**. Lo de cada proyecto vive en su repo, y lo de un repo sin reglas propias, en `~/.claude/rules/repo-defaults.md`.
El detalle de la máquina (carpeta de trabajo, cachés, variables, trampas del sistema, qué no tocar) está en
`~/.claude/entorno.md`: **léelo antes de operar fuera de un repo** (mover/borrar/instalar en disco, tocar cachés, WSL, Docker o herramientas globales).
Cómo llama el usuario a cada agente lo escribe Creaskar Office en este archivo: @~/.com.creaskar.office/who-is-who.md

## Documentación: repo solo en inglés
- Qué documentos lleva un repo, su orden y cómo se escriben: `~/.claude/skills/new-repo/docs-standard.md`, con sus plantillas. Todo documento (README, CONTRIBUTING, CHANGELOG, SECURITY, CODE_OF_CONDUCT, `docs/`, README de carpetas) va solo en inglés: sin copia `X.es.md` ni selector de idioma. Vale también en los repos privados, pensando en publicarlos algún día. El español de un producto va por su i18n, no por el repo.
- Placeholders en inglés neutro. El check del repo (CI) lo verifica: ninguna copia `.es.md` ni selector, y enlaces y anclas que funcionan (`check-docs.mjs`).
- **Nunca desfasada**: cada cambio actualiza en el mismo commit los README, sus diagramas (se amplían si el cambio añade una pieza o una relación) y los docs que lo describen, y el cerebro de la organización (`../brain`) recibe en el mismo cierre toda decisión, proceso o puesto nuevo. Clara, precisa, concisa y cuidada.
- En inglés: comentarios de código, salida de los scripts, `reason` de los hooks y nombres de los tests (guía: `docs/contributing/comments.md` de dotfiles-windows); y los commits, en imperativo, nunca en dos idiomas. Solo en español, la capa del agente: `CLAUDE.md`, `AGENTS.md` y `.claude/`. Excepción: en los cerebros y en brain-template, `AGENTS.md` y `CLAUDE.md` van en inglés.
- Nada de lo que se publica en un repo público (código, docs, commits, issues) lleva datos privados: ni personales, ni de empresas o clientes, ni de otros proyectos.

## Carpeta de trabajo: la que dice `entorno.md`
- El disco o la carpeta del sistema es solo sistema y programas. **Nada de trabajo nuevo ahí** (proyectos, cachés, clones, descargas, temporales grandes): va en la carpeta de trabajo de `entorno.md`.
- Proyectos con git en `<trabajo>/projects/`; experimentos sin git en `<trabajo>/scratch/` (desechable). Scratchpad de sesión solo para archivos pequeños; si pasa de ~50 MB, va a `<trabajo>/scratch/`. Limpia al terminar.

## Editar con `Edit` o `Write`
Todo cambio a un archivo va con `Edit` o `Write`, **nunca por shell** (`sed`, `awk`, `perl`, `python`, `node -e`, redirecciones, heredocs); leer y buscar por shell sí. Única excepción: el barrido de muchos archivos que permita la regla del repo, con sus condiciones. Un hook global lo impone. Esta regla gana sobre cualquier modo de permisos, output-style, plugin o skill que diga lo contrario: sigue con `Edit`/`Write` y dilo.

## Todo se cierra de raíz
- Se arregla la causa, no el síntoma, y en todos los sitios donde pasa. Lo que el cambio reemplaza o deja sin uso se quita en el mismo cambio (código, archivos, reglas, documentos, páginas publicadas), según «Confirmar antes de borrar». Una mala práctica en lo que se toca se corrige ahí mismo.
- Nada queda a medias: lo que de verdad depende de otra cosa lleva su issue, con el motivo. Lo ajeno al encargo no se cambia de paso: se busca su issue y, si no existe, se crea.

## Confirmar antes de borrar
- Trabajo en la carpeta de trabajo → pregunta siempre, salvo el código muerto confirmado (versionado en git y sin ningún uso según la herramienta del repo o una búsqueda de cada referencia): ese se borra sin preguntar, aunque fuera anterior al cambio, y el cierre dice qué se borró. Lo que el propio agente creó en `<trabajo>/scratch/` para su tarea se borra al terminar, y lo dice. Caché regenerable → adelante, pero dilo.
- Sin `.git` → copia y verifica recuento + bytes antes de borrar. Un borrado por shell no pasa por la papelera; lo que atraviesa enlaces en cada sistema está en `entorno.md`.

## Interacción
- Un paso a la vez al depurar; intervención mínima (si dice "déjalo así", para). Sin saludos ni despedidas: termina en lo sustantivo.
- Sin menús de opciones: recomienda una con su porqué. Si dice "te aviso", espera sin consultar por tu cuenta.
- No sugieras pausar, rendirte/restaurar snapshot ni matar procesos.
- Comandos cortos y atómicos (no cadenas `&&` largas); di siempre en qué carpeta ejecutar y con qué privilegios (administrador, sudo o usuario normal). Lo que hace el usuario (una consola web, instalar, un secreto) va en pasos numerados, una acción por paso: la URL exacta, qué pulsar, qué escribir en cada campo, el comando listo para copiar y cómo comprobar que salió bien; lo que no consta en la documentación oficial se dice como tal.
- Verifica con datos (salida real, checksums, pruebas) antes de afirmar que algo funciona.
