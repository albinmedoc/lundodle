import { parseSync } from 'oxc-parser';

function parse(file, source) {
  const parsed = parseSync(file, source, { range: true });
  if (parsed.errors.length) throw new Error(`${file}: ${parsed.errors.map((error) => error.message).join('; ')}`);
  return parsed.program;
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (['type', 'start', 'end', 'range'].includes(key)) continue;
    if (Array.isArray(value)) for (const child of value) walk(child, visit);
    else walk(value, visit);
  }
}

function memberName(node) {
  if (node?.type !== 'MemberExpression') return undefined;
  if (!node.computed && node.property?.type === 'Identifier') return node.property.name;
  if (node.computed && node.property?.type === 'Literal' && typeof node.property.value === 'string') return node.property.value;
}

function humanText(value) {
  const text = value.replace(/<[^>]*>/g, ' ').replace(/&[a-z0-9#]+;/gi, ' ').trim();
  if (!text) return false;
  return /[ÅÄÖåäö]/.test(text) || /[A-Za-zÀ-ž]{2,}[\s!?.,:;][\s\S]*[A-Za-zÀ-ž]|[A-ZÀ-Þ][a-zà-ž]{2,}/.test(text);
}

function declarations(program) {
  const found = new Map();
  const duplicate = new Set();
  walk(program, (node) => {
    if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' || !node.init) return;
    if (found.has(node.id.name)) duplicate.add(node.id.name);
    else found.set(node.id.name, node.init);
  });
  for (const name of duplicate) found.delete(name);
  return found;
}

function literalValues(node, declared, seen = new Set()) {
  if (!node) return [];
  if (node.type === 'Literal') return typeof node.value === 'string' ? [node.value] : [];
  if (node.type === 'TemplateLiteral') return node.quasis.map((part) => part.value?.cooked ?? part.value?.raw ?? '');
  if (node.type === 'ConditionalExpression') return [...literalValues(node.consequent, declared, seen), ...literalValues(node.alternate, declared, seen)];
  if (node.type === 'LogicalExpression' || node.type === 'BinaryExpression') return [...literalValues(node.left, declared, seen), ...literalValues(node.right, declared, seen)];
  if (node.type === 'Identifier' && declared.has(node.name) && !seen.has(node.name)) {
    return literalValues(declared.get(node.name), declared, new Set([...seen, node.name]));
  }
  if (['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSInstantiationExpression'].includes(node.type)) {
    return literalValues(node.expression, declared, seen);
  }
  return [];
}

function sinkExpression(node) {
  if (node.type === 'AssignmentExpression' && ['textContent', 'innerText', 'innerHTML', 'ariaLabel'].includes(memberName(node.left))) return node.right;
  if (node.type !== 'CallExpression') return undefined;
  const name = memberName(node.callee);
  if (name === 'setAttribute' && node.arguments[0]?.type === 'Literal' && ['aria-label', 'title'].includes(node.arguments[0].value)) return node.arguments[1];
  if (name === 'createTextNode' || name === 'insertAdjacentHTML') return node.arguments[name === 'insertAdjacentHTML' ? 1 : 0];
  if (['append', 'prepend', 'replaceChildren'].includes(name)) return node.arguments;
  if (node.callee?.type === 'Identifier' && node.callee.name === 'make') return node.arguments[2];
}

function pathPattern(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') {
    return node.quasis.map((part, index) => `${part.value?.cooked ?? part.value?.raw ?? ''}${index < node.expressions.length ? '${}' : ''}`).join('');
  }
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = pathPattern(node.left);
    const right = pathPattern(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

function pathKind(pattern) {
  if (/\s/.test(pattern)) return undefined;
  const path = pattern.replace(/^(?:\.\.\/|\.\/)+/, '');
  if (path === 'cities' || path.startsWith('cities/')) return 'city source';
  for (const root of ['build', '.cache']) {
    if (!path.startsWith(`${root}/`)) continue;
    const segment = path.slice(root.length + 1).split('/')[0];
    if (!segment.includes('${}')) return `${root} path without a city segment`;
  }
}

export function pathBoundaryViolations(file, source) {
  const found = [];
  walk(parse(file, source), (node) => {
    if (!['Literal', 'TemplateLiteral'].includes(node.type)) return;
    const pattern = pathPattern(node);
    const kind = pattern === undefined ? undefined : pathKind(pattern);
    if (!kind) return;
    const line = source.slice(0, node.start).split('\n').length;
    found.push(`${file}:${line}: ${kind}: ${pattern}`);
  });
  return found;
}

export function exactAllowlistViolations(files, allowlist) {
  const found = [];
  const declared = new Set();
  for (const entry of allowlist) {
    const key = `${entry.file}: ${entry.line}`;
    if (declared.has(key)) {
      found.push(`duplicate allowlist declaration: ${key}`);
      continue;
    }
    declared.add(key);
    const count = (files.get(entry.file) ?? '').split('\n').filter((line) => line.trim() === entry.line).length;
    const expected = entry.count ?? 1;
    if (count !== expected) found.push(`${key}: expected ${expected}, found ${count}`);
  }
  return found;
}

export function uiLiteralViolations(file, source) {
  const program = parse(file, source);
  const declared = declarations(program);
  const found = [];
  walk(program, (node) => {
    const expressions = sinkExpression(node);
    for (const expression of Array.isArray(expressions) ? expressions : [expressions]) {
      if (!literalValues(expression, declared).some(humanText)) continue;
      const line = source.slice(0, node.start).split('\n').length;
      found.push(`${file}:${line}`);
    }
  });
  return found;
}
