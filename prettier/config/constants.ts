/**
 * Every constant of the formatter in one place: the language's tokens, the spacing and line
 * rules, the directives and pragmas, Markdown, file kinds, options and CLI flags.
 */

import {
  OperatorType,
  TokenList,
  TokenType,
} from "../../src/lexer/token/TokenType";
import type {
  FileOptions,
  FileSelection,
  FormatOptions,
  ProjectConfig,
} from "./options";
import type { PrettierFlags } from "../cli/cli";

// ------------------------------------------------------------ tokens

/** Every operator and symbol the language knows, longest first for longest-match. */
const Punctuation: string[] = [
  ...new Set<string>([
    ...Object.values(OperatorType),
    ...Object.values(TokenList).filter(
      (symbol) => symbol !== '"' && symbol !== "'" && symbol !== "$",
    ),
  ]),
].sort((a, b) => b.length - a.length);

const LongestPunctuation = Punctuation[0]!.length;

/** The operators by their first character, longest first: one short list to try, not all. */
const PunctuationByFirst = new Map<string, string[]>();

for (const operator of Punctuation) {
  const list = PunctuationByFirst.get(operator[0]!) ?? [];

  list.push(operator);
  PunctuationByFirst.set(operator[0]!, list);
}

/** Tokens a `(` right after them could call. */
const Callable = new Set<TokenType>([
  TokenType.Identifier,
  TokenType.Keyword,
  TokenType.Reflect,
  TokenType.String,
  TokenType.InterpolatedString,
  TokenType.Int,
  TokenType.Float,
  TokenType.Bool,
  TokenType.Nil,
  TokenType.ParenthesisClose,
  TokenType.BracketClose,
  TokenType.BraceClose,
]);

// ------------------------------------------------------------ spacing and lines

const Openers = new Set(["(", "[", "{"]);

const Closers = new Set([")", "]", "}"]);

/** Binary operators: a line may start with one, or end with one, and continue the other. */
const BinaryOperators = [
  "&&",
  "||",
  "??",
  "+",
  "-",
  "*",
  "/",
  "%",
  "**",
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
  "&",
  "|",
  "^",
  "<<",
  ">>",
  ">>>",
];

/** Assignments: a line that ends with one is continued by the next. */
const Assignments = [
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "&&=",
  "||=",
  "??=",
  "&=",
  "|=",
  "^=",
  "<<=",
  ">>=",
  ">>>=",
];

/** Words after which `(` or `[` is not a call or an index, so a space separates them. */
const SpacedKeywords = new Set([
  "if",
  "for",
  "while",
  "match",
  "catch",
  "return",
  "throw",
  "case",
  "in",
  "typeof",
  "spawn",
  "wait",
  "defer",
  "else",
  "as",
  "var",
  "const",
  "readonly",
  "lazy",
  "try",
  "finally",
  "enum",
  "struct",
  "default",
]);

/** Words after which `-` and `+` begin an operand rather than continue one. */
const ExpressionKeywords = new Set([
  "return",
  "throw",
  "case",
  "in",
  "typeof",
  "else",
  "wait",
  "spawn",
  "defer",
  "var",
  "const",
  "readonly",
  "lazy",
]);

/** Symbols that are never binary operators, whatever surrounds them. */
const NotBinary = new Set([
  ...Openers,
  ...Closers,
  ",",
  ";",
  ":",
  ".",
  "...",
  "?",
  "!",
  "~",
  "++",
  "--",
]);

/** Text that must never be produced by joining two tokens without a space. */
const DangerousJoins = [...Punctuation, "//", "/*", "*/"];

/** Operators that are a prefix where an operand is expected: `-x`, `++x`. */
const Signs = new Set(["-", "+", "++", "--"]);

/** A line that starts with one of these continues the expression above it. */
const Continues = new Set([".", "?", ":", ...BinaryOperators]);

