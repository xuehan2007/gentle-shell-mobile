import ts from 'typescript';

/* eslint-disable @typescript-eslint/no-require-imports -- Node built-ins, loaded only by this test */
const fs = require('fs') as { readdirSync(dir: string): string[]; statSync(p: string): { isDirectory(): boolean }; readFileSync(p: string, encoding: 'utf8'): string; existsSync(p: string): boolean };
const path = require('path') as { resolve(...parts: string[]): string; join(...parts: string[]): string; relative(from: string, to: string): string };
/* eslint-enable @typescript-eslint/no-require-imports */
declare const __dirname: string;

const ROOT = path.resolve(__dirname, '../..');

/** JSX props drawn as text (src/ui and the feature components' own props). */
const JSX_PROPS = new Set([
  'label',
  'title',
  'placeholder',
  'accessibilityLabel',
  'accessibilityHint',
  'message',
  'body',
  // Chip, Loading, StepRow parts.
  'text',
  // git Loading.
  'what',
  'unavailable',
  'purpose',
  'error',
  // settings Setting.
  'hint',
  'caption',
  'empty',
  'subtitle',
  // SettingsParts Section.
  'description',
  // OptionRow, sheets Option.
  'detail',
  // providers LinkCard.
  'note',
  'confirm',
  // BottomSheet, IslandSheet.
  'closeLabel',
  // ConversationView Ended.
  'reason',
]);

/** Fields of a value built in code that a screen draws as text. */
const TEXT_FIELDS = new Set([...JSX_PROPS].filter((p) => !p.startsWith('accessibility')).concat(['summary', 'heading']));

/** Names and machine text, shown as they are in every language. */
const MACHINE_FACING = new Set<string>([
  // Product and tool names.
  'Gentle Shell',
  'Gentle Shell Native',
  'Gentle AI',
  'Git',
  'Engram',
  'Tailscale',
  'Mermaid',
  // The theme preview's type sample.
  'Aa',
  // An address's form, the same in every language.
  'tailscale://host',
  'tailscale://',
  'tailscale://machine.tailnet.ts.net',
  // The formats a field takes, as the machine reads them.
  'HH:MM',
  'YYYY-MM-DD',
  // The answer's speed unit, as the desktop writes it.
  'tok/s',
  '·  tok/s',
  // Subscription titles, the desktop's in every language.
  'ChatGPT · Codex',
  'OpenAI · ChatGPT',
  'Anthropic · Claude',
  'Claude Code · bridge',
  'NaN Cloud',
  // The terminal key bar's key caps.
  'Esc',
  'Tab',
  'Ctrl',
]);

/** Folders (relative to src/) whose strings are not translated yet: each is still in English, on purpose named here. None is left. */
const UNTRANSLATED: readonly string[] = [];

/**
 * Strings the wider scan finds that never reach the screen, each named by its file (relative to
 * src/), its exact text and why no one sees it.
 */
const NOT_TRANSLATED_YET: readonly { file: string; text: string; why: string }[] = [
  { file: 'genui/model/review.ts', text: 'hunk  of', why: 'part of the summary a review sends the agent (machine-facing, as genui/model/* summaries are)' },
  { file: 'genui/util.ts', text: 'and  more', why: 'part of the summary a table selection sends the agent (machine-facing)' },
  { file: 'relay/bytes.ts', text: 'not base64', why: 'caught by every caller: relay/tools.ts shows its own translated message, terminal/output.ts drops the chunk' },
  { file: 'settings/auth.ts', text: 'providers must be a list', why: 'caught by ProvidersSummary, which shows its own translated note (native.settings.sign_ins_unreadable) instead' },
  { file: 'settings/auth.ts', text: 'a provider needs an id', why: 'caught by ProvidersSummary, which shows its own translated note instead' },
  { file: 'settings/auth.ts', text: 'provider  has a type and source only when configured', why: 'caught by ProvidersSummary, which shows its own translated note instead' },
  { file: 'settings/jsonSafety.ts', text: 'not JSON at character', why: 'caught by valueSafety, which returns null instead' },
];

