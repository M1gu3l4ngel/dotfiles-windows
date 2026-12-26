# Git

Commits, firma, formato y push siguen la regla global (`50-claude/rules/repo-defaults.md`). Aquí, lo
propio de este repo, que solo tiene `main`.

- Antes de cada commit, `.\tools\check.ps1` en verde y la prueba real del cambio. Dos cambios
  independientes van en dos commits, para revisar y revertir cada uno solo.
- Nunca operaciones que reescriben historia (`filter-repo`, `rebase`, `reset`): se avisa y se
  entrega el comando.
- **Etiquetas de versión**: al cerrar un release (CHANGELOG con fecha y su commit), Claude crea la
  etiqueta firmada, `git tag -s v1.2.3 -m v1.2.3`, y la sube como cualquier push. Borrar o mover una
  etiqueta (`-d`, `-f`) nunca: otros ya pudieron descargar esa versión; si está mal, se publica otra.
- `user.email` es el **noreply** de GitHub, nunca el correo personal, que quedaría público en cada
  commit. La firma GPG se configura con `docs/gpg-signing.md`.
- `15-git/gitconfig` es la parte que puede ser pública: firma, rama por defecto y cuentas
  personales. Lo de cada persona o máquina (identidad, clave de firma, organizaciones,
  `safe.directory`) vive en `~/.gitconfig.local`; `bootstrap.ps1` escribe ahí la identidad
  (`-GitName`, `-GitEmail`). Nunca `git config --global`: `~/.gitconfig` es el enlace al repo público.
