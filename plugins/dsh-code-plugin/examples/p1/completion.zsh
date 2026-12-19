# zsh sample: same shell grammar.
_mycmd() {
  local -a subcommands
  subcommands=(build deploy)
  _describe 'command' subcommands
}

compdef _mycmd mycmd
