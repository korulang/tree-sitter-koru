; Koru syntax highlighting.
;
; The colour scheme follows what a Koru reader actually needs to pick out at a
; glance, in rough priority order:
;
;   1. the flow — `|>`, `|`, `!`, `=>` — the control skeleton of the program
;   2. branch names — the vocabulary an event answers in
;   3. phantom states — the obligations the compiler is tracking
;   4. everything else
;
; Later patterns win in tree-sitter, so the specific cases sit below the general
; ones on purpose.

; ─────────────────────────────── comments ───────────────────────────────

(comment) @comment

; ──────────────────────────────── literals ──────────────────────────────

(string) @string
(escape_sequence) @string.escape
(number) @number
(boolean) @constant.builtin
(null) @constant.builtin
(discard) @variable.builtin
(wildcard) @variable.builtin

; `{{ name:s }}` and `{% if debug %}` inside strings and template blocks.
(interpolation) @embedded
(interpolation
  "{{" @punctuation.special
  "}}" @punctuation.special)
(interpolation format: (_) @type.builtin)

(template_directive) @keyword
(template_directive
  "{%" @punctuation.special
  "%}" @punctuation.special)

(template_text) @string

; `0[i64]` — a literal naming its own type.
(typed_literal type: (type) @type)

; ──────────────────────────────── keywords ──────────────────────────────

[
  "import"
  "tor"
  "proc"
  "pub"
  "const"
  "tap"
  "intercept"
  "when"
] @keyword

[
  "fn"
  "var"
  "test"
  "comptime"
  "usingnamespace"
  "export"
  "extern"
  "inline"
  "threadlocal"
] @keyword

; ─────────────────────────────── declarations ───────────────────────────

(tor_declaration name: (event_name) @function)
(proc_declaration name: (event_name) @function)
(proc_declaration language: (identifier) @attribute)

(subflow_definition name: (identifier) @function)
(subflow_definition name: (field_access) @function)

(import path: (module_path) @namespace)
(import path: (identifier) @namespace)

(parameter name: (identifier) @variable.parameter)

; ──────────────────────────────── types ─────────────────────────────────

(type) @type
(builtin_type) @type.builtin
(record_type) @type
(zig_type_fragment) @type
(pointer_type) @type
(generic_arguments) @type

; `<allocated!>` mints an obligation, `<!allocated>` discharges one. These are
; the whole point of the language — they get their own colour.
(phantom_state) @attribute
(phantom_state (phantom_name) @constant)
(phantom_state
  "<" @punctuation.special
  ">" @punctuation.special)

; ─────────────────────────────── the flow ───────────────────────────────

; Pipeline, branch and effect markers — the control skeleton.
[
  "|>"
  "->"
  "=>"
  "|"
  "!"
  "++"
] @operator

(branch_modifier) @keyword

; Branch names are the vocabulary an event answers in.
(branch_declaration name: (identifier) @variant)
(branch_arm name: (identifier) @variant)
(branch_arm maps_to: (identifier) @variant)
(effect_declaration name: (identifier) @variant)
(effect_arm name: (identifier) @variant)

; `` `cats|trees` `` — a branch matched by pattern rather than named.
(branch_pattern) @string.regex

(branch_arm binding: (identifier) @variable)
(effect_arm binding: (identifier) @variable)
(destructure_binding (identifier) @variable)

(guard "when" @keyword)

; `#accept_loop` marks a re-entry point, `@accept_loop(…)` jumps to one.
(label_definition) @label
(label_reference) @label

; ──────────────────────────────── calls ─────────────────────────────────

(qualified_name module: (module_path) @namespace)
(qualified_name event: (event_name) @function)

(call function: (identifier) @function)
(call function: (module_path) @namespace)
(template_call function: (blk_name) @function)
(store_call function: (identifier) @function)
(store_call function: (module_path) @namespace)

(argument name: (identifier) @variable.parameter)
(record_field name: (identifier) @property)
(record_field name: (string) @property)

(field_access field: (identifier) @property)

(zig_builtin) @function.builtin
(anonymous_struct "." @punctuation.special)

(backend_target name: (identifier) @attribute)
(backend_target device: (identifier) @attribute)


(tap_pattern) @string.special

; ────────────────────────────── annotations ─────────────────────────────

(inline_annotations) @attribute
(annotation name: (identifier) @attribute)
(literate_annotations) @comment.doc
(literate_body) @comment.doc

; ────────────────────────────── operators ───────────────────────────────

[
  "=="
  "!="
  "<="
  ">="
  "<"
  ">"
  "&&"
  "||"
  "+"
  "-"
  "*"
  "/"
  "%"
  "="
  "+="
  "-="
  "*="
  "/="
  "%="
  ".."
  "?"
] @operator

[
  "("
  ")"
  "["
  "]"
  "{"
  "}"
] @punctuation.bracket

[
  ","
  ";"
  ":"
  "."
] @punctuation.delimiter

; The tilde marks a Koru construct inside a `.kz` file, where everything
; unmarked is Zig. It carries real information — keep it visible.
"~" @punctuation.special

; ───────────────────────────── identifiers ──────────────────────────────
; Last, so anything matched above keeps its more specific colour.

(identifier) @variable
(module_path) @namespace
