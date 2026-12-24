# Git

## Commits: un commit firmado por cambio verificado

- Al cerrar cada cambio verificado (`.\tools\check.ps1` en verde y la prueba
  real del cambio), Claude hace el commit sin preguntar: `git add` de sus
  archivos por ruta (nunca `-A` ni `.`) y `git commit` firmado. El cierre dice
  el hash.
- **Un cambio, un commit.** Dos cambios independientes van en dos commits, para
  que cada uno se pueda revisar y revertir solo.
- **Push a `main`, agrupado**, como dice la regla global para un repo con solo
  `main`: cada 15 a 20 commits, `git push origin main` sin preguntar; después
  se sigue el CI hasta verde y se avisa al usuario. Cada push gasta minutos de
  Actions: antes de esa cuenta, solo si el usuario lo pide.
- Nunca `--force` ni operaciones que reescriben historia (`filter-repo`,
  `rebase`, `reset`): se avisa y se entrega el comando.
- Si la firma falla (clave GPG caducada en el agente), se para y se pide al
  usuario que la desbloquee. Nunca `--no-gpg-sign`.
- **Etiquetas de versión**: al cerrar un release (CHANGELOG con fecha y su
  commit), Claude crea la etiqueta firmada, `git tag -s v1.2.3 -m v1.2.3`, y
  la sube como cualquier push. Borrar o mover una etiqueta (`-d`, `-f`) nunca:
  otros ya pudieron descargar esa versión; si está mal, se publica otra.

## Formato

Conventional Commits: título de 72 caracteres como máximo, línea en blanco y un
cuerpo con un guion por cambio concreto (sin cuerpo solo si el título lo dice
todo).

```
type(scope): imperative summary in English

- What changed, concretely.
- Another change in the same commit.
```

- `type` en inglés: `feat`, `fix`, `docs`, `style`, `refactor`, `chore`, `ci`.
- `scope` opcional: el componente afectado (`install`, `bootstrap`, `vscode`...).
- **Todo el mensaje en inglés**, en imperativo (`add`, `fix`, `remove`), como
  Linux, Kubernetes, Angular, Google, Microsoft y GitHub; nunca en dos idiomas,
  que duplica el texto y rompe el tope del título. Dice qué cambió en el repo,
  sin nombres del plan de trabajo ("batch", "phase") ni trailers de atribución.

## Identidad y firma

- `user.email` = el **noreply** de GitHub, no el correo personal (queda público
  en cada commit).
- Commits y tags firmados con GPG (`commit.gpgsign`, `tag.gpgsign`). El setup
  completo está en `docs/gpg-signing.md`.

## `.gitconfig`

`15-git/gitconfig` es la parte que puede ser pública: firma, rama por defecto y
cuentas personales. Lo de cada persona o máquina (identidad, clave de firma,
organizaciones, `safe.directory`) vive en `~/.gitconfig.local`, nunca en el
repo; `bootstrap.ps1` escribe ahí la identidad (`-GitName`, `-GitEmail`).
Nunca `git config --global`: `~/.gitconfig` es el enlace al repo público.
