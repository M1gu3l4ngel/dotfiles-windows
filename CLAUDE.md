# dotfiles-windows

Setup personal de Windows 11 (PowerShell + oh-my-posh + Windows Terminal + VS Code
+ WSL), paralelo a [dotfiles-parrot](https://github.com/M1gu3l4ngel/dotfiles-parrot).
Repo **público**.

El entorno completo se levanta con `bootstrap.ps1`; los symlinks de configuración
los crea `install.ps1`.

## Reglas

Las globales viven en este mismo repo (`50-claude/CLAUDE.md` y `50-claude/rules/`) y ya
cargan en cada sesión. En `.claude/rules/`, que Claude Code carga sola, va únicamente lo
propio de este repo: una regla no se escribe en los dos sitios.

- `security.md`: repo público, secretos, datos de empresa, descargas verificadas.
- `git.md`: comprobaciones antes del commit, etiquetas de versión, identidad y `.gitconfig`.
- `protected-files.md`: archivos que no se tocan sin permiso.
- `powershell.md`: convenciones de PowerShell (al tocar `.ps1`).
- `documentation.md`: cómo se documenta el setup (al tocar `.md`).
- `environment.md`: discos C:/D:, Developer Mode, symlinks, WSL, prompt, recargar configuraciones.
- `task-tracking.md`: los issues de este repo, públicos.

Documentación oficial de Claude Code (para mantener estas reglas al día):

- Memoria / CLAUDE.md — https://code.claude.com/docs/en/memory.md
- Settings — https://code.claude.com/docs/en/settings-reference.md
- Directorio `.claude/` — https://code.claude.com/docs/en/claude-directory.md

Los comentarios de código siguen `docs/contributing/comments.md`; `.\tools\check.ps1` falla
ante uno en español.

## Comandos

| Tarea | Comando |
|---|---|
| Instalación completa del entorno | `.\bootstrap.ps1` |
| Ver qué haría sin cambiar nada | `.\bootstrap.ps1 -DryRun` |
| Solo symlinks de configuración | `.\install.ps1` |
| Estado de los enlaces sin tocar nada (tras mover algo) | `.\install.ps1 -Check` |
| Comprobaciones (las mismas del CI) | `.\tools\check.ps1` |
