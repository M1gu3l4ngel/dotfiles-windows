---
paths:
  - "**/*.md"
---

# Documentación

Qué documentos lleva el repo, el orden de sus secciones y cómo se escriben:
`50-claude/skills/new-repo/docs-standard.md`, la guía de todos los repos. `tools/check.ps1` lo
comprueba con `check-docs.mjs`. Aquí, lo propio de este repo:

- El lector debe poder reproducir el setup sin leerlo todo: secciones cortas, lo importante arriba.
- Pasos numerados, en el orden exacto de ejecución y cada uno autocontenido. Cada uno dice desde qué
  shell se ejecuta y si requiere administrador.
- Nunca documentar de memoria: ejecutar cada comando antes de escribirlo.
- Los textos que muestra el programa (mensajes, salidas) se citan tal cual, y las rutas y los
  scripts, con su nombre real.
- Bloques de código con el lenguaje indicado (`powershell`, `bash`, `json`, `ini`). Las listas
  anidadas llevan 4 espacios.
- Un flujo o una relación que se entiende mejor dibujado lleva un diagrama **Mermaid**: `flowchart`,
  etiquetas en inglés entre comillas, `<br/>` y `·` para separar, sin colores propios (se ve en tema
  claro y oscuro). Pocos: un diagrama que repite una lista sobra.
