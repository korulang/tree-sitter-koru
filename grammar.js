/**
 * Tree-sitter grammar for Koru.
 *
 * Scope: this grammar exists to HIGHLIGHT and OUTLINE Koru, not to validate it.
 * `koruc` is the only authority on what is a legal program. Where being strict
 * would cost coverage, this grammar is deliberately permissive — a construct it
 * accepts is not thereby legal Koru.
 *
 * Two deliberate departures from koruc's parser, both invisible to a reader:
 *
 *   1. Branch arms are FLAT. Koru nests continuations by indentation; this
 *      grammar collects every arm of a flow into one list. Nesting changes the
 *      tree shape and nothing about the colours, and a faithful version costs
 *      an external scanner tracking indent stacks.
 *   2. Types and Zig-facing expressions are LIBERAL. Koru signatures carry raw
 *      Zig types (`[][:0]u8`, `[]const i32`), so the type position accepts
 *      roughly "anything that isn't a delimiter" rather than a real type
 *      grammar.
 *
 * Raw Zig — `~proc name|zig { … }` bodies and top-level `.kz` declarations —
 * is captured as an opaque balanced-brace region and handed to tree-sitter-zig
 * by `queries/injections.scm`.
 */

// Koru identifiers are kebab-case: `handle-positive`, `from-page`, `add-one`.
const IDENT = /[a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*/;

// Event names carry dotted suffixes and a wildcard: `print.ln`, `log.*`.
const EVENT_NAME = /[a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*(\.([a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*|\*))*/;

// `std/io`, `app/test_lib/logger` — at least one slash, else it is an identifier.
const MODULE_PATH = /[a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*(\/[a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*)+/;

module.exports = grammar({
  name: 'koru',

  extras: $ => [/[\s\uFEFF\u2060\u200B]/, $.comment],

  externals: $ => [$.zig_body, $.template_body, $.literate_body, $.error_sentinel],

  word: $ => $.identifier,

  conflicts: $ => [
    // `-> *` is a bare wildcard; `-> *Thing` is a pointer type. Only the next
    // token tells them apart.
    [$.pointer_type, $.wildcard],
    [$.argument, $.zig_container],
  ],

  supertypes: $ => [$._item, $._expression],

  rules: {
    source_file: $ => repeat($._item),

    comment: _ => token(seq('//', /.*/)),

    // ───────────────────────────── items ─────────────────────────────

    _item: $ => choice(
      $.import,
      $.tor_declaration,
      $.proc_declaration,
      $.const_declaration,
      $.zig_declaration,
      $.subflow_definition,
      $.tap_declaration,
      $.module_annotation,
      $.flow,
    ),

    // `import std/io`, `~import app/test_lib/logger`, `[with]import …`
    import: $ => seq(
      optional('~'),
      optional($.annotation_list),
      'import',
      field('path', choice($.module_path, $.identifier)),
    ),

    // `~[comptime|norun] pub tor name { params } -> type` + branch decls
    tor_declaration: $ => seq(
      optional('~'),
      optional($.annotation_list),
      optional('pub'),
      'tor',
      field('name', $.event_name),
      optional(field('parameters', $.parameter_block)),
      optional(field('return', $.return_type)),
      repeat(choice($.branch_declaration, $.effect_declaration)),
    ),

    parameter_block: $ => seq('{', commaSep($.parameter), optional(','), '}'),

    parameter: $ => seq(
      field('name', $.identifier),
      ':',
      field('type', $.type),
    ),

    return_type: $ => seq('->', field('type', choice($.type, $.record_type))),

    record_type: $ => seq('{', commaSep($.parameter), optional(','), '}'),

    // `| positive i32`, `| zero`, `| error { conn: u32, msg: string }`
    branch_declaration: $ => prec.right(seq(
      '|',
      optional(field('modifier', $.branch_modifier)),
      optional(seq(
        field('name', $._branch_label),
        optional(field('payload', choice($.record_type, $.type))),
      )),
    )),

    // `?` marks a presence branch, `?!` a panic branch. `| ?!` alone is legal —
    // the marker with no name at all.
    branch_modifier: _ => token(choice('?!', '?')),

    // A branch is named by an identifier, or matched by a backtick pattern:
    // `` | `cats|trees` _ |> … ``
    _branch_label: $ => choice($.identifier, $.branch_pattern),

    branch_pattern: _ => token(seq('`', /[^`]*/, '`')),

    // `! pong string`, `! ?ask i64 -> i64`
    effect_declaration: $ => prec.right(seq(
      '!',
      optional(field('modifier', $.branch_modifier)),
      field('name', $._branch_label),
      optional(field('payload', choice($.record_type, $.type))),
      optional(field('return', $.return_type)),
    )),

    // `~proc name|zig { …raw zig… }`
    proc_declaration: $ => seq(
      optional('~'),
      optional($.annotation_list),
      optional('pub'),
      'proc',
      field('name', $.event_name),
      '|',
      field('language', $.identifier),
      field('body', $.zig_block),
    ),

    // Koru comptime const: `const name = "World";` / `const { threshold: 42 }`
    // Zig's `const std = @import("std");` lands here too — same spelling, and
    // telling them apart needs semantics this grammar does not have.
    const_declaration: $ => prec.right(2, seq(
      optional('~'),
      optional('pub'),
      'const',
      choice(
        field('bindings', $.record_literal),
        seq(
          field('name', $.identifier),
          optional(seq(':', field('type', $.type))),
          '=',
          field('value', choice($.zig_container, $._expression)),
          optional(';'),
        ),
      ),
    )),

    // Raw Zig at the top level of a `.kz` file. Recognised by its leading
    // keyword, then consumed to a balanced block or a statement terminator.
    zig_declaration: $ => prec(3, seq(
      optional('pub'),
      choice('fn', 'var', 'test', 'comptime', 'usingnamespace', 'export', 'extern', 'inline', 'threadlocal'),
      repeat($._zig_fragment),
      choice($.zig_block, ';'),
    )),

    _zig_fragment: _ => token(prec(-1, /[^{};\n]+/)),

    zig_block: $ => $.zig_body,

    // ─────────────────────────── subflows ────────────────────────────

    // `greet -> "Hello, " ++ name`, `step => continue`, `run = step() | a => b`
    subflow_definition: $ => prec.right(2, seq(
      optional('~'),
      optional($.annotation_list),
      field('name', choice($.field_access, $.identifier)),
      optional(field('backend', $.backend_target)),
      choice(
        seq(
          '=',
          field('body', $._flow_chain),
          optional(seq('->', field('result', choice($._expression, $.wildcard)))),
        ),
        seq('->', field('body', choice($._expression, $.wildcard))),
        seq('=>', field('body', $.identifier)),
      ),
      repeat(choice($.branch_arm, $.effect_arm)),
    )),

    // ───────────────────────────── flows ─────────────────────────────

    // A call chain, then its branch arms. Arms are flat — see the header note.
    flow: $ => prec.right(seq(
      optional('~'),
      optional($.annotation_list),
      $._flow_chain,
      repeat(choice($.branch_arm, $.effect_arm)),
    )),

    _flow_chain: $ => prec.right(seq(
      $.flow_step,
      repeat(seq('|>', $.flow_step)),
    )),

    flow_step: $ => prec.right(choice(
      seq(
        optional(field('label', $.label_definition)),
        field('call', $._call_target),
        optional(field('binding', $._binding)),
      ),
      field('goto', $.label_reference),
      field('discard', $.discard),
    )),

    // `: doubled` / `: _` — names the value flowing out of a step.
    _binding: $ => seq(':', choice($.identifier, $.discard)),

    _call_target: $ => choice(
      $.call,
      $.template_call,
      $.store_call,
      $.identifier,
      $.qualified_name,
    ),

    call: $ => prec(2, seq(
      field('function', choice(
        $.qualified_name, $.field_access, $.module_path, $.identifier,
      )),
      optional(field('type_arguments', $.type_arguments)),
      field('arguments', $.argument_list),
    )),

    // `[T:u32;N:1024]` — required to hold a colon so it cannot be read as an
    // index expression or an array literal.
    type_arguments: _ => token(/\[[a-zA-Z_$][a-zA-Z0-9_$]*:[^\]]*\]/),

    // `std/io:print.blk { …text… }` — a template block, not code.
    template_call: $ => prec(3, seq(
      field('function', $.blk_name),
      optional(field('arguments', $.argument_list)),
      field('template', $.template_block),
    )),

    // Matched whole so it outranks `module_path` on length: the trailing `blk`
    // is what says "the braces after me are text".
    blk_name: _ => token(prec(4,
      /([a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*(\/[a-zA-Z_$][a-zA-Z0-9_$]*(-[a-zA-Z0-9_$]+)*)*:)?[a-zA-Z_$][a-zA-Z0-9_$.-]*blk/
    )),

    // `std/store:new(counter) { clicks: 0[i64] }`
    store_call: $ => prec(1, seq(
      field('function', choice($.qualified_name, $.module_path, $.identifier)),
      optional(field('arguments', $.argument_list)),
      optional(field('backend', $.backend_target)),
      field('shape', $.record_literal),
    )),

    // `|mlir[gpu]`, `|gpu` — which backend lowers this call.
    backend_target: $ => seq(
      '|',
      field('name', $.identifier),
      optional(seq('[', field('device', $.identifier), ']')),
    ),

    argument_list: $ => seq('(', commaSep($.argument), optional(','), ')'),

    argument: $ => choice(
      seq(field('name', $.identifier), ':', field('value', $._expression)),
      field('value', $._expression),
    ),

    // `| valid v |> double(value: v): d |> success(result: d)`
    branch_arm: $ => prec.right(seq(
      '|',
      optional(field('modifier', $.branch_modifier)),
      optional(seq(
        field('name', $._branch_label),
        optional(field('binding', $._arm_binding)),
      )),
      optional(field('guard', $.guard)),
      optional(choice(
        seq('|>', field('body', $._flow_chain)),
        seq('=>', field('maps_to', $.identifier), optional(field('value', choice($._expression, $.wildcard)))),
        seq('->', field('value', $._expression)),
      )),
    )),

    // `! pong reply |> …`, `! clicks c |> …`
    effect_arm: $ => prec.right(seq(
      '!',
      optional(field('modifier', $.branch_modifier)),
      field('name', $._branch_label),
      optional(field('binding', $._arm_binding)),
      optional(field('guard', $.guard)),
      optional(choice(
        seq('|>', field('body', $._flow_chain)),
        seq('->', field('value', $._expression)),
      )),
    )),

    // ────────────────────────── annotations ──────────────────────────

    // `[comptime|optimize(level: 3)]`, `[with]`. Any leading `~` belongs to the
    // item, not to the annotation — `~[profile]import …` is tilde, then list.
    annotation_list: $ => choice($.inline_annotations, $.literate_annotations),

    inline_annotations: $ => seq('[', sep($.annotation, '|'), ']'),

    // Prose-in-AST: `~[` opens a markdown block whose `- name` lines are the
    // annotations and whose remaining text documents them. The body is opaque
    // here and gets markdown injected by queries/injections.scm.
    literate_annotations: $ => seq('[', $.literate_body, ']'),

    // A `~[…]` with no item after it annotates the module itself.
    module_annotation: $ => prec(-1, seq(
      optional('~'),
      $.annotation_list,
    )),

    annotation: $ => seq(
      field('name', choice($.identifier, $.wildcard, '!')),
      optional($.argument_list),
    ),

    // ───────────────────────── expressions ───────────────────────────

    _expression: $ => choice(
      $.binary_expression,
      $.unary_expression,
      $._primary,
    ),

    _primary: $ => choice(
      $.string,
      $.number,
      $.typed_literal,
      $.boolean,
      $.null,
      $.array_literal,
      $.record_literal,
      $.range,
      $.field_access,
      $.call,
      $.qualified_name,
      $.identifier,
      $.discard,
      $.parenthesized_expression,
      $.zig_builtin,
      // A shape spells its columns as types: `std/kernel:shape(Body) { mass: f64 }`
      $.builtin_type,
      $.index_expression,
      $.pointer_type,
      $.anonymous_struct,
      $.typed_array_literal,
    ),

    anonymous_struct: $ => seq('.', field('body', $.zig_block)),

    // `[8][8]i64{ … }` — a sized Zig array with its initialiser attached.
    typed_array_literal: $ => seq(
      field('type', $.zig_type_fragment),
      field('body', $.zig_block),
    ),

    // `*std/string:String<std/string:instance!>` in value position — a store
    // column naming an owned, phantom-tracked type.
    pointer_type: $ => prec.right(seq(
      repeat1('*'),
      choice($.qualified_name, $.module_path, $.builtin_type, $.identifier),
      optional($.phantom_state),
    )),

    // `struct { … }`, `union(enum) { … }`, `Player{ .name = … }`. Reachable
    // only as a `const` value, so the opaque block cannot shadow a record
    // literal or a template block anywhere else.
    zig_container: $ => seq(
      field('kind', $.identifier),
      optional(seq('(', $._expression, ')')),
      field('body', $.zig_block),
    ),

    parenthesized_expression: $ => seq('(', $._expression, ')'),

    binary_expression: $ => choice(
      ...[
        ['++', 1], ['||', 2], ['&&', 3],
        ['==', 4], ['!=', 4], ['<', 4], ['>', 4], ['<=', 4], ['>=', 4],
        ['+', 5], ['-', 5],
        ['*', 6], ['/', 6], ['%', 6],
      ].map(([op, p]) => prec.left(p, seq(
        field('left', $._expression),
        field('operator', op),
        field('right', $._expression),
      ))),
    ),

    unary_expression: $ => prec(7, seq(
      field('operator', choice('-', '!')),
      field('operand', $._expression),
    )),

    // `0..n`
    range: $ => prec.left(seq($._primary, '..', $._primary)),

    field_access: $ => prec.left(8, seq(
      field('object', choice(
        $.identifier, $.field_access, $.qualified_name, $.index_expression,
      )),
      '.',
      field('field', $.identifier),
    )),

    // `todos[ui.sel]`, `enemies[r]` — row addressing into a store.
    index_expression: $ => prec.left(9, seq(
      field('object', choice(
        $.identifier, $.field_access, $.qualified_name, $.index_expression,
      )),
      '[',
      field('index', $._expression),
      ']',
    )),

    // `std/io:print.ln` — module path, colon, event.
    qualified_name: $ => prec(2, seq(
      field('module', $.module_path),
      ':',
      field('event', $.event_name),
    )),

    // `@as(i32, 5)`, `@import("std")`
    zig_builtin: $ => prec.right(seq(
      field('name', token(seq('@', IDENT))),
      optional($.argument_list),
    )),

    // ─────────────────────────── literals ────────────────────────────

    // `0[i64]` — a literal that names its own type.
    typed_literal: $ => prec(2, seq(
      field('value', choice($.number, $.string, $.boolean)),
      '[',
      field('type', $.type),
      ']',
    )),

    array_literal: $ => seq('[', commaSep($._expression), optional(','), ']'),

    record_literal: $ => seq(
      '{',
      repeat(seq($._record_element, optional(choice(',', ';')))),
      '}',
    ),

    _record_element: $ => choice(
      $.record_field,
      $.const_declaration,
      $.assignment,
      $._expression,
    ),

    // `k.mass *= 2.0` — a kernel block mutates its bound row.
    assignment: $ => prec.right(seq(
      field('target', $._expression),
      field('operator', choice('=', '+=', '-=', '*=', '/=', '%=')),
      field('value', $._expression),
    )),

    record_field: $ => seq(
      field('name', choice($.index_expression, $.field_access, $.identifier, $.string)),
      ':',
      field('value', $._expression),
    ),

    string: $ => seq(
      '"',
      repeat(choice(
        $.escape_sequence,
        $.interpolation,
        $.template_directive,
        token.immediate(prec(1, /[^"\\{]+/)),
        token.immediate(prec(-1, '{')),
      )),
      '"',
    ),

    escape_sequence: _ => token.immediate(seq('\\', /./)),

    // `{{ name:s }}` — liquid-style interpolation with a format verb.
    interpolation: $ => seq(
      '{{',
      field('expression', /[^}:]*/),
      optional(seq(':', field('format', /[a-zA-Z]+/))),
      '}}',
    ),

    // `{% if debug %}` … `{% endif %}`
    template_directive: $ => seq(
      '{%',
      field('directive', /[^%]*/),
      '%}',
    ),

    number: _ => token(choice(
      /\d+(_\d+)*(\.\d+(_\d+)*)?([eE][+-]?\d+)?/,
      /0[xX][0-9a-fA-F_]+/,
      /0[bB][01_]+/,
      /0[oO][0-7_]+/,
    )),

    boolean: _ => choice('true', 'false'),
    null: _ => 'null',
    discard: _ => '_',

    // ───────────────────────────── types ─────────────────────────────

    // Liberal by design — Koru signatures carry raw Zig types.
    type: $ => prec.right(seq(
      repeat(choice('*', '[]', '?', 'const')),
      choice(
        $.builtin_type,
        $.qualified_name,
        $.module_path,
        $.identifier,
        $.zig_type_fragment,
      ),
      optional($.generic_arguments),
      optional($.phantom_state),
      repeat(seq('.', $.identifier)),
    )),

    // `*Ring(u32, 1024)` — a type instantiated with comptime arguments.
    generic_arguments: $ => seq('(', commaSep($._expression), ')'),

    builtin_type: _ => token(prec(2, choice(
      'string', 'bool', 'void', 'anyerror', 'anytype', 'any', 'usize', 'isize',
      'i8', 'i16', 'i32', 'i64', 'i128', 'u8', 'u16', 'u32', 'u64', 'u128',
      'f16', 'f32', 'f64', 'f128', 'c_int', 'c_uint', 'noreturn',
    ))),

    // `[][:0]u8`, `[]const u8` — the shapes Zig leaks into signatures.
    zig_type_fragment: _ => token(prec(-1, /\[[^\]]*\][ ]*(const[ ]+)?[a-zA-Z_0-9:*\[\]]*/)),

    // `<allocated!>` mints an obligation, `<!allocated>` discharges it.
    phantom_state: $ => seq('<', sep($._phantom_term, '|'), '>'),

    _phantom_term: $ => seq(
      optional(seq(field('owner', choice($.module_path, $.identifier)), ':')),
      choice(
        seq(field('mint', $.phantom_name), '!'),
        seq('!', field('discharge', $.phantom_name)),
        field('state', choice($.phantom_name, $.discard, $.wildcard)),
      ),
    ),

    wildcard: _ => '*',

    // Phantom names admit a prime — `M'_` names a variable state.
    phantom_name: _ => token(/[a-zA-Z_$][a-zA-Z0-9_$']*(-[a-zA-Z0-9_$']+)*/),

    // ─────────────────────────── templates ───────────────────────────

    // `{ …free text with {{ }} and {% %}… }` after a `.blk`-style call.
    template_block: $ => seq(
      '{',
      repeat(choice(
        $.interpolation,
        $.template_directive,
        $.template_text,
      )),
      '}',
    ),

    template_text: $ => $.template_body,

    // `| counted { c, e } |> …` — an arm may destructure its payload.
    _arm_binding: $ => choice($.identifier, $.discard, $.destructure_binding, $.record_type, $.wildcard),

    destructure_binding: $ => seq(
      '{',
      sep(choice($.field_access, $.identifier), ','),
      optional(','),
      '}',
    ),

    // `| found { name, age } when age > 40 |> …`
    guard: $ => seq('when', field('condition', $._expression)),

    // `~tap(* -> *)`, `~tap(app/counter:tick -> *)` — an interception pattern.
    tap_declaration: $ => prec.right(seq(
      optional('~'),
      optional($.annotation_list),
      field('verb', choice('tap', 'intercept')),
      '(',
      field('from', $.tap_pattern),
      '->',
      field('to', $.tap_pattern),
      ')',
      optional(field('binding', seq(':', choice($.identifier, $.discard)))),
      optional(seq('|>', field('body', $._flow_chain))),
      optional(field('block', $.zig_block)),
      repeat(choice($.branch_arm, $.effect_arm)),
    )),

    // `*`, `work`, `input:*`, `app/counter:tick`
    tap_pattern: _ => token(/[*a-zA-Z_$][a-zA-Z0-9_$\-\/:.]*\*?/),

    // ────────────────────────── identifiers ──────────────────────────

    identifier: _ => token(IDENT),
    // Dotted/wildcard names (`print.ln`, `log.*`) appear only where a plain
    // identifier cannot: after `tor`/`proc`, and after the `:` of a qualified
    // name. No precedence — string-literal keywords must win every tie.
    event_name: _ => token(EVENT_NAME),
    module_path: _ => token(prec(3, MODULE_PATH)),

    // `#accept_loop` marks a re-entry point.
    label_definition: _ => token(seq('#', IDENT)),
    // `@accept_loop(…)` jumps back to one.
    label_reference: $ => seq(
      field('name', token(seq('@', IDENT))),
      optional($.argument_list),
    ),
  },
});

function commaSep(rule) {
  return optional(sep(rule, ','));
}

function sep(rule, separator) {
  return seq(rule, repeat(seq(separator, rule)));
}