/**
 * Files (relative to src/) whose text is not the app's: the fake and demo
 * relays stand in for a server, so their text is the server's data (a
 * session's prompts, a provider's sign-in prompt, the server's errors), and
 * the licenses are third-party text quoted as written.
 */
const NOT_APP_TEXT: readonly string[] = [
  // The reference text Ask about puts in the composer for the agent, in English as the desktop
  // writes it.
  'genui/ask.ts',
  // The summary sentences and refusal reasons generated-UI edits send the agent, in English as the desktop core writes them.
  'genui/model/checklist.ts',
  'genui/model/diagram.ts',
  'genui/model/erd.ts',
  'genui/model/kanban.ts',
  'genui/model/sequence.ts',
  'genui/model/state.ts',
  'genui/model/table.ts',
  'genui/model/timeline.ts',
  'music/fakeMusicHost.ts',
  'relay/demo.ts',
  'relay/fakeBots.ts',
  'relay/fakeControls.ts',
  'relay/fakeConversation.ts',
  'relay/fakeEngram.ts',
  'relay/fakeFiles.ts',
  'relay/fakeGit.ts',
  'relay/fakeLogin.ts',
  'relay/fakeShell.ts',
  'relay/fakeTools.ts',
  'relay/fakeToolsSample.ts',
  'relay/fakeTransport.ts',
  'screens/licenses.generated.ts',
  // Developer-only scene check behind a hidden long press; its labels are not user copy.
  'screens/SceneCheck.tsx',
];