/** A line that ends with one of these is continued by the next. */
const ContinuedByNext = new Set(["?", ...Assignments, ...BinaryOperators]);

/** Words that continue the statement a `}` closed: `} else`, `} catch`, `} finally`. */
const AfterBlock = new Set(["else", "catch", "finally"]);

/** Words that go on with an expression after a `}`: `{ a: 1 } in x`. */
const AfterBrace = new Set(["in", "as", "from"]);

/** A line continued by one of these is not indented further inside `if (` and the like. */
const LogicalOperators = new Set(["&&", "||", "??"]);

/** Words after which `(` groups an expression (with those of `ExpressionKeywords`). */
const GroupingKeywords = new Set(["if", "while"]);

/** Words after which `{` opens an object or a list of names, not a block. */
const ObjectKeywords = new Set([
  "return",
  "throw",
  "in",
  "as",
  "import",
  "export",
  "var",
  "const",
  "readonly",
  "lazy",
]);

/** Words after which `{` takes an object apart into names. */
const DeclarationKeywords = new Set(["var", "const", "readonly", "lazy"]);

/** The fewest calls that make a method chain worth a line for each. */
const ChainLength = 3;

/** The most source a bracket group may hold while it is being joined. */
const HoldLimit = 16 * 1024;

// ------------------------------------------------------------ directives and pragmas

/** A directive is a whole line: `ignore` never matches the start of `ignore-next-line`. */
const Directive =
  /^[﻿  \t\f\v]*\/\/[ \t]*@mylang\/prettier-(ignore(?:-next-line|-start|-end)?)[ \t]*$/;

/** What every directive holds, quicker to look for than the pattern. */
const DirectivePrefix = "@mylang/prettier-";

/** `@format` or `@prettier` in a comment of the file's header. */
const PragmaComment = /@(?:format|prettier)\b/;

/** What `insertPragma` adds to the top of a file. */
const PragmaLine = "// @format";

/** How many header lines are looked through for the pragma. */
const HeaderLimit = 256;

// ------------------------------------------------------------ markdown

/** The info strings of the code blocks formatted as MyLang. */
const MarkdownLanguages = new Set(["ml", "mylang", "mylang2"]);

/** The info strings of the code blocks that are Markdown themselves, formatted in turn. */
const NestedMarkdownLanguages = new Set(["md", "markdown"]);

/** An opening fence: indentation, three or more ` or ~, and the info string. */
const MarkdownFence = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

/** `<!-- prettier-ignore -->` before a fence keeps the block as written. */
const MarkdownIgnore = /^\s*<!--\s*(?:@mylang\/)?prettier-ignore\s*-->\s*$/;

/** The Markdown pragma: `<!-- @format -->` or `<!-- @prettier -->` on the first non-blank line. */
const MarkdownPragmaPattern = /^\s*<!--\s*@(?:format|prettier)\s*-->\s*$/;

/** The Markdown form of the pragma `insertPragma` writes. */
const MarkdownPragma = "<!-- @format -->";

// ------------------------------------------------------------ files

/** Directories of installed code: never entered, at any depth. */
const InstalledDirectories = new Set([
  "node_modules",
  "mylang_modules",
  ".module",
  ".mylang",
  ".git",
]);

/** Extensions of Markdown files. */
const MarkdownExtensions = new Set([".md", ".markdown"]);

/** The categories of the grouped output, by extension. */
const Categories: Record<string, string> = {
  ".ml": "MyLang",
  ".md": "Markdown",
  ".markdown": "Markdown",
  ".js": "JavaScript",
  ".cjs": "JavaScript",
  ".mjs": "JavaScript",
  ".jsx": "JavaScript",
  ".ts": "TypeScript",
  ".cts": "TypeScript",
  ".mts": "TypeScript",
  ".tsx": "TypeScript",
  ".json": "JSON",
  ".jsonc": "JSON",
  ".json5": "JSON",
  ".css": "CSS",
  ".scss": "CSS",
  ".less": "CSS",
  ".html": "HTML",
  ".htm": "HTML",
  ".vue": "Vue",
  ".yml": "YAML",
  ".yaml": "YAML",
  ".graphql": "GraphQL",
  ".gql": "GraphQL",
  ".hbs": "Handlebars",
  ".handlebars": "Handlebars",
};

