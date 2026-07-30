/*
 * External scanner for tree-sitter-koru.
 *
 * Two regions cannot be expressed as regular tokens:
 *
 *   zig_body      A `{ … }` block of raw Zig hanging off `~proc name|zig`, or a
 *                 top-level `.kz` declaration. Braces nest, and braces inside
 *                 Zig strings, char literals and comments must not count.
 *
 *   template_body Free text inside a `.blk` template block. Runs until the
 *                 block's closing `}` or the start of a `{{ … }}` / `{% … %}`
 *                 tag, whichever comes first.
 *
 * The scanner is stateless between tokens, so `serialize`/`deserialize` are
 * empty — everything either token needs is recoverable from the cursor.
 */

#include "tree_sitter/parser.h"

enum TokenType {
  ZIG_BODY,
  TEMPLATE_BODY,
  LITERATE_BODY,
  ERROR_SENTINEL,
};

void *tree_sitter_koru_external_scanner_create(void) { return NULL; }
void tree_sitter_koru_external_scanner_destroy(void *payload) { (void)payload; }

unsigned tree_sitter_koru_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}

void tree_sitter_koru_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

static void advance(TSLexer *lexer) { lexer->advance(lexer, false); }
static void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

/* Consume a Zig string, char literal or comment so its braces do not nest. */
static void skip_zig_atom(TSLexer *lexer) {
  if (lexer->lookahead == '"' || lexer->lookahead == '\'') {
    int32_t quote = lexer->lookahead;
    advance(lexer);
    while (lexer->lookahead != 0 && lexer->lookahead != quote) {
      if (lexer->lookahead == '\\') {
        advance(lexer);
        if (lexer->lookahead != 0) advance(lexer);
        continue;
      }
      /* An unterminated literal must not swallow the rest of the file. */
      if (lexer->lookahead == '\n') return;
      advance(lexer);
    }
    if (lexer->lookahead == quote) advance(lexer);
    return;
  }

  if (lexer->lookahead == '/') {
    advance(lexer);
    if (lexer->lookahead == '/') {
      while (lexer->lookahead != 0 && lexer->lookahead != '\n') advance(lexer);
    }
    return;
  }

  advance(lexer);
}

static bool scan_zig_body(TSLexer *lexer) {
  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' ||
         lexer->lookahead == '\n' || lexer->lookahead == '\r') {
    skip(lexer);
  }

  if (lexer->lookahead != '{') return false;
  advance(lexer);

  unsigned depth = 1;
  while (lexer->lookahead != 0) {
    if (lexer->lookahead == '{') {
      depth++;
      advance(lexer);
      continue;
    }
    if (lexer->lookahead == '}') {
      depth--;
      advance(lexer);
      if (depth == 0) {
        lexer->result_symbol = ZIG_BODY;
        lexer->mark_end(lexer);
        return true;
      }
      continue;
    }
    skip_zig_atom(lexer);
  }

  /* Ran off the end of the file with the block still open. */
  return false;
}

static bool scan_template_body(TSLexer *lexer) {
  bool consumed = false;

  while (lexer->lookahead != 0) {
    if (lexer->lookahead == '}') break;

    if (lexer->lookahead == '{') {
      /* `{{` and `{%` belong to the tag rules, not to the text. */
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '{' || lexer->lookahead == '%') {
        if (consumed) {
          lexer->result_symbol = TEMPLATE_BODY;
          return true;
        }
        return false;
      }
      /* A lone `{` is ordinary text. */
      consumed = true;
      continue;
    }

    advance(lexer);
    consumed = true;
  }

  if (!consumed) return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = TEMPLATE_BODY;
  return true;
}

/*
 * A literate annotation block — `~[` on its own line, markdown prose and
 * `- annotation` lines beneath it, closed by a `]` that starts a line:
 *
 *   ~[
 *   # Token Grammar
 *
 *   - derive(parser)
 *   ]import app/test_lib/tracer
 *
 * The trigger is the newline immediately after `[`. An inline `[a|b|c]` has a
 * non-newline there, so this returns false and the inline rule takes over.
 */
static bool scan_literate_body(TSLexer *lexer) {
  if (lexer->lookahead != '\n' && lexer->lookahead != '\r') return false;

  bool at_line_start = false;
  bool consumed = false;

  while (lexer->lookahead != 0) {
    if (at_line_start && lexer->lookahead == ']') {
      break;
    }
    at_line_start = (lexer->lookahead == '\n');
    advance(lexer);
    consumed = true;
  }

  if (!consumed) return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = LITERATE_BODY;
  return true;
}

bool tree_sitter_koru_external_scanner_scan(void *payload, TSLexer *lexer,
                                            const bool *valid_symbols) {
  (void)payload;

  /* Never produced. Its presence in the valid set means tree-sitter is in
   * error recovery, where these greedy tokens would swallow the whole file. */
  if (valid_symbols[ERROR_SENTINEL]) return false;

  if (valid_symbols[LITERATE_BODY] && scan_literate_body(lexer)) return true;
  if (valid_symbols[ZIG_BODY] && scan_zig_body(lexer)) return true;
  if (valid_symbols[TEMPLATE_BODY] && scan_template_body(lexer)) return true;

  return false;
}
