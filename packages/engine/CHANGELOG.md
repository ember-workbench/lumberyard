# @lumberyard-ts/engine

## 0.2.1

### Patch Changes

- 8fef196: The alternative text of the logo in the livery settings does not say "logo" again: it is "Current brand of the team".

## 0.2.0

### Minor Changes

- d596582: A page runs in a sandbox with an origin of its own, so its scripts cannot use the host app as the reader. This version needs a Lumberyard server of the same version. The gateway of the host must send the files of a page with no session (README, "The server behind the host").

## 0.1.0

### Minor Changes

- 2059193: Lumberyard as an Ember engine. A host app mounts it in a route, and gives it the path of the server, the sign-in and the sign-out.