// ------------------------------------------------------------ options

/** The options of a `.ml` file when nothing sets them. */
const DefaultOptions: FormatOptions = {
  indent: 2,
  useTabs: false,
  printWidth: 100,
  quote: "double",
  bracketSpacing: true,
  maxBlankLines: 1,
  endOfLine: "lf",
  finalNewline: true,
  wrap: "auto",
  requirePragma: false,
  insertPragma: false,
};

const DefaultFileOptions: FileOptions = {
  ...DefaultOptions,
  external: true,
  markdown: true,
};

/** The files a run looks at when `mylang.json` names none. */
const DefaultSelection: FileSelection = {
  include: ["**/*.ml"],
  ignore: [
    "node_modules/**",
    "mylang_modules/**",
    ".module/**",
    ".mylang/**",
    "dist/**",
    ".git/**",
    "package-lock.json",
    "mylang.lock",
  ],
  gitignore: true,
  cache: false,
};

/** What `mylang init` writes into `mylang.json`. */
const DefaultProjectConfig: ProjectConfig = {
  ...DefaultFileOptions,
  ...DefaultSelection,
  overrides: [],
  output: "list",
};

/** The most threads a run starts by itself: past this, loading Prettier in each costs more. */
const MaxThreads = 4;

/** How many files are worth a thread of their own. */
const ThreadCost = 12;

/** What a `.ml` file counts for among them: there is no Prettier in the way. */
const MyLangCost = 0.05;

/** How many files are read at once to look them up in the cache. */
const OpenFiles = 32;

/** Where `--cache` keeps what it knows, in the project: `mylang cache clear` deletes it. */
const CacheFile = ".mylang/cache/prettier.json";

/** The folders of the formatter whose code decides how a file is formatted. */
const FormatterFolders = ["core", "documents", "config"];

/** A file up to this size is read whole: a stream would hold as much of it in one piece. */
const SmallFile = 64 * 1024;

/** The flags that set a file option, named as the option is. */
const OptionFlags = [
  "indent",
  "useTabs",
  "printWidth",
  "quote",
  "bracketSpacing",
  "maxBlankLines",
  "endOfLine",
  "finalNewline",
  "wrap",
  "requirePragma",
  "insertPragma",
  "external",
  "markdown",
] as const satisfies readonly (keyof PrettierFlags & keyof FileOptions)[];

export {
  Punctuation,
  LongestPunctuation,
  PunctuationByFirst,
  Callable,
  Openers,
  Closers,
  BinaryOperators,
  Assignments,
  SpacedKeywords,
  ExpressionKeywords,
  NotBinary,
  DangerousJoins,
  Signs,
  Continues,
  ContinuedByNext,
  AfterBlock,
  AfterBrace,
  LogicalOperators,
  GroupingKeywords,
  ObjectKeywords,
  DeclarationKeywords,
  ChainLength,
  HoldLimit,
  Directive,
  DirectivePrefix,
  PragmaComment,
  PragmaLine,
  HeaderLimit,
  MaxThreads,
  ThreadCost,
  MyLangCost,
  SmallFile,
  OpenFiles,
  CacheFile,
  FormatterFolders,
  MarkdownLanguages,
  NestedMarkdownLanguages,
  MarkdownFence,
  MarkdownIgnore,
  MarkdownPragmaPattern,
  MarkdownPragma,
  InstalledDirectories,
  MarkdownExtensions,
  Categories,
  DefaultOptions,
  DefaultFileOptions,
  DefaultSelection,
  DefaultProjectConfig,
  OptionFlags,
};
