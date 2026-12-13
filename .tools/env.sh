# source this to use the project-local Node toolchain (Node 24, scratch-editor's .nvmrc)
export PATH="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)/node24/bin:$PATH"