function walk(dir: string, out: string[]): string[] {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'testing') continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(name) && !/\.(d|test)\.tsx?$/.test(name) && !/^test[A-Z]/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** A word: two letters or more (a lone letter is a status letter such as git's "U", or a "v" before a version). */
const hasLetters = (text: string) => (text.match(/\p{L}/gu) ?? []).length >= 2;

/**
 * Text written in code reads as words when it has two words, or is one capitalized word
 * ("Cancelled"); ids, keys, protocol values and paths (`working`, `get_usage_stats`,
 * `usage.card.pending`, `src/app.ts`), addresses, command lines with flags and printf-like formats
 * do not.
 */
function readsAsWords(text: string): boolean {
  if (!hasLetters(text)) return false;
  if (/^[\p{Ll}\d_.:/@#$*-]+$/u.test(text)) return false;
  if (text.includes('://')) return false;
  if (/(^|\s)--?[A-Za-z]/.test(text) || /%[A-Za-z(]/.test(text)) return false;
  // Markup and script source (a page the WebView loads, the script it runs).
  if (/<[!/]?[a-z]/.test(text) || /[;{}]\s*$|\w\(\)/.test(text)) return false;
  return /\p{L}{2,}[^\p{L}\n]+\p{L}{2,}/u.test(text) || /^\p{Lu}\p{Ll}+/u.test(text);
}

function literalText(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('');
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression);
  if (ts.isConditionalExpression(node)) {
    const a = literalText(node.whenTrue);
    const b = literalText(node.whenFalse);
    return [a, b].filter((x) => x !== null).join(' ') || null;
  }
  return null;
}

/** `new Error(…)`, `Error(…)`, `new RelayError(…)`: the message given to an error. */
function errorMessage(node: ts.Node): ts.Expression | null {
  if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && /(^|\.)\w*Error$/.test(node.expression.getText()) && node.arguments?.length) return node.arguments[0];
  return null;
}

function findUntranslated(file: string, source: string): string[] {
  const jsx = file.endsWith('.tsx');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const report = (node: ts.Node, text: string, words = false) => {
    const trimmed = text.trim();
    if (!hasLetters(trimmed) || MACHINE_FACING.has(trimmed) || (words && !readsAsWords(trimmed))) return;
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    found.push(`${path.relative(ROOT, file)}:${line + 1} ${JSON.stringify(trimmed.slice(0, 60))}`);
  };
  /** A message written in code: reported when it reads as words. */
  const inCode = (node: ts.Expression | undefined): void => {
    // Each branch on its own: `ok ? 'succeeded': 'failed'` is two protocol values, not two words.
    if (node && ts.isParenthesizedExpression(node)) return inCode(node.expression);
    if (node && ts.isConditionalExpression(node)) return (inCode(node.whenTrue), inCode(node.whenFalse));
    const text = node ? literalText(node) : null;
    if (node && text !== null) report(node, text, true);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) report(node, node.text);
    if (ts.isJsxExpression(node) && node.expression && ts.isJsxElement(node.parent)) {
      const text = literalText(node.expression);
      if (text !== null) report(node, text);
    }
    if (ts.isJsxAttribute(node) && JSX_PROPS.has(node.name.getText(sf)) && node.initializer) {
      const init = node.initializer;
      const text = ts.isStringLiteral(init) ? init.text : ts.isJsxExpression(init) && init.expression ? literalText(init.expression) : null;
      if (text !== null) report(node, text);
    }
    if (!jsx) {
      inCode(errorMessage(node) ?? undefined);
      if (ts.isThrowStatement(node) || ts.isReturnStatement(node)) inCode(node.expression);
      if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) inCode(node.body);
      if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && TEXT_FIELDS.has(node.name.text)) inCode(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const files = walk(ROOT, []).concat(path.resolve(ROOT, '../App.tsx'));
const inUntranslated = (file: string) => UNTRANSLATED.some((dir) => path.relative(ROOT, file).startsWith(`${dir}/`)) || NOT_APP_TEXT.includes(path.relative(ROOT, file));
/** A finding names its file and line, then its text cut to 60 characters. */
const names = (finding: string, { file, text }: { file: string; text: string }) => finding.startsWith(`${file}:`) && finding.endsWith(` ${JSON.stringify(text.slice(0, 60))}`);
const notYet = (finding: string) => NOT_TRANSLATED_YET.some((entry) => names(finding, entry));
const scan = () => files.filter((f) => !inUntranslated(f)).flatMap((f) => findUntranslated(f, fs.readFileSync(f, 'utf8')));
const fixture = (name: string, lines: string[]) => findUntranslated(path.join(ROOT, name), lines.join('\n')).map((l) => l.replace(/^.*:(\d+) /, '$1 '));

describe('user-visible strings go through t', () => {
  it('finds none left in the translated folders', () => {
    expect(scan().filter((f) => !notYet(f))).toEqual([]);
  });

  it('names only folders and files that exist in its allow-lists', () => {
    expect(UNTRANSLATED.filter((dir) => !fs.existsSync(path.join(ROOT, dir)))).toEqual([]);
    expect(NOT_APP_TEXT.filter((file) => !fs.existsSync(path.join(ROOT, file)))).toEqual([]);
  });

  it('keeps only strings still found in its temporary list', () => {
    const left = scan();
    expect(NOT_TRANSLATED_YET.filter((entry) => !left.some((f) => names(f, entry)))).toEqual([]);
  });

  it('catches a literal text node, a literal label and a template title, and lets t and names through', () => {
    expect(
      fixture('x.tsx', [
        'const a = <Text>Open the door</Text>;',
        'const b = <Button label="Save" />;',
        'const c = <Section title={`Machines: ${n}`} />;',
        'const d = <Text>{t("x")}</Text>;',
        'const e = <Text>{"Gentle Shell"}</Text>;',
        'const f = <View testID="row-label" />;',
        'const g = <Text>{" · "}</Text>;',
      ]),
    ).toEqual(['1 "Open the door"', '2 "Save"', '3 "Machines:"']);
  });

  it('catches literals in every text prop of the shared and feature components', () => {
    expect(
      fixture('x.tsx', [
        'const a = <Chip text="reasoning" color={c} />;',
        'const b = <Loading what="branches" />;',
        'const c = <MachineGate needs="exec" unavailable="Git is off on this machine" icon="diff" />;',
        'const d = <FolderChoice purpose={`Pick a folder for ${name}`} />;',
        'const e = <Field error="Required" />;',
        'const f = <Setting label={t("a")} hint="Shown on the lock screen" />;',
        'const g = <Photo caption="A cat" />;',
        'const h = <TranscriptList empty="No messages yet" />;',
        'const i = <OverlayScreen subtitle="All machines" />;',
        'const j = <Section description="Where it runs" />;',
        'const k = <OptionRow detail="Opens the list" />;',
        'const l = <LinkCard note="Open it in a browser" />;',
        'const m = <ConfirmSheet confirm="Delete" />;',
        'const n = <BottomSheet closeLabel="Done" />;',
        'const o = <Ended reason="It stopped" />;',
        // Not text: values, ids, symbols and keys.
        'const p = <Tool text="⤢" error={err} what={t("native.x")} unavailable={t("y")} />;',
        'const q = <MachineGate needs="terminalSessions" icon="jobs" testID="gate" />;',
      ]),
    ).toEqual([
      '1 "reasoning"',
      '2 "branches"',
      '3 "Git is off on this machine"',
      '4 "Pick a folder for"',
      '5 "Required"',
      '6 "Shown on the lock screen"',
      '7 "A cat"',
      '8 "No messages yet"',
      '9 "All machines"',
      '10 "Where it runs"',
      '11 "Opens the list"',
      '12 "Open it in a browser"',
      '13 "Delete"',
      '14 "Done"',
      '15 "It stopped"',
    ]);
  });

  it('catches messages a .ts file throws, returns or sets on a text field', () => {
    expect(
      fixture('x.ts', [
        "throw new Error('Not connected to the machine');",
        "function a() { return 'Machine is offline'; }",
        "const b = { id: 'open', label: 'Open' };",
        "const c = () => (ok ? 'Ready' : 'Still waiting');",
        "reject(new RelayError(`Timed out after ${n} seconds`));",
        "const d = { state: 'failed', error: 'The host refused it' };",
        "throw 'Cancelled';",
      ]),
    ).toEqual(['1 "Not connected to the machine"', '2 "Machine is offline"', '3 "Open"', '4 "Ready"', '4 "Still waiting"', '5 "Timed out after  seconds"', '6 "The host refused it"', '7 "Cancelled"']);
  });

  it('lets machine-facing strings in .ts files through', () => {
    expect(
      fixture('x.ts', [
        // Protocol values, ids and keys.
        "function a(s) { if (s) return 'working'; return s === 0 ? 'succeeded' : 'needs_you'; }",
        "send({ type: 'get_usage_stats', label: 'usage.card.status.pending' });",
        "const b = { id: 'cost', title: 'native.usage.title', error: 'ECONNREFUSED' };",
        // Translated text.
        "throw new Error(t('native.relay.closed'));",
        "function c() { return t('x', { n }); }",
        // Commands, formats, paths and addresses.
        'function d() { return `git log --format=%H -n ${n}`; }',
        "const e = () => 'tailscale://host';",
        "function f() { return 'src/app.ts'; }",
        "function g() { return `${a} · ${b}`; }",
        "throw new Error('ENOENT');",
        // Strings in other places: compared, keyed, passed on.
        "if (message === 'session already open') retry();",
        "const h = { 'Content-Type': 'application/json' };",
        "const MESSAGE = 'Open the door';",
        // Markup and script source.
        "function i() { return '<!doctype html><html><body></body></html>'; }",
        "const j = () => 'window.__gn && window.__gn();true;';",
      ]),
    ).toEqual([]);
  });
});
