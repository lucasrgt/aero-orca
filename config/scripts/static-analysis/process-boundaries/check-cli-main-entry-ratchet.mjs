#!/usr/bin/env node
// The CLI is tsc-emitted file by file, then electron-vite replaces out/main with only the entries in
// config/build-plugins/cli-main-entry-names.ts. A runtime import from src/cli (or src/shared, also
// emitted for the CLI) into src/main that is not listed there loads fine in tests and dev, then fails
// the packaged build with "missing runtime import" in verify-skills-cli-runtime. Fail it here instead.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'

const ROOT = path.join(import.meta.dirname, '../../..', '..')
const ENTRY_NAMES_FILE = 'config/build-plugins/cli-main-entry-names.ts'
// tsconfig.cli.json roots; src/main files only ever enter the CLI through imports from these.
const CLI_ROOTS = ['src/cli', 'src/shared']
// Mirrors the exclusions of config/tsconfig.build.cli.json (and tsconfig.cli.json): only these never
// reach the packaged CLI. Broader "test-only" path heuristics would skip shipped helpers such as
// src/cli/plugins/authoring/plugin-test-runner.ts.
const NOT_SHIPPED_DIRECTORIES = new Set(['bot-automation-eval', 'bot-orchestration-eval'])
// Unit-test-only fixtures excluded from config/tsconfig.build.cli.json by exact directory.
const NOT_SHIPPED_PATH_PREFIXES = ['src/cli/runtime/serve/updates/testing/']
const NOT_SHIPPED_FILE = /\.(?:test|spec)\.tsx?$/
const SOURCE_FILE = /\.(?:[cm]?[jt]s|tsx)$/
const RESOLVE_SUFFIXES = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '/index.ts',
  '/index.tsx',
  '/index.mts',
  '/index.cts',
  '/index.js'
]

