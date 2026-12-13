# source this to use the project-local Python venv (bleak, bless, pytest) for ble-bridge/tools
export PATH="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)/pyenv/bin:$PATH"
