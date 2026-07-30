# tree-sitter-koru

A [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for
[Koru](https://korulang.org).

This is the first real grammar Koru has had. korulang.org highlights Koru by
telling Shiki it is Zig; the VS Code extension matches it with regexes. Zed will
not load a language without a Tree-sitter grammar at all, which is what prompted
this one.

## What it is for

**Highlighting and outlining — not validation.** `koruc` is the only authority on
what a legal Koru program is. This grammar accepts things `koruc` refuses, and
that is deliberate: a highlighter that rejects input paints the rest of the file
wrong, which is worse than being permissive.

Two departures from `koruc`'s parser, both documented at the top of `grammar.js`:

- **Branch arms are flat.** Koru nests continuations by indentation. This grammar
  collects every arm of a flow into one list. Nesting changes the tree shape and
  nothing about the colours; a faithful version costs an external scanner
  tracking an indent stack.
- **Type positions are liberal.** Koru signatures carry raw Zig types
  (`[][:0]u8`, `[]const i32`), so the type rule accepts roughly "anything that is
  not a delimiter" instead of a real type grammar.

Raw Zig — `~proc name|zig { … }` bodies and top-level `.kz` declarations — is
captured by an external scanner as an opaque balanced-brace region and handed to
`tree-sitter-zig` via `queries/injections.scm`. Literate annotation blocks
(prose-in-AST) get markdown injected the same way.

## Coverage

```
$ ./scripts/corpus-check.sh
corpus:   /Users/larsde/src/koru
clean:    1203 / 1539  (78.2%)
failed:   336
excluded: 223 MUST_ERROR tests (illegal by construction)
```

The number that matters is **clean files** — zero `ERROR` and zero `MISSING`
nodes. A partial parse is not a partial win: the file is painted wrong from the
first bad node onward.

`MUST_ERROR` tests are excluded. Those hold programs `koruc` is *required* to
refuse, so their inputs are frequently not well-formed Koru at all — counting a
parse failure there as a grammar gap would flatter the number.

Run `./scripts/corpus-check.sh --failures` for the list of files that still fail.
Set `KORU_ROOT` if the koru repo is not at `~/src/koru`.

## What Koru looks like

The grammar knows about, among others:

| Construct | Example |
|---|---|
| Event declaration | `~pub tor create { name: string } -> *Resource<allocated!>` |
| Branches | `\| positive i32`, `\| error { conn: u32, msg: string }` |
| Effect branches | `! pong string`, `! ?ask i64 -> i64` |
| Panic branches | `\| ?!oom usize` |
| Flows | `~check(value: 42) \| positive p \|> handle(n: p)` |
| Subflows | `greet -> "Hello, " ++ name`, `run = step() \| ok => done` |
| Guards | `\| found { name, age } when age > 40 \|> …` |
| Pattern branches | `` \| `cats\|trees` _ \|> … `` |
| Phantom states | `*Data<M'_>`, `string<app/lib/store:!secret>` |
| Labels | `#accept_loop …`, `@accept_loop(c.server)` |
| Templates | `std/io:print.blk { Hello, {{ name:s }}! }` |
| Literate annotations | `~[` markdown, `- derive(parser)`, `]` |
| Stores | `std/store:new(counter) { clicks: 0[i64] }` |
| Kernels | `std/kernel:self\|mlir[gpu] { k.mass *= 2.0 }` |

## Development

```bash
npm install -g tree-sitter-cli   # or: cargo install tree-sitter-cli
tree-sitter generate
./scripts/corpus-check.sh
tree-sitter highlight path/to/file.k
```

`src/parser.c` and friends are committed — Zed builds the grammar from the
repository without running `tree-sitter generate`.

## Licence

MIT.
