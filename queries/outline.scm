; Zed's outline panel. An event, its host proc, and its subflows are the
; things worth jumping to.
(tor_declaration
  "tor" @context
  name: (event_name) @name) @item

(proc_declaration
  "proc" @context
  name: (event_name) @name) @item

(subflow_definition
  name: (_) @name) @item

(import
  "import" @context
  path: (_) @name) @item
