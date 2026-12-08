// Build a narrowly scoped patch without evaluating any vendor or build code.
import { Script } from 'node:vm';
import ts from 'typescript';

const MARKER = '/* custgrav-runtime: vendor-runtime-v2 */';
const LOCAL_URL = '__custgravProxyUrl';

function unsupported(file, reason) {
  const error = new Error(
    `UNSUPPORTED_RUNTIME: ${file}: ${reason}. No application files changed. ` +
      'If an older patch replaced the runtime without a verified original backup, reinstall a clean vendor build.',
  );
  error.code = 'UNSUPPORTED_RUNTIME';
  throw error;
}

function parse(file, bytes, allowMarker = false) {
  const source = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  if (!allowMarker && source.includes(MARKER)) {
    unsupported(file, 'already patched; use the verified original archive for this version');
  }
  try {
    new Script(source, { filename: file });
  } catch (error) {
    unsupported(file, `invalid JavaScript (${error.message})`);
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (!allowMarker && file.startsWith('dist/')) {
    for (const call of matching(tree, ts.isCallExpression)) {
      const target = call.expression;
      if (
        ts.isIdentifier(target) &&
        target.text === 'require' &&
        call.arguments[0] &&
        ts.isStringLiteral(call.arguments[0]) &&
        /^\.\/(?:proxy(?:\.js)?$|custgrav\/|modelPatch\/)/.test(call.arguments[0].text)
      ) {
        unsupported(file, 'found an existing model proxy patch instead of a clean vendor runtime');
      }
      const method = ts.isPropertyAccessExpression(target)
        ? target.name.text
        : ts.isElementAccessExpression(target) && ts.isStringLiteral(target.argumentExpression)
          ? target.argumentExpression.text
          : '';
      if (method === 'onBeforeRequest') {
        unsupported(file, 'an existing onBeforeRequest listener would conflict with the model proxy interceptor');
      }
    }
  }
  return { source, tree };
}

function readInput(readFile, filename) {
  let bytes;
  try {
    bytes = readFile(filename);
  } catch (error) {
    unsupported(filename, `cannot read required runtime file (${error?.message || String(error)})`);
  }
  if (!Buffer.isBuffer(bytes) && typeof bytes !== 'string') {
    unsupported(filename, 'required runtime file did not return Buffer or string contents');
  }
  return bytes;
}

function matching(root, predicate) {
  const nodes = [];
  function visit(node) {
    if (predicate(node)) nodes.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return nodes;
}

function one(file, nodes, label) {
  if (nodes.length !== 1) unsupported(file, `expected exactly one ${label}, found ${nodes.length}`);
  return nodes[0];
}

function applyEdits(file, source, edits) {
  for (const { start, end = start, text } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + text + source.slice(end);
  }
  parse(file, source, true);
  return Buffer.from(source);
}

function patchMain(bytes, userDataDir) {
  const file = 'dist/main.js';
  const { source, tree } = parse(file, bytes);
  const ready = one(
    file,
    matching(
      tree,
      (node) =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'whenReady',
    ),
    'app.whenReady() startup hook',
  );
  const receiver = ready.expression.expression;
  if (ready.arguments.length || !ts.isPropertyAccessExpression(receiver) || receiver.name.text !== 'app') {
    unsupported(file, 'unrecognized app.whenReady() receiver');
  }
  let statement = ready;
  while (statement.parent && !ts.isSourceFile(statement.parent)) statement = statement.parent;
  if (!ts.isExpressionStatement(statement)) unsupported(file, 'startup hook must be a top-level expression');
  // Do not inject into a callback/function declaration merely containing whenReady().
  for (let node = ready.parent; node !== statement; node = node.parent) {
    if (ts.isFunctionLike(node)) unsupported(file, 'startup hook is nested inside a function');
  }
  // Separate profile (and single-instance lock) for a macOS clone. It must run before the vendor module starts,
  // and a prepended directive keeps the file's own "use strict" in effect.
  const profileEdit = userDataDir
    ? [
        {
          start: 0,
          text: `"use strict";\n{ const profile = ${JSON.stringify(userDataDir)}; require('node:fs').mkdirSync(profile, { recursive: true, mode: 0o700 }); require('electron').app.setPath('userData', profile); }\n`,
        },
      ]
    : [];
  return applyEdits(file, source, [
    ...profileEdit,
    {
      start: statement.getStart(tree),
      text: `${MARKER}\nrequire('./custgrav/host/desktop-hook').install(() => require('./languageServer').getLsPort());\n`,
    },
  ]);
}

// Newer desktop builds share base flags with other launchers. Inspect that
// module without evaluating it, then override only this launcher's local args.
function validateSharedLsArgs(readVendorFile, serverTree, spread) {
  const file = 'dist/languageServer.js';
  const call = spread.expression;
  const callee = ts.isCallExpression(call) && call.expression;
  const pair = callee && ts.isParenthesizedExpression(callee) && callee.expression;
  const target = pair && ts.isBinaryExpression(pair) && pair.right;
  if (
    !pair ||
    !ts.isBinaryExpression(pair) ||
    pair.operatorToken.kind !== ts.SyntaxKind.CommaToken ||
    !ts.isNumericLiteral(pair.left) ||
    pair.left.text !== '0' ||
    !target ||
    !ts.isPropertyAccessExpression(target) ||
    target.name.text !== 'baseLsArgs' ||
    !ts.isIdentifier(target.expression) ||
    call.arguments.length !== 1 ||
    !ts.isObjectLiteralExpression(call.arguments[0])
  )
    unsupported(file, 'spread must call the imported baseLsArgs helper');
  const binding = one(
    file,
    matching(
      serverTree,
      (node) =>
        ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === target.expression.text,
    ),
    'lsDefaults import',
  );
  const imported = binding.initializer;
  if (
    !imported ||
    !ts.isCallExpression(imported) ||
    !ts.isIdentifier(imported.expression) ||
    imported.expression.text !== 'require' ||
    imported.arguments.length !== 1 ||
    !ts.isStringLiteral(imported.arguments[0]) ||
    imported.arguments[0].text !== './lsDefaults' ||
    binding.parent.parent.parent !== serverTree
  )
    unsupported(file, 'baseLsArgs must come from a top-level require of ./lsDefaults');

  const defaultsFile = 'dist/lsDefaults.js';
  const { tree } = parse(defaultsFile, readInput(readVendorFile, defaultsFile));
  const helper = one(
    defaultsFile,
    matching(tree, (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'baseLsArgs'),
    'baseLsArgs function',
  );
  const exportedProperty = (node, name) =>
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'exports' &&
    node.name.text === name;
  const assignments = (name) =>
    matching(
      tree,
      (node) =>
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        exportedProperty(node.left, name),
    );
  const exportedHelper = one(defaultsFile, assignments('baseLsArgs'), 'baseLsArgs export');
  if (
    !ts.isIdentifier(exportedHelper.right) ||
    exportedHelper.right.text !== 'baseLsArgs' ||
    !ts.isExpressionStatement(exportedHelper.parent) ||
    exportedHelper.parent.parent !== tree
  )
    unsupported(defaultsFile, 'baseLsArgs must export the inspected helper');
  if (
    helper.parent !== tree ||
    !helper.body ||
    helper.asteriskToken ||
    helper.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ||
    helper.parameters.length !== 1 ||
    !ts.isIdentifier(helper.parameters[0].name) ||
    helper.parameters[0].initializer ||
    helper.parameters[0].dotDotDotToken ||
    helper.body.statements.length !== 1 ||
    !ts.isReturnStatement(helper.body.statements[0]) ||
    !helper.body.statements[0].expression ||
    !ts.isArrayLiteralExpression(helper.body.statements[0].expression)
  )
    unsupported(defaultsFile, 'baseLsArgs must return a literal args array');
  const elements = helper.body.statements[0].expression.elements;
  const opts = helper.parameters[0].name.text;
  // The only spread in the inspected helper is its optional legacy CSRF flag.
  for (const element of elements.filter(ts.isSpreadElement)) {
    const value = element.expression;
    const conditional = ts.isParenthesizedExpression(value) && value.expression;
    const property = (node) =>
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === opts &&
      node.name.text === 'csrfToken';
    if (
      !conditional ||
      !ts.isConditionalExpression(conditional) ||
      !ts.isBinaryExpression(conditional.condition) ||
      !property(conditional.condition.left) ||
      conditional.condition.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      !ts.isIdentifier(conditional.condition.right) ||
      conditional.condition.right.text !== 'undefined' ||
      !ts.isArrayLiteralExpression(conditional.whenTrue) ||
      conditional.whenTrue.elements.length !== 2 ||
      !ts.isStringLiteral(conditional.whenTrue.elements[0]) ||
      conditional.whenTrue.elements[0].text !== '--csrf_token' ||
      !property(conditional.whenTrue.elements[1]) ||
      !ts.isArrayLiteralExpression(conditional.whenFalse) ||
      conditional.whenFalse.elements.length
    )
      unsupported(defaultsFile, 'unrecognized spread in baseLsArgs');
  }
  for (const [flag, constant] of [
    ['--api_server_url', 'LS_API_SERVER_URL'],
    ['--cloud_code_endpoint', 'LS_CLOUD_CODE_ENDPOINT'],
  ]) {
    const entry = one(
      defaultsFile,
      matching(helper, (node) => ts.isStringLiteral(node) && node.text === flag),
      flag,
    );
    const value = elements[elements.indexOf(entry) + 1];
    if (
      !elements.includes(entry) ||
      !value ||
      !ts.isPropertyAccessExpression(value) ||
      !ts.isIdentifier(value.expression) ||
      value.expression.text !== 'exports' ||
      value.name.text !== constant
    )
      unsupported(defaultsFile, `${flag} must use its exported vendor endpoint`);
    const assignment = one(
      defaultsFile,
      assignments(constant).filter((node) => ts.isStringLiteral(node.right)),
      `${constant} literal assignment`,
    );
    if (
      !assignment.right.text.startsWith('https://') ||
      !ts.isExpressionStatement(assignment.parent) ||
      assignment.parent.parent !== tree
    )
      unsupported(defaultsFile, `${constant} must have a top-level literal HTTPS vendor endpoint`);
    for (const write of assignments(constant).filter((node) => node !== assignment)) {
      // TypeScript also emits a chained exports initialization to void 0.
      let value = write.right;
      while (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken)
        value = value.right;
      if (
        !ts.isVoidExpression(value) ||
        !ts.isNumericLiteral(value.expression) ||
        value.expression.text !== '0' ||
        write.getStart(tree) > assignment.getStart(tree)
      )
        unsupported(defaultsFile, `${constant} has an unrecognized reassignment`);
    }
  }
  if (matching(helper, (node) => ts.isStringLiteral(node) && node.text === '--inference_api_server_url').length)
    unsupported(defaultsFile, 'inference endpoint in baseLsArgs is not a recognized layout');
}

function isEnvVariableBinding(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'env') {
    return true;
  }
  if (!ts.isBindingElement(node) || !ts.isIdentifier(node.name) || node.name.text !== 'env') {
    return false;
  }
  let current = node.parent;
  while (
    current &&
    (ts.isObjectBindingPattern(current) || ts.isArrayBindingPattern(current) || ts.isBindingElement(current))
  ) {
    current = current.parent;
  }
  return Boolean(current && ts.isVariableDeclaration(current));
}

function planLanguageServerEnvEdit(file, fn, executor) {
  const hasAicodeRef = matching(
    fn.body,
    (node) =>
      resolveStaticString(node) === 'AICODE_ENDPOINT_URL' ||
      (ts.isIdentifier(node) && node.text === 'AICODE_ENDPOINT_URL'),
  ).length;
  if (hasAicodeRef) {
    unsupported(file, 'AICODE_ENDPOINT_URL is already referenced in startLanguageServer');
  }
  const envDecls = matching(fn.body, isEnvVariableBinding);
  if (envDecls.length === 0) return null;
  if (envDecls.length > 1) {
    unsupported(file, `expected at most one language-server env declaration, found ${envDecls.length}`);
  }
  const envDecl = envDecls[0];
  if (
    !ts.isVariableDeclaration(envDecl) ||
    !envDecl.initializer ||
    !ts.isObjectLiteralExpression(envDecl.initializer) ||
    !ts.isVariableDeclarationList(envDecl.parent) ||
    (envDecl.parent.flags & ts.NodeFlags.Const) === 0 ||
    envDecl.parent.declarations.length !== 1 ||
    !ts.isVariableStatement(envDecl.parent.parent) ||
    envDecl.parent.parent.parent !== executor.body
  ) {
    unsupported(
      file,
      'language-server env must be a standalone const object literal declared directly in the returned startup Promise',
    );
  }
  return {
    start: envDecl.parent.parent.end,
    text:
      `\n        if (${LOCAL_URL} && (!Object.hasOwn(env, 'AICODE_ENDPOINT_URL') || typeof env['AICODE_ENDPOINT_URL'] !== 'string' || !env['AICODE_ENDPOINT_URL'].trim())) {\n` +
      `            env['AICODE_ENDPOINT_URL'] = ${LOCAL_URL}.replace('://localhost:', '://127.0.0.1:');\n` +
      `        }`,
  };
}

function patchLanguageServer(bytes, readVendorFile) {
  const file = 'dist/languageServer.js';
  const { source, tree } = parse(file, bytes);
  const fn = one(
    file,
    matching(tree, (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'startLanguageServer'),
    'startLanguageServer function',
  );
  if (
    fn.parent !== tree ||
    !fn.body ||
    fn.asteriskToken ||
    fn.parameters.length !== 3 ||
    fn.parameters.some((parameter) => !ts.isIdentifier(parameter.name))
  ) {
    unsupported(file, 'unrecognized startLanguageServer signature');
  }
  const options = fn.parameters[2];
  const hasOptions =
    options.name.text === 'options' &&
    options.initializer &&
    ts.isObjectLiteralExpression(options.initializer) &&
    options.initializer.properties.length === 0;
  const legacyHeadless = options.name.text === 'headless' && !options.initializer;
  if (!hasOptions && !legacyHeadless) unsupported(file, 'expected options = {} or legacy headless parameter');
  if (matching(tree, (node) => ts.isIdentifier(node) && node.text === LOCAL_URL).length) {
    unsupported(file, `reserved identifier ${LOCAL_URL} already exists`);
  }
  const args = one(
    file,
    matching(
      fn.body,
      (node) => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'args',
    ),
    'language-server args declaration',
  );
  if (
    !args.initializer ||
    !ts.isArrayLiteralExpression(args.initializer) ||
    !ts.isVariableDeclarationList(args.parent) ||
    !ts.isVariableStatement(args.parent.parent)
  ) {
    unsupported(file, 'language-server args must be a literal array in a variable statement');
  }
  const returned = one(file, fn.body.statements.filter(ts.isReturnStatement), 'returned startup Promise');
  const promise = returned.expression;
  const executor = promise && ts.isNewExpression(promise) && promise.arguments?.[0];
  if (
    !promise ||
    !ts.isNewExpression(promise) ||
    !ts.isIdentifier(promise.expression) ||
    promise.expression.text !== 'Promise' ||
    promise.arguments?.length !== 1 ||
    !executor ||
    !(ts.isArrowFunction(executor) || ts.isFunctionExpression(executor)) ||
    args.parent.parent.parent !== executor.body
  ) {
    unsupported(file, 'args must be declared directly in the returned startup Promise');
  }
  const elements = args.initializer.elements;
  const spreads = elements.filter(ts.isSpreadElement);
  if (spreads.length) {
    if (spreads.length !== 1 || elements[0] !== spreads[0] || !hasOptions)
      unsupported(file, 'spread arguments are not a recognized startup layout');
    validateSharedLsArgs(readVendorFile, tree, spreads[0]);
    for (const flag of ['--api_server_url', '--cloud_code_endpoint', '--inference_api_server_url']) {
      if (matching(fn.body, (node) => ts.isStringLiteral(node) && node.text === flag).length)
        unsupported(file, `${flag} must not override the shared base args`);
    }
  }
  const edits = [];
  for (const flag of spreads.length ? [] : ['--api_server_url', '--cloud_code_endpoint']) {
    const entry = one(
      file,
      matching(fn.body, (node) => ts.isStringLiteral(node) && node.text === flag),
      flag,
    );
    if (!elements.includes(entry)) unsupported(file, `${flag} must occur in the startup args array`);
    const value = elements[elements.indexOf(entry) + 1];
    if (!value || !ts.isStringLiteral(value) || !value.text.startsWith('https://')) {
      unsupported(file, `${flag} must have a literal HTTPS vendor endpoint`);
    }
    edits.push({ start: value.getStart(tree), end: value.end, text: `(${LOCAL_URL} || ${value.getText(tree)})` });
  }
  const inference = matching(fn.body, (node) => ts.isStringLiteral(node) && node.text === '--inference_api_server_url');
  if (inference.length) {
    const entry = one(file, inference, '--inference_api_server_url');
    if (!elements.includes(entry)) unsupported(file, '--inference_api_server_url must occur in the startup args array');
    const value = elements[elements.indexOf(entry) + 1];
    if (!value || !ts.isStringLiteral(value) || !value.text.startsWith('https://')) {
      unsupported(file, '--inference_api_server_url must have a literal HTTPS vendor endpoint');
    }
    edits.push({ start: value.getStart(tree), end: value.end, text: `(${LOCAL_URL} || ${value.getText(tree)})` });
  } else {
    edits.push({
      start: args.parent.parent.end,
      text: spreads.length
        ? `\n        if (${LOCAL_URL}) {\n` +
          `            for (const flag of ['--api_server_url', '--cloud_code_endpoint']) {\n` +
          `                args[args.indexOf(flag) + 1] = ${LOCAL_URL};\n` +
          `            }\n` +
          `            args.push('--inference_api_server_url', ${LOCAL_URL});\n        }`
        : `\n        if (${LOCAL_URL}) args.push('--inference_api_server_url', ${LOCAL_URL});`,
    });
  }
  const envEdit = planLanguageServerEnvEdit(file, fn, executor);
  if (envEdit) edits.push(envEdit);
  if (!fn.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) {
    edits.push({ start: fn.getStart(tree), text: 'async ' });
  }
  edits.push({
    start: fn.body.getStart(tree) + 1,
    text:
      `\n    ${MARKER}\n    const ${LOCAL_URL} = ${hasOptions ? 'options.wsl ? undefined : ' : ''}` +
      `'http://localhost:' + await require('./custgrav/engine/server').startProxy();\n`,
  });
  return applyEdits(file, source, edits);
}

const PRIVILEGED_SANDBOX_ROOTS = new Set([
  'globalThis',
  'window',
  'self',
  'global',
  'module',
  'exports',
  'process',
  'contextBridge',
  'electron',
  '__electron',
]);

function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function resolveStaticString(node, constStrings) {
  const expr = unwrapExpression(node);
  if (!expr) return undefined;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  if (ts.isIdentifier(expr) && constStrings?.has(expr.text)) return constStrings.get(expr.text);
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveStaticString(expr.left, constStrings);
    const right = resolveStaticString(expr.right, constStrings);
    if (left !== undefined && right !== undefined) return left + right;
  }
  return undefined;
}

function isStaticKeyExpression(node) {
  const expr = unwrapExpression(node);
  if (!expr) return false;
  return ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr) || ts.isNumericLiteral(expr);
}

function isPrivilegedReceiver(node, privilegedAliases) {
  const expr = unwrapExpression(node);
  if (!expr) return false;
  if (ts.isIdentifier(expr)) {
    return PRIVILEGED_SANDBOX_ROOTS.has(expr.text) || privilegedAliases.has(expr.text);
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return (
      expr.name.text === 'contextBridge' ||
      isPrivilegedReceiver(expr.expression, privilegedAliases)
    );
  }
  if (ts.isCallExpression(expr)) {
    const callee = unwrapExpression(expr.expression);
    if (ts.isIdentifier(callee) && callee.text === 'require') return true;
  }
  return false;
}

function isNonValuePropertyName(node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return true;
  if (ts.isGetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isSetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isLabeledStatement(parent) && parent.label === node) return true;
  if ((ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) && parent.label === node) return true;
  return false;
}

function isAllowedElectronRequire(node) {
  const parent = node.parent;
  if (!parent || !ts.isCallExpression(parent) || parent.expression !== node) return false;
  if (parent.arguments.length !== 1) return false;
  return resolveStaticString(parent.arguments[0]) === 'electron';
}

function isAllowedBundleModuleInvoke(elementAccessNode) {
  const target = unwrapExpression(elementAccessNode.expression);
  return ts.isIdentifier(target) && target.text === '__modules';
}

/**
 * Shared sandbox AST guard for bundled preload scripts.
 * Rejects dynamic import(), every direct/computed/destructured exposeInMainWorld or require access,
 * non-static computed access on privileged globals/bridges, non-static computed calls (except __modules[id]()),
 * and every require reference other than a direct require('electron') call.
 */
export function validatePreloadSandboxAst(name, tree, onViolation = unsupported) {
  const constStrings = new Map();
  const privilegedAliases = new Set();
  const collectBindings = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const folded = resolveStaticString(node.initializer, constStrings);
      if (folded !== undefined) constStrings.set(node.name.text, folded);
      if (isPrivilegedReceiver(node.initializer, privilegedAliases)) privilegedAliases.add(node.name.text);
    }
    ts.forEachChild(node, collectBindings);
  };
  collectBindings(tree);

  const walk = (node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      onViolation(name, 'custom preload must not use dynamic import()');
    }
    if (ts.isPropertyAccessExpression(node)) {
      if (node.name.text === 'exposeInMainWorld') {
        onViolation(name, 'custom preload must not redeclare vendor bridges');
      }
      if (node.name.text === 'require') {
        onViolation(name, 'sandboxed custom preload may only require electron');
      }
    }
    if (ts.isElementAccessExpression(node)) {
      const prop = resolveStaticString(node.argumentExpression, constStrings);
      if (prop === 'exposeInMainWorld') {
        onViolation(name, 'custom preload must not redeclare vendor bridges');
      }
      if (prop === 'require') {
        onViolation(name, 'sandboxed custom preload may only require electron');
      }
      if (prop === undefined && !isStaticKeyExpression(node.argumentExpression)) {
        if (isPrivilegedReceiver(node.expression, privilegedAliases)) {
          onViolation(name, 'dynamic computed property access on global or electron bridge objects is forbidden');
        }
        const parent = node.parent;
        if (
          parent &&
          ts.isCallExpression(parent) &&
          unwrapExpression(parent.expression) === node &&
          !isAllowedBundleModuleInvoke(node)
        ) {
          onViolation(name, 'dynamic computed property invocation is forbidden in sandboxed preload');
        }
      }
    }
    if (ts.isBindingElement(node)) {
      if (node.propertyName && ts.isComputedPropertyName(node.propertyName)) {
        const computed = resolveStaticString(node.propertyName.expression, constStrings);
        if (computed === 'exposeInMainWorld') {
          onViolation(name, 'custom preload must not redeclare vendor bridges');
        }
        if (computed === 'require') {
          onViolation(name, 'sandboxed custom preload may only require electron');
        }
        if (computed === undefined) {
          onViolation(name, 'dynamic computed destructuring is forbidden in sandboxed preload');
        }
      } else {
        const boundProp = node.propertyName
          ? ts.isIdentifier(node.propertyName)
            ? node.propertyName.text
            : resolveStaticString(node.propertyName, constStrings)
          : ts.isIdentifier(node.name)
            ? node.name.text
            : undefined;
        if (boundProp === 'exposeInMainWorld') {
          onViolation(name, 'custom preload must not redeclare vendor bridges');
        }
        if (boundProp === 'require') {
          onViolation(name, 'sandboxed custom preload may only require electron');
        }
      }
    }
    if (ts.isIdentifier(node) && !isNonValuePropertyName(node)) {
      if (node.text === 'exposeInMainWorld') {
        onViolation(name, 'custom preload must not redeclare vendor bridges');
      }
      if (node.text === 'require' && !isAllowedElectronRequire(node)) {
        onViolation(name, 'sandboxed custom preload may only require electron');
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(tree);
}

function patchPreload(vendorBytes, augmentations) {
  const file = 'dist/preload.js';
  const { source } = parse(file, vendorBytes);
  const additions = augmentations.map(({ name, bytes }) => {
    const custom = parse(name, bytes);
    validatePreloadSandboxAst(name, custom.tree, unsupported);
    return `\n(() => {\nconst exports = {};\n${custom.source}\n})();\n`;
  });
  return applyEdits(file, source, [
    {
      start: source.length,
      text: `\n;${MARKER}\n${additions.join('')}`,
    },
  ]);
}

/**
 * Return only the three modified vendor files. Callbacks synchronously return
 * Buffer/string contents. Vendor paths are archive-relative; build paths are
 * relative to dist. The caller separately copies its build into dist/custgrav.
 */
export function planRuntimePatch(readVendorFile, readBuildFile, userDataDir) {
  return new Map([
    ['dist/main.js', patchMain(readInput(readVendorFile, 'dist/main.js'), userDataDir)],
    [
      'dist/languageServer.js',
      patchLanguageServer(readInput(readVendorFile, 'dist/languageServer.js'), readVendorFile),
    ],
    [
      'dist/preload.js',
      patchPreload(
        readInput(readVendorFile, 'dist/preload.js'),
        ['overlay.js', 'host/context-usage-preload.js'].map((name) => ({ name, bytes: readInput(readBuildFile, name) })),
      ),
    ],
  ]);
}