export function readCliMainEntryNames(root = ROOT) {
  const source = ts.createSourceFile(
    ENTRY_NAMES_FILE,
    readFileSync(path.join(root, ENTRY_NAMES_FILE), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const unwrap = (node) =>
    node && (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      ? unwrap(node.expression)
      : node
  const list = unwrap(
    source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find(
        (declaration) =>
          ts.isIdentifier(declaration.name) && declaration.name.text === 'CLI_MAIN_ENTRY_NAMES'
      )?.initializer
  )
  if (!list || !ts.isArrayLiteralExpression(list) || !list.elements.every(ts.isStringLiteral)) {
    throw new Error(
      `[cli-main-entry-ratchet] ${ENTRY_NAMES_FILE} must declare CLI_MAIN_ENTRY_NAMES as a literal array of strings.`
    )
  }
  return new Set(list.elements.map((element) => element.text))
}

function collectCliSources(root) {
  const files = []
  const walk = (directory) => {
    for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const relative = `${directory}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !NOT_SHIPPED_DIRECTORIES.has(entry.name)) {
          walk(relative)
        }
      } else if (
        entry.isFile() &&
        !NOT_SHIPPED_PATH_PREFIXES.some((prefix) => relative.startsWith(prefix)) &&
        SOURCE_FILE.test(entry.name) &&
        !entry.name.endsWith('.d.ts') &&
        !NOT_SHIPPED_FILE.test(entry.name)
      ) {
        files.push(relative)
      }
    }
  }
  for (const rootDirectory of CLI_ROOTS) {
    if (!existsSync(path.join(root, rootDirectory))) {
      throw new Error(`[cli-main-entry-ratchet] ${rootDirectory} is missing; update CLI_ROOTS.`)
    }
    walk(rootDirectory)
  }
  return files.sort()
}

function isInsideTypeNode(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isExpressionWithTypeArguments(current)) {
      // Types only under `implements` or an interface `extends`; a class `extends` and an instantiation
      // expression such as `f<T>` evaluate the expression.
      const heritage = current.parent
      return (
        ts.isHeritageClause(heritage) &&
        (heritage.token === ts.SyntaxKind.ImplementsKeyword ||
          ts.isInterfaceDeclaration(heritage.parent))
      )
    }
    if (ts.isTypeNode(current)) {
      return true
    }
    if (ts.isStatement(current)) {
      return false
    }
  }
  return false
}

// TypeScript drops an import whose bindings are only read in type positions, so it never reaches out/cli.
function valueNamesUsed(sourceFile, importDeclarations) {
  const used = new Set()
  const skipped = new Set(importDeclarations)
  const visit = (node) => {
    if (skipped.has(node)) {
      return
    }
    if (ts.isIdentifier(node) && !isInsideTypeNode(node)) {
      used.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return used
}

/** Relative runtime specifiers (value imports, re-exports, require, dynamic import) of one source file. */
export function runtimeRelativeSpecifiers(source, fileName = 'module.ts') {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const importDeclarations = sourceFile.statements.filter(ts.isImportDeclaration)
  const used = valueNamesUsed(sourceFile, importDeclarations)
  const specifiers = new Set()
  const add = (node) => {
    if (node && ts.isStringLiteralLike(node) && node.text.startsWith('.')) {
      specifiers.add(node.text)
    }
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      if (!clause) {
        add(node.moduleSpecifier)
      } else if (!clause.isTypeOnly) {
        const bindings = clause.namedBindings
        const names = [
          clause.name,
          ...(bindings && ts.isNamespaceImport(bindings) ? [bindings.name] : []),
          ...(bindings && ts.isNamedImports(bindings)
            ? bindings.elements.filter((element) => !element.isTypeOnly).map((e) => e.name)
            : [])
        ].filter(Boolean)
        if (names.some((name) => used.has(name.text))) {
          add(node.moduleSpecifier)
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      const onlyTypes =
        node.isTypeOnly ||
        (node.exportClause &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.every((element) => element.isTypeOnly))
      if (!onlyTypes) {
        add(node.moduleSpecifier)
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (
        !node.isTypeOnly &&
        ts.isExternalModuleReference(node.moduleReference) &&
        used.has(node.name.text)
      ) {
        add(node.moduleReference.expression)
      }
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const callee = node.expression
      if (
        (ts.isIdentifier(callee) && callee.text === 'require') ||
        callee.kind === ts.SyntaxKind.ImportKeyword
      ) {
        add(node.arguments[0])
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return [...specifiers].sort()
}

function resolveSourceModule(root, importer, specifier) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
  const stripped = base.replace(/\.(?:[cm]?js)$/, '')
  for (const candidate of [base, ...RESOLVE_SUFFIXES.map((suffix) => `${stripped}${suffix}`)]) {
    if (SOURCE_FILE.test(candidate) && existsSync(path.join(root, candidate))) {
      return candidate
    }
  }
  return null
}

/** Every src/cli or src/shared runtime import of a src/main module that is not a CLI main entry. */
export function findUnlistedCliMainImports(root = ROOT) {
  const entries = readCliMainEntryNames(root)
  const missing = new Map()
  for (const file of collectCliSources(root)) {
    const source = readFileSync(path.join(root, file), 'utf8')
    for (const specifier of runtimeRelativeSpecifiers(source, file)) {
      const resolved = resolveSourceModule(root, file, specifier)
      if (!resolved?.startsWith('src/main/')) {
        continue
      }
      const name = resolved.slice('src/main/'.length).replace(/\.[cm]?[jt]sx?$/, '')
      if (!entries.has(name)) {
        missing.set(name, [...(missing.get(name) ?? []), file])
      }
    }
  }
  return [...missing]
    .map(([name, importers]) => ({ name, importers }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
}

function main() {
  const missing = findUnlistedCliMainImports(ROOT)
  if (missing.length > 0) {
    const lines = missing.map(
      ({ name, importers }) => `  '${name}'  (imported by ${importers.join(', ')})`
    )
    console.error(
      `[cli-main-entry-ratchet] ${missing.length} src/main module(s) are imported at runtime by the CLI but are not in CLI_MAIN_ENTRY_NAMES (${ENTRY_NAMES_FILE}).\n` +
        `The packaged CLI would fail with "missing runtime import"; add each name there and cover it in asarUnpack (config/electron-builder.config.cjs):\n${lines.join('\n')}`
    )
    process.exit(1)
  }
  console.log('[cli-main-entry-ratchet] ok — every CLI runtime import of src/main is a main entry.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
