; Raw Zig is captured as an opaque balanced-brace region by the external
; scanner. Hand it to tree-sitter-zig so a `~proc name|zig { … }` body reads
; like the Zig it is.
((zig_body) @injection.content
 (#set! injection.language "zig")
 (#set! injection.include-children))

; Prose-in-AST: a `~[` block is markdown whose `- name` lines are annotations.
((literate_body) @injection.content
 (#set! injection.language "markdown"))
