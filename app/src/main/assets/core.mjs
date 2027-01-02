/**
 * Offset-preserving LaTeX note utilities. No DOM, network, or package dependencies.
 *
 * `complete` means the delimiters and groups we understand are balanced. It is
 * deliberately not a promise that arbitrary TeX will compile: pdfTeX remains the
 * authority on commands, package support, and mathematical syntax.
 *
 * All offsets use JavaScript UTF-16 string indices and end positions are exclusive.
 */

const MATH_ENVIRONMENTS = new Set([
  'math', 'displaymath', 'equation', 'align', 'alignat', 'xalignat', 'xxalignat',
  'flalign', 'gather', 'multline', 'eqnarray', 'split', 'aligned', 'alignedat',
  'gathered', 'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix',
  'smallmatrix', 'cases', 'dcases', 'rcases', 'array', 'subequations',
]);

/** Common offline packages. physics and siunitx remain explicit user choices. */
export const DEFAULT_MATH_PACKAGES = '\\usepackage{amsmath,amssymb,amsthm,mathtools,bm,cancel,braket,slashed,esint,tensor,stmaryrd}\\AtBeginDocument{\\providecommand{\\degree}{\\ensuremath{^{\\circ}}}\\providecommand{\\textlbrackdbl}{\\llbracket}\\providecommand{\\textrbrackdbl}{\\rrbracket}\\providecommand{\\ce}[1]{\\mathrm{#1}}\\providecommand{\\pu}[1]{\\mathrm{#1}}}';

const VERBATIM_ENVIRONMENTS = new Set([
  'verbatim', 'Verbatim', 'BVerbatim', 'LVerbatim', 'SaveVerbatim',
  'lstlisting', 'minted', 'comment',
]);

// These commands switch their braced argument back to text mode, where a new
// $...$ or \(...\) formula is legal even inside an outer displayed formula.
const TEXT_MODE_COMMANDS = new Set([
  'text', 'mbox', 'hbox', 'textrm', 'textsf', 'texttt', 'textnormal',
  'textup', 'textit', 'textsl', 'textsc', 'textbf', 'textmd',
  'intertext', 'shortintertext', 'fbox',
]);

// `r` skips a required non-content argument, `o` an optional one. The following
// braced argument is horizontal/text content and may legally contain $...$.
// In particular, colorbox's first argument is a color, not its text argument.
const TEXT_BOX_ARGUMENTS = new Map([
  ['colorbox', 'or'], ['fcolorbox', 'oror'],
  ['makebox', 'oo'], ['framebox', 'oo'], ['parbox', 'ooor'],
  ['raisebox', 'roo'], ['rotatebox', 'or'], ['resizebox', 'rr'],
  ['scalebox', 'ro'], ['shortstack', 'o'], ['sbox', 'r'], ['savebox', 'roo'],
]);

// This is a boundary scanner, never an alternate mathematical renderer. These
// declarations must remain opaque: a \begin or $ in a macro replacement is not
// active source until TeX expands the macro. The real engine evaluates the body.
const COMMAND_DECLARATIONS = new Set([
  'newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand',
]);
const DOCUMENT_COMMAND_DECLARATIONS = new Set([
  'NewDocumentCommand', 'RenewDocumentCommand', 'ProvideDocumentCommand',
  'DeclareDocumentCommand', 'NewExpandableDocumentCommand',
  'RenewExpandableDocumentCommand', 'ProvideExpandableDocumentCommand',
  'DeclareExpandableDocumentCommand',
]);
const ENVIRONMENT_DECLARATIONS = new Set(['newenvironment', 'renewenvironment', 'provideenvironment']);
const DOCUMENT_ENVIRONMENT_DECLARATIONS = new Set([
  'NewDocumentEnvironment', 'RenewDocumentEnvironment',
  'ProvideDocumentEnvironment', 'DeclareDocumentEnvironment',
]);
const PRIMITIVE_DEFINITIONS = new Set(['def', 'gdef', 'edef', 'xdef']);
const DEFINITION_PREFIXES = new Set(['long', 'global', 'protected', 'outer']);
const SETUP_ARGUMENTS = new Map([
  ['DeclareMathOperator', 2], ['DeclarePairedDelimiter', 3],
  ['DeclareMathSymbol', 4], ['DeclareMathDelimiter', 6], ['DeclareMathAccent', 4],
  ['DeclareMathAlphabet', 5], ['SetMathAlphabet', 6], ['DeclareSymbolFont', 5],
  ['SetSymbolFont', 6], ['DeclareSymbolFontAlphabet', 2],
  ['theoremstyle', 1], ['numberwithin', 2], ['counterwithin', 2], ['counterwithout', 2],
  ['setcounter', 2], ['addtocounter', 2], ['newlength', 1], ['setlength', 2],
  ['addtolength', 2], ['sisetup', 1], ['mathtoolsset', 1], ['newtagform', 3],
  ['renewtagform', 3], ['usetagform', 1],
]);
const FONT_SETUP_DECLARATIONS = new Set(['setmainfont', 'setsansfont', 'setmonofont', 'setmathfont']);
const LANGUAGE_SETUP_DECLARATIONS = new Set([
  'defaultfontfeatures', 'setmainlanguage', 'setdefaultlanguage', 'setotherlanguage', 'setotherlanguages',
]);
const ZERO_ARGUMENT_SETUP = new Set(['makeatletter', 'makeatother', 'ExplSyntaxOn', 'ExplSyntaxOff']);

const stripStar = (name) => name.endsWith('*') ? name.slice(0, -1) : name;
const isMathEnvironment = (name) => MATH_ENVIRONMENTS.has(stripStar(name));
const isVerbatimEnvironment = (name) => VERBATIM_ENVIRONMENTS.has(stripStar(name));
const isLetter = (character, explSyntax = false) => character !== undefined && (explSyntax ? /[A-Za-z@:_]/ : /[A-Za-z@]/).test(character);
const isWhitespace = (character) => character !== undefined && /\s/u.test(character);

function asSource(value) {
  return typeof value === 'string' ? value : String(value ?? '');
}

function readCommand(source, start, explSyntax = false) {
  let end = start + 1;
  if (isLetter(source[end], explSyntax)) {
    while (isLetter(source[end], explSyntax)) end += 1;
  } else if (end < source.length) {
    end += 1;
  }
  const cmd = { start, end, name: source.slice(start + 1, end) };
  if (explSyntax) cmd.expl = true;
  return cmd;
}

function commentEnd(source, start) {
  const end = source.indexOf('\n', start);
  return end < 0 ? source.length : end;
}

function skipTrivia(source, start) {
  let index = start;
  while (index < source.length) {
    if (isWhitespace(source[index])) index += 1;
    else if (source[index] === '%') index = commentEnd(source, index);
    else break;
  }
  return index;
}

function readEnvironmentDirective(source, command) {
  const opening = skipTrivia(source, command.end);
  if (source[opening] !== '{') {
    return { ...command, valid: false, problem: `\\${command.name} needs an environment name in braces.` };
  }
  let index = opening + 1;
  let name = '';
  while (index < source.length && source[index] !== '}') {
    if (source[index] === '%') {
      index = commentEnd(source, index);
      if (source[index] === '\n') index += 1;
      continue;
    }
    if (source[index] === '{' || source[index] === '\\') {
      return { ...command, valid: false, problem: `Malformed environment name after \\${command.name}.` };
    }
    name += source[index++];
  }
  if (index === source.length) {
    return { ...command, valid: false, problem: `The environment name after \\${command.name} is not closed.` };
  }
  name = name.trim();
  if (!name || /\s/u.test(name)) {
    return { ...command, valid: false, problem: `Malformed environment name after \\${command.name}.` };
  }
  return { ...command, end: index + 1, env: name, valid: true };
}

function readVerb(source, command) {
  let opening = command.end;
  if (source[opening] === '*') opening += 1;
  const delimiter = source[opening];
  if (delimiter === undefined || delimiter === '\n' || delimiter === '\r' || isWhitespace(delimiter)) {
    return { start: command.start, end: opening, complete: false };
  }
  let index = opening + 1;
  while (index < source.length && source[index] !== delimiter && source[index] !== '\n' && source[index] !== '\r') index += 1;
  const complete = source[index] === delimiter;
  return { start: command.start, end: index + (complete ? 1 : 0), complete };
}

function readBalancedGroup(source, opening, explSyntax = false) {
  const first = source[opening];
  if (first !== '{' && first !== '[') return { end: opening, complete: false };
  const stack = [first === '{' ? '}' : ']'];
  let index = opening + 1;
  while (index < source.length) {
    const character = source[index];
    if (character === '%') { index = commentEnd(source, index); continue; }
    if (character === '\\') {
      const command = readCommand(source, index, explSyntax);
      if (command.name === 'verb') {
        index = Math.max(command.end, readVerb(source, command).end);
      } else {
        const literal = literalURLArgument(source, command, explSyntax);
        index = literal ? Math.max(command.end, literal.end) : command.end;
      }
      continue;
    }
    if (character === '{') stack.push('}');
    else if (character === '[' && stack[stack.length - 1] === ']') stack.push(']');
    else if (character === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return { end: index + 1, complete: true };
    }
    index += 1;
  }
  return { end: source.length, complete: false };
}

// URL/path packages read special characters with literal catcodes. In a braced
// URL, an unescaped percent is part of the address, not a TeX line comment.
function readLiteralBalancedGroup(source, opening, escapes=false) {
  if(source[opening]!=='{')return {end:opening,complete:false};
  let depth=1,index=opening+1;
  while(index<source.length) {
    if(escapes&&source[index]==='\\'){index=Math.min(source.length,index+2);continue;}
    if(source[index]==='{')depth++;
    else if(source[index]==='}'&&!--depth)return {end:index+1,complete:true};
    index++;
  }
  return {end:index,complete:false};
}

function literalURLArgument(source,command,explSyntax=false) {
  if(!['url','nolinkurl','path','href'].includes(command.name))return null;
  let opening=skipTrivia(source,command.end);
  if(command.name==='href'&&source[opening]==='[') {
    const optional=readBalancedGroup(source,opening,explSyntax);
    if(!optional.complete)return null;
    opening=skipTrivia(source,optional.end);
  }
  if(source[opening]==='{') {
    return {start:opening,delimiter:'}',...readLiteralBalancedGroup(source,opening,command.name==='href')};
  }
  if(command.name!=='href'&&opening<source.length) {
    const delimiter=source[opening];
    if(delimiter&&!/[\sA-Za-z0-9{}[\]()$%.,;:?\\]/u.test(delimiter)) {
      let index=opening+1;
      while(index<source.length&&source[index]!==delimiter&&source[index]!=='\n'&&source[index]!=='\r')index++;
      const complete=source[index]===delimiter;
      return {start:opening,delimiter,end:index+(complete?1:0),complete};
    }
  }
  return null;
}

function textArgumentOpening(source, command, explSyntax = false) {
  if (!TEXT_MODE_COMMANDS.has(command.name) && !TEXT_BOX_ARGUMENTS.has(command.name)) return null;
  let index = command.end;
  if (source[index] === '*' && command.name === 'resizebox') index += 1;
  for (const contract of TEXT_BOX_ARGUMENTS.get(command.name) || '') {
    index = skipTrivia(source, index);
    if (contract === 'o' && source[index] !== '[') continue;
    if (source[index] !== (contract === 'o' ? '[' : '{')) return null;
    const group = readBalancedGroup(source, index, explSyntax);
    if (!group.complete) return null;
    index = group.end;
  }
  const opening = skipTrivia(source, index);
  return source[opening] === '{' ? opening : null;
}

/** Read a supported declaration without executing replacement text. */
function readDeclaration(source, firstCommand, explSyntax = false) {
  let command = firstCommand;
  let global = false;
  while (DEFINITION_PREFIXES.has(command.name)) {
    global ||= command.name === 'global';
    const next = skipTrivia(source, command.end);
    if (source[next] !== '\\') return null;
    command = readCommand(source, next, explSyntax);
  }
  const name = command.name;
  const prefixed = command.start !== firstCommand.start;
  if (prefixed && !PRIMITIVE_DEFINITIONS.has(name) && name !== 'let') return null;
  let index = command.end;
  let complete = true;
  let kind = 'definition';
  let packageOptions = '';
  let packageNames = '';
  let packageNamesStart = -1;
  let packageNamesEnd = -1;
  if (source[index] === '*') index += 1;
  function argument(optional = false, controlAllowed = false) {
    const opening = skipTrivia(source, index);
    if (optional && source[opening] !== '[') return false;
    if (source[opening] === (optional ? '[' : '{')) {
      const group = readBalancedGroup(source, opening, explSyntax);
      index = group.end; complete &&= group.complete; return true;
    }
    if (controlAllowed && source[opening] === '\\') {
      const token = readCommand(source, opening, explSyntax);
      index = token.end; complete &&= token.name.length > 0; return true;
    }
    complete = false; index = Math.max(index, opening); return false;
  }
  function required(count, firstControl = false) {
    for (let number = 0; number < count && complete; number += 1) argument(false, firstControl && number === 0);
  }
  if (COMMAND_DECLARATIONS.has(name)) {
    argument(false, true); if (complete) argument(true); if (complete) argument(true); if (complete) argument();
  } else if (DOCUMENT_COMMAND_DECLARATIONS.has(name)) {
    required(3, true);
  } else if (ENVIRONMENT_DECLARATIONS.has(name)) {
    argument(); if (complete) argument(true); if (complete) argument(true); if (complete) required(2);
  } else if (DOCUMENT_ENVIRONMENT_DECLARATIONS.has(name)) {
    required(4);
  } else if (PRIMITIVE_DEFINITIONS.has(name)) {
    global ||= name === 'gdef' || name === 'xdef';
    argument(false, true);
    while (complete && index < source.length && source[index] !== '{') {
      if (source[index] === '%') index = commentEnd(source, index);
      else if (source[index] === '\\') index = readCommand(source, index, explSyntax).end;
      else index += 1;
    }
    if (complete) argument();
  } else if (name === 'let') {
    argument(false, true);
    index = skipTrivia(source, index);
    if (source[index] === '=') index = skipTrivia(source, index + 1);
    if (source[index] === '\\') index = readCommand(source, index, explSyntax).end;
    else if (index < source.length) index += 1;
    else complete = false;
  } else if (name === 'newtheorem') {
    argument(); if (complete) argument(true); if (complete) argument(); if (complete) argument(true);
  } else if (name === 'newcounter') {
    argument(); if (complete) argument(true);
  } else if (name === 'DeclarePairedDelimiterX' || name === 'DeclarePairedDelimiterXPP') {
    argument(false, true); if (complete) argument(true); if (complete) required(name.endsWith('XPP') ? 5 : 3);
  } else if (name === 'usepackage' || name === 'RequirePackage' || name === 'documentclass') {
    kind = name === 'documentclass' ? 'class' : 'package';
    const optionalOpening = skipTrivia(source, index);
    if (argument(true) && complete) packageOptions = source.slice(optionalOpening + 1, index - 1);
    const namesOpening = skipTrivia(source, index);
    if (complete && argument() && complete) {
      packageNamesStart = namesOpening + 1; packageNamesEnd = index - 1;
      packageNames = source.slice(packageNamesStart, packageNamesEnd);
    }
    if (complete) argument(true);
  } else if (FONT_SETUP_DECLARATIONS.has(name)) {
    argument(true); if (complete) argument(); if (complete) argument(true);
  } else if (name === 'newfontfamily') {
    argument(false, true); if (complete) argument(true); if (complete) argument(); if (complete) argument(true);
  } else if (LANGUAGE_SETUP_DECLARATIONS.has(name)) {
    if (name === 'defaultfontfeatures' && source[index] === '+') index += 1;
    argument(true); if (complete) argument();
  } else if (SETUP_ARGUMENTS.has(name)) {
    if (name === 'newtagform' || name === 'renewtagform') { argument(); if (complete) argument(true); if (complete) required(2); }
    else required(SETUP_ARGUMENTS.get(name), name.startsWith('Declare') || name.startsWith('SetMath'));
  } else if (name === 'allowdisplaybreaks') {
    argument(true);
  } else if (ZERO_ARGUMENT_SETUP.has(name)) {
    if (name === 'ExplSyntaxOn' && (source[command.end] === '_' || source[command.end] === ':')) return null;
  } else return null;
  return { start: firstCommand.start, end: Math.max(command.end, index), name, kind, complete, global, packageOptions, packageNames, packageNamesStart, packageNamesEnd };
}

let cachedParseSource = null;
let cachedParseResult = null;

/** Internal parser, also retaining opaque spans needed for safe wiki links. */
function parseLatex(source) {
  // Live asks for context at many positions in the same note. Keeping one parse
  // avoids reparsing the entire note for every formula; exported records are
  // fresh objects so callers cannot mutate this internal tree.
  // DOM serialization can produce an equal string with different backing
  // storage. Keep that incoming value so every fragment avoids comparing the
  // entire long note against the previous allocation again.
  if (source === cachedParseSource) { cachedParseSource=source;return cachedParseResult; }
  const errors = [];
  const opaque = [];
  const commands = [];
  const declarations = [];
  const scopeEnds = new Map();
  const environmentStack = [];
  const mathStack = [];
  const mathClosers = [];
  const explicitGroups = [];
  const braceStack = [];
  const allNodes = [];
  let index = 0;
  let inExplSyntax = false;

  function issue(start, message) {
    errors.push({ start, message });
  }

  function markComment() {
    const end = commentEnd(source, index);
    opaque.push({ start: index, end });
    index = end;
  }

  function consumeBrace() {
    if (source[index] === '{') braceStack.push(index);
    else if (braceStack.length) scopeEnds.set(braceStack.pop(), index + 1);
    else issue(index, 'There is a closing brace without a matching opening brace.');
    index += 1;
  }

  function consumeVerb(command) {
    const verb = readVerb(source, command);
    opaque.push(verb);
    if (!verb.complete) issue(command.start, '\\verb needs a closing delimiter on the same line.');
    index = Math.max(command.end, verb.end);
  }

  function consumeLiteralURL(command) {
    const argument=literalURLArgument(source,command,inExplSyntax);
    if(!argument)return false;
    opaque.push({start:argument.start,end:argument.end});
    if(!argument.complete)issue(command.start,`Close the argument to \\${command.name} with ${argument.delimiter||'}'}.`);
    index=argument.end;
    return true;
  }

  function makeNode(type, start, extra = {}) {
    const node = { type, start, end: source.length, complete: true, children: [], ...extra };
    allNodes.push(node);
    return node;
  }

  function finishNode(node, end, entryBraceDepth, closed) {
    node.end = end;
    node.complete = closed;
    if (node.type !== 'environment' && mathStack[mathStack.length - 1] === node) {
      mathStack.pop();
      mathClosers.pop();
    }
    if (closed && entryBraceDepth !== braceStack.length) {
      issue(node.start, `A brace group crosses the boundary of this ${node.type === 'environment' ? 'environment' : 'math block'}.`);
      node.complete = false;
    }
    if (node.type !== 'environment' || isMathEnvironment(node.env) || isVerbatimEnvironment(node.env)) {
      opaque.push({ start: node.start, end: node.end });
    }
    return node;
  }

  function parseEnvironment(directive, depth) {
    const node = makeNode('environment', directive.start, { env: directive.env, bodyStart: directive.end });
    const braceDepth = braceStack.length;
    index = directive.end;

    if (isVerbatimEnvironment(directive.env)) {
      // TeX verbatim bodies do not interpret %, backslashes, dollars, or braces.
      const terminator = `\\end{${directive.env}}`;
      const closing = source.indexOf(terminator, index);
      if (closing < 0) {
        issue(node.start, `Close the ${directive.env} environment with ${terminator}.`);
        index = source.length;
        return finishNode(node, index, braceDepth, false);
      }
      commands.push({ start: closing, end: closing + terminator.length, name: 'end', directive: true });
      index = closing + terminator.length;
      return finishNode(node, index, braceDepth, true);
    }

    environmentStack.push(node);
    const result = parseRegion(directive.env, depth + 1);
    environmentStack.pop();
    node.bodyEnd = result.closing?.start ?? index;
    node.children = result.nodes;
    if (result.closing?.env === directive.env) {
      commands.push({ ...result.closing, directive: true });
      index = result.closing.end;
      return finishNode(node, index, braceDepth, true);
    }
    const reason = result.closing
      ? `Expected \\end{${directive.env}} before \\end{${result.closing.env}}.`
      : `Close the ${directive.env} environment with \\end{${directive.env}}.`;
    issue(node.start, reason);
    return finishNode(node, index, braceDepth, false);
  }

  function parseMath(type, opener, closer, depth) {
    const node = makeNode(type, index);
    mathStack.push(node);
    mathClosers.push(closer);
    const braceDepth = braceStack.length;
    index += opener.length;
    while (index < source.length) {
      const character = source[index];
      if (character === '%') {
        markComment();
        continue;
      }
      if (source.startsWith(closer, index)) {
        index += closer.length;
        return finishNode(node, index, braceDepth, true);
      }
      if (character === '{' || character === '}') {
        consumeBrace();
        continue;
      }
      if (character === '\\') {
        const command = readCommand(source, index, inExplSyntax);
        commands.push(command);
        if (consumeDeclaration(command)||consumeLiteralURL(command)) continue;
        if (command.name === 'begingroup' || command.name === 'bgroup') explicitGroups.push(command.start);
        if ((command.name === 'endgroup' || command.name === 'egroup') && explicitGroups.length) scopeEnds.set(explicitGroups.pop(), command.end);
        if (command.name === 'verb') {
          consumeVerb(command);
          continue;
        }
        {
          const opening = textArgumentOpening(source, command, inExplSyntax);
          if (opening !== null) {
            if (depth >= 256) {
              issue(index, 'LaTeX text/math nesting exceeds the supported depth of 256.');
              index = command.end;
              continue;
            }
            index = opening;
            consumeBrace();
            const result = parseRegion(null, depth + 1, braceStack.length);
            node.children.push(...result.nodes);
            if (!result.groupClosed) issue(opening, `Close the argument to \\${command.name} with }.`);
            continue;
          }
        }
        if (command.name === 'begin' || command.name === 'end') {
          const directive = readEnvironmentDirective(source, command);
          if (!directive.valid) {
            issue(command.start, directive.problem);
            index = command.end;
            continue;
          }
          if (command.name === 'end') {
            issue(node.start, `Close ${opener} with ${closer} before \\end{${directive.env}}.`);
            return finishNode(node, index, braceDepth, false);
          }
          commands[commands.length - 1] = { ...directive, directive: true };
          if (depth >= 256) {
            issue(index, 'LaTeX environment nesting exceeds the supported depth of 256.');
            index = directive.end;
          } else {
            node.children.push(parseEnvironment(directive, depth));
          }
          continue;
        }
        if (['(', '[', ')', ']'].includes(command.name)) {
          issue(index, `Unexpected \\${command.name} inside ${opener} … ${closer}.`);
        }
        index = command.end;
        continue;
      }
      if (character === '$') {
        issue(index, `Unexpected $ inside ${opener} … ${closer}.`);
      }
      index += 1;
    }
    issue(node.start, `Close ${opener} with ${closer}.`);
    return finishNode(node, index, braceDepth, false);
  }

  function parseRegion(expectedEnvironment = null, depth = 0, stopBraceDepth = null) {
    const nodes = [];
    while (index < source.length) {
      const character = source[index];
      if (character === '%') {
        markComment();
        continue;
      }
      if (expectedEnvironment !== null && stopBraceDepth === null && mathClosers.length && source.startsWith(mathClosers[mathClosers.length - 1], index)) {
        return { nodes, closing: null, groupClosed: false };
      }
      if (character === '{' || character === '}') {
        if (character === '}' && stopBraceDepth !== null && braceStack.length === stopBraceDepth) {
          consumeBrace();
          return { nodes, closing: null, groupClosed: true };
        }
        consumeBrace();
        continue;
      }
      if (character === '$') {
        const display = source[index + 1] === '$';
        const delimiter = display ? '$$' : '$';
        nodes.push(parseMath(display ? 'display' : 'inline', delimiter, delimiter, depth));
        continue;
      }
      if (character !== '\\') {
        index += 1;
        continue;
      }
      const command = readCommand(source, index, inExplSyntax);
      commands.push(command);
      if (consumeDeclaration(command)||consumeLiteralURL(command)) continue;
      if (command.name === 'begingroup' || command.name === 'bgroup') explicitGroups.push(command.start);
      if ((command.name === 'endgroup' || command.name === 'egroup') && explicitGroups.length) scopeEnds.set(explicitGroups.pop(), command.end);
      if (command.name === 'verb') {
        consumeVerb(command);
        continue;
      }
      if (command.name === '(' || command.name === '[') {
        nodes.push(parseMath(command.name === '(' ? 'inline' : 'display', `\\${command.name}`, command.name === '(' ? '\\)' : '\\]', depth));
        continue;
      }
      if (command.name === ')' || command.name === ']') {
        issue(index, `There is a closing \\${command.name} without a matching opener.`);
        index = command.end;
        continue;
      }
      if (command.name === 'begin' || command.name === 'end') {
        const directive = readEnvironmentDirective(source, command);
        if (!directive.valid) {
          issue(index, directive.problem);
          index = command.end;
          continue;
        }
        commands[commands.length - 1] = { ...directive, directive: true };
        if (command.name === 'end') {
          if (expectedEnvironment !== null) return { nodes, closing: directive };
          issue(index, `There is an unexpected \\end{${directive.env}}.`);
          index = directive.end;
          continue;
        }
        if (depth >= 256) {
          issue(index, 'LaTeX environment nesting exceeds the supported depth of 256.');
          index = directive.end;
        } else {
          nodes.push(parseEnvironment(directive, depth));
        }
        continue;
      }
      if (!command.name) issue(command.start, 'A trailing backslash needs a command or an escaped character.');
      index = command.end;
    }
    return { nodes, closing: null };
  }

  function consumeDeclaration(command) {
    const declaration = readDeclaration(source, command, inExplSyntax);
    if (!declaration) return false;
    declaration.scopes = [...braceStack, ...explicitGroups];
    declaration.environments = environmentStack.filter((node) => node.env !== 'document');
    declaration.mathScopes = [...mathStack];
    declarations.push(declaration);
    // Package/class setup and declarations cannot contain genuine note links.
    opaque.push({ start: declaration.start, end: declaration.end });
    if (!declaration.complete) issue(command.start, `Complete the arguments of \\${declaration.name}.`);
    if (declaration.name === 'ExplSyntaxOn') inExplSyntax = true;
    else if (declaration.name === 'ExplSyntaxOff') inExplSyntax = false;
    index = declaration.end;
    return true;
  }

  const { nodes } = parseRegion();
  for (const start of braceStack) issue(start, 'Close the opening brace with an unescaped }.');
  errors.sort((a, b) => a.start - b.start);
  if (errors.length) {
    for (const node of allNodes) {
      if (errors.some((error) => error.start >= node.start && error.start < node.end)) node.complete = false;
    }
  }
  const result = { nodes, opaque, errors, commands, declarations, scopeEnds };
  cachedParseSource = source;
  cachedParseResult = result;
  return result;
}

/**
 * Parse notes into contiguous, exact source slices. Nested blocks belong to their
 * outer environment token. Unfinished blocks stay raw with complete=false.
 */
export function scanLatex(value) {
  const source = asSource(value);
  const parsed = parseLatex(source);
  const tokens = [];
  function appendText(start, end) {
    if (end <= start) return;
    tokens.push({
      type: 'text', start, end, source: source.slice(start, end),
      complete: !parsed.errors.some((error) => error.start >= start && error.start < end),
    });
  }
  let position = 0;
  for (const node of parsed.nodes) {
    appendText(position, node.start);
    const { type, start, end, complete, env } = node;
    tokens.push({ type, start, end, source: source.slice(start, end), complete, ...(env ? { env } : {}) });
    position = end;
  }
  appendText(position, source.length);
  return {
    tokens,
    complete: parsed.errors.length === 0,
    reason: parsed.errors[0]?.message ?? '',
    errors: parsed.errors.map(error => ({...error})),
  };
}

const LIVE_TEXT_COMMANDS = new Set([
  'textbf', 'textit', 'emph', 'textnormal', 'textrm', 'textsf', 'texttt',
  'textup', 'textsl', 'textsc', 'textmd', 'underline', 'textsuperscript', 'textsubscript',
]);
const LIVE_HEADING_COMMANDS = new Set([
  'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph',
]);

// Literal argument contracts for common commands that produce prose. `r` is
// a required braced argument; `o` is an optional bracketed argument. This is a
// boundary description only: the real TeX engine and the full document's aux
// data resolve labels, citations, package-specific styles and nested content.
const LIVE_REFERENCE_COMMANDS = new Set([
  'ref', 'pageref', 'autoref', 'autopageref', 'nameref',
  'cref', 'Cref', 'cpageref', 'Cpageref', 'labelcref', 'labelcpageref',
  'namecref', 'nameCref', 'namecrefs', 'nameCrefs', 'lcnamecref', 'lcnamecrefs',
]);
const LIVE_REFERENCE_RANGES = new Set(['crefrange', 'Crefrange', 'cpagerefrange', 'Cpagerefrange']);
const LIVE_CITATION_COMMANDS = new Set([
  'cite', 'citep', 'citet', 'Citep', 'Citet', 'citealt', 'citealp', 'Citealt', 'Citealp',
  'citeauthor', 'Citeauthor', 'citeyear', 'citeyearpar', 'citenum',
]);
const LIVE_PROSE_CONTRACTS = new Map([
  ['eqref', 'r'], ['url', 'r'], ['nolinkurl', 'r'], ['path', 'r'],
  ['href', 'orr'], ['hyperlink', 'rr'], ['textcolor', 'orr'],
  ['colorbox', 'orr'], ['fcolorbox', 'ororr'],
]);
const LIVE_PROSE_SYMBOLS = new Set([
  'TeX', 'LaTeX', 'LaTeXe', 'textbackslash', 'textasciicircum', 'textasciitilde',
  'textendash', 'textemdash', 'textellipsis', 'textquotedblleft', 'textquotedblright',
  'textquoteleft', 'textquoteright', 'textdegree', 'textcopyright', 'textregistered',
  'copyright', 'pounds', 'S', 'P', '%', '&', '#', '_', '$', '{', '}',
]);

function liveProseContract(command, source, opening) {
  if (LIVE_TEXT_COMMANDS.has(command.name)) return {contract:'r'};
  if (LIVE_HEADING_COMMANDS.has(command.name)) return {contract:'or',star:true,heading:true};
  if (LIVE_REFERENCE_COMMANDS.has(command.name)) return {contract:'r',star:true};
  if (LIVE_REFERENCE_RANGES.has(command.name)) return {contract:'rr',star:true};
  if (LIVE_CITATION_COMMANDS.has(command.name)) return {contract:'oor',star:true};
  if (command.name==='hyperref')return {contract:source[opening]==='['?'br':'rrrr'};
  if (LIVE_PROSE_CONTRACTS.has(command.name))return {contract:LIVE_PROSE_CONTRACTS.get(command.name)};
  if (LIVE_PROSE_SYMBOLS.has(command.name))return {contract:'',symbol:true};
  return null;
}

/** Complete literal prose commands that can be previewed outside math. An
 * outer command owns all its arguments, including nested formatting and math.
 * No extra math delimiters are inserted. Unknown command arguments, definitions,
 * comments, verbatim and math/environment interiors stay with their owner.
 * Incomplete input remains editable source until its actual arguments close.
 */
export function liveTextCommandRanges(value) {
  const source=asSource(value),parsed=parseLatex(source),ranges=[];
  const opaque=parsed.opaque,nodes=parsed.nodes,errors=parsed.errors;
  let ownedUntil=-1,opaqueIdx=0,nodeIdx=0,errIdx=0;
  for(const command of parsed.commands) {
    if(command.start<ownedUntil)continue;
    while(opaqueIdx<opaque.length&&opaque[opaqueIdx].end<=command.start)opaqueIdx++;
    if(opaqueIdx<opaque.length&&command.start>=opaque[opaqueIdx].start&&command.start<opaque[opaqueIdx].end)continue;
    while(nodeIdx<nodes.length&&nodes[nodeIdx].end<=command.start)nodeIdx++;
    if(nodeIdx<nodes.length&&command.start>=nodes[nodeIdx].start&&command.start<nodes[nodeIdx].end)continue;
    let opening=skipTrivia(source,command.end),starred=false;
    const spec=liveProseContract(command,source,opening);
    // Do not render a known inner command in a filename, user macro argument,
    // label key, footnote or another command whose context we cannot reproduce.
    if(!spec){ownedUntil=commandSpan(source,command).end;continue;}
    if(spec.star&&source[opening]==='*'){starred=true;opening=skipTrivia(source,opening+1);}
    let end=command.end,contentStart=command.end,contentEnd=command.end,complete=true;
    const literalArgument=literalURLArgument(source,command);
    if(spec.symbol) {
      // A trailing empty group only terminates the control word. Keep it in the
      // atom; a nonempty group is independent source and must not be swallowed.
      if(source.slice(command.end,command.end+2)==='{}')end=command.end+2;
    } else {
      for(const argument of spec.contract) {
        const bracket=argument==='o'||argument==='b';
        if(argument==='o'&&source[opening]!=='[')continue;
        if(source[opening]!==(bracket?'[':'{')){complete=false;break;}
        const group=literalArgument?.start===opening?literalArgument:readBalancedGroup(source,opening);
        if(!group.complete){complete=false;end=group.end;break;}
        contentStart=opening+1;contentEnd=group.end-1;end=group.end;
        opening=skipTrivia(source,end);
      }
    }
    ownedUntil=complete?end:Math.max(end,commandSpan(source,command).end);
    if(!complete)continue;
    if(errors.length) {
      while(errIdx<errors.length&&errors[errIdx].start<command.start)errIdx++;
      if(errIdx<errors.length&&errors[errIdx].start<end)continue;
    }
    ranges.push({type:spec.heading?'heading':'format',command:command.name,starred,
      start:command.start,end,contentStart,contentEnd,
      source:source.slice(command.start,end),complete:true});
  }
  return ranges;
}

function mergeSpans(spans) {
  const sorted = spans.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const span of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end);
    else merged.push({ start: span.start, end: span.end });
  }
  return merged;
}

/** Read one command argument without interpreting its contents as note links. */
function readArgumentEnd(source, start, explSyntax = false) {
  return readBalancedGroup(source, start, explSyntax).end;
}

function commandSpan(source, command) {
  // Control symbols (e.g. \\ or \%) have no generic argument contract.
  const expl = Boolean(command.expl);
  if (!(expl ? /^[A-Za-z@:_]+$/ : /^[A-Za-z@]+$/).test(command.name)) return { start: command.start, end: command.end };
  if (command.directive) {
    const opening = skipTrivia(source, command.end);
    const end = command.name === 'begin' && source[opening] === '[' && source[opening + 1] !== '['
      ? readArgumentEnd(source, opening, expl) : command.end;
    return { start: command.start, end };
  }
  // Literal prose formatting and headings retain semantic note links. Code
  // text, macro definitions, package options and mathematics remain opaque.
  if ((LIVE_TEXT_COMMANDS.has(command.name)&&command.name!=='texttt')||LIVE_HEADING_COMMANDS.has(command.name))return {start:command.start,end:command.end};
  const literal=literalURLArgument(source,command,expl);
  if(literal&&command.name!=='href')return {start:command.start,end:literal.end};
  let end = literal?.end??command.end;
  if (source[end] === '*') end += 1;
  while (end < source.length) {
    const opening = skipTrivia(source, end);
    // [[Note]] after a command is intended prose, not an optional TeX argument.
    if (source[opening] !== '{' && (source[opening] !== '[' || source[opening + 1] === '[')) break;
    end = readArgumentEnd(source, opening, expl);
  }
  return { start: command.start, end };
}

/** Separate a note/file target from its heading or block selector. The raw
 * reference remains available so callers can prefer an exact legacy title
 * containing # before interpreting it as a selector. */
export function splitWikiReference(value) {
  const reference = asSource(value).trim();
  const hash = reference.indexOf('#');
  if (hash < 0) return {target:reference, reference, fragment:'', anchor:'', anchorKind:null};
  const target = reference.slice(0, hash).trim(), fragment = reference.slice(hash);
  const selector = fragment.slice(1).trim(), block = selector.startsWith('^');
  return {target, reference, fragment, anchor:block ? selector.slice(1) : selector, anchorKind:block ? 'block' : 'heading'};
}

/** Common local/media references are not imaginary missing notes. A real vault
 * note with this exact title still takes precedence when resolving graph edges. */
export function isWikiFileReference(value) {
  return /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|tiff?|ico|pdf|mp[34]|m4[av]|mov|webm|wav|ogg|flac|zip|docx?|xlsx?|pptx?)(?:$|[?])/i.test(splitWikiReference(value).target);
}

/** Exact UTF-16 ranges for complete prose links and embeds. Embed ranges include
 * their leading !. Display aliases never change targets; math, comments,
 * verbatim and non-prose TeX arguments stay untouched. For selectors, target is
 * the base note name and reference/fragment/anchor/anchorKind retain the suffix. */
export function wikiLinkRanges(value) {
  const source = asSource(value);
  const parsed = parseLatex(source);
  const excluded = mergeSpans([
    ...parsed.opaque,
    ...parsed.commands.map((command) => commandSpan(source, command)),
  ]);
  const links = [];
  let index = 0;
  let spanIndex = 0;
  while (index < source.length - 1) {
    while (spanIndex < excluded.length && excluded[spanIndex].end <= index) spanIndex += 1;
    const span = excluded[spanIndex];
    if (span && index >= span.start) { index = span.end; continue; }
    const embed = source.startsWith('![[', index), opening = index + (embed ? 1 : 0);
    if (!source.startsWith('[[', opening)) { index += 1; continue; }
    const closing = source.indexOf(']]', opening + 2);
    if (closing < 0) break;
    const end = closing + 2;
    // A comment/math/command inside the bracket pair makes it non-prose.
    if ((span && span.start < end) || /[\r\n\[\]]/.test(source.slice(opening + 2, closing))) {
      const lineBreak = source.slice(opening + 2, closing).search(/[\r\n]/);
      index = lineBreak < 0 ? end : opening + 3 + lineBreak;
      continue;
    }
    const value = source.slice(opening + 2, closing), separator = value.indexOf('|');
    const reference = (separator < 0 ? value : value.slice(0, separator)).trim();
    const alias = separator < 0 ? reference : value.slice(separator + 1).trim() || reference;
    const split = splitWikiReference(reference);
    if (reference && (split.target || split.anchor)) links.push({target:split.target, alias, start:index, end,
      ...(embed ? {embed:true} : {}), ...(split.fragment ? {reference, fragment:split.fragment, anchor:split.anchor, anchorKind:split.anchorKind} : {})});
    index = end;
  }
  return links;
}

/** Prose link targets, including embeds. Preserve optional selector/embed fields
 * while retaining the original {target, alias} shape for ordinary wiki links. */
export function extractLinks(value) {
  return wikiLinkRanges(asSource(value)).map(({start, end, ...link}) => link);
}

const titleKey = (title) => asSource(title).trim().normalize('NFC').toLowerCase();

/**
 * Reusable directed graph builder. Unchanged note source is parsed only once;
 * title/provenance changes still resolve every cached link against the current
 * vault. update() returns the same graph object when its visible data is equal.
 * Call clear() when changing vaults to release the previous vault's source.
 */
export function createGraphBuilder() {
  const cache = new Map();
  let graph = {nodes: [], edges: []};
  let stats = {updates: 0, parsedSources: 0, totalParsedSources: 0, cachedSources: 0};
  return {
    update(notes = []) {
      const nodes = [];
      const edges = [];
      const byTitle = new Map();
      const byId = new Map();
      const present = new Set();
      let parsedSources = 0;
      for (const note of notes) {
        const id = asSource(note.id);
        const title = asSource(note.title).trim() || 'Untitled';
        present.add(id);
        if (!byId.has(id)) {
          const node = {id, title, missing: false, ...(['pdf', 'annotation', 'beamer', 'render'].includes(note.kind) ? {kind: note.kind} : {})};
          nodes.push(node);
          byId.set(id, node);
        }
        const key = titleKey(title);
        if (!byTitle.has(key)) byTitle.set(key, id);
      }
      for (const id of cache.keys()) if (!present.has(id)) cache.delete(id);
      const missing = new Map();
      const seenEdges = new Map();
      const addEdge = (source, target, kind) => {
        const key = JSON.stringify([source, target]);
        const existing = seenEdges.get(key);
        if (existing) {
          // A mandatory origin always wins over an explicit wiki link.
          if (kind) existing.kind = kind;
          return;
        }
        const edge = {source, target, ...(kind ? {kind} : {})};
        seenEdges.set(key, edge);
        edges.push(edge);
      };
      for (const note of notes) {
        const source = asSource(note.id);
        const origin = note.kind === 'annotation' ? note.pdfAnnotation?.documentId : null;
        if (origin && byId.get(origin)?.kind === 'pdf') addEdge(source, origin, 'pdf-origin');
        const text = asSource(note.source);
        let entry = cache.get(source);
        if (!entry || entry.source !== text) {
          // Store normalized targets with the parse, not with the current title
          // resolution: creating or renaming a target must update old links.
          entry = {source: text, links: extractLinks(text).map(link => ({target:link.target, key:titleKey(link.target), referenceKey:titleKey(link.reference || link.target), file:isWikiFileReference(link.target), self:!link.target && Boolean(link.anchor)}))};
          cache.set(source, entry);
          parsedSources++;
        }
        for (const link of entry.links) {
          let target = byTitle.get(link.referenceKey) ?? byTitle.get(link.key);
          if (target === undefined && link.self) target = source;
          if (target === undefined && link.file) continue;
          if (target === undefined) {
            target = missing.get(link.key);
            if (target === undefined) {
              target = `missing:${link.target}`;
              missing.set(link.key, target);
              nodes.push({id: target, title: link.target, missing: true});
            }
          }
          addEdge(source, target);
        }
      }
      const equal = nodes.length === graph.nodes.length && edges.length === graph.edges.length &&
        nodes.every((node, i) => { const old = graph.nodes[i]; return node.id === old.id && node.title === old.title && node.missing === old.missing && node.kind === old.kind; }) &&
        edges.every((edge, i) => { const old = graph.edges[i]; return edge.source === old.source && edge.target === old.target && edge.kind === old.kind; });
      if (!equal) graph = {nodes, edges};
      stats = {updates: stats.updates + 1, parsedSources, totalParsedSources: stats.totalParsedSources + parsedSources, cachedSources: cache.size};
      return graph;
    },
    getStats() { return {...stats}; },
    clear() {
      cache.clear();
      graph = {nodes: [], edges: []};
      stats = {updates: 0, parsedSources: 0, totalParsedSources: 0, cachedSources: 0};
    },
  };
}

/** Directed, deduplicated graph. Edges contain note IDs, never display labels. */
export function graphFromNotes(notes = []) {
  return createGraphBuilder().update(notes);
}

/** Escape user-facing text, including titles and wiki aliases, for normal LaTeX. */
export function escapeLatexText(value) {
  const escaped = {
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$',
    '&': '\\&', '#': '\\#', '%': '\\%', '_': '\\_',
    '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
  };
  return asSource(value).replace(/[\\{}$&#%_^~]/g, (character) => escaped[character]);
}

const TITLE_TEXT_COMMANDS = new Set([
  'textbf', 'textit', 'emph', 'texttt', 'textrm', 'textsf', 'textsc', 'text',
  'underline', 'MakeUppercase', 'MakeLowercase', 'LaTeX', 'TeX', 'S', 'P',
  'dag', 'ddag', 'copyright', 'pounds', 'today', 'relax', 'space', 'quad', 'qquad',
  'enspace', 'thinspace', 'negthinspace', 'slash', 'textbackslash', 'textasciicircum', 'textasciitilde',
]);

/** Return true when a note or Annotation Note title contains LaTeX math or commands. */
export function hasLatexInTitle(value) {
  const text = asSource(value);
  return /\$|\\[()[\]]|\\[A-Za-z]+|[_^]/.test(text);
}

/**
 * Format a note or Annotation Note title for LaTeX compilation, preserving
 * inline math ($...$, \(...\)), display math (converted to inline \displaystyle),
 * and LaTeX commands while safely escaping plain-text special characters.
 * Falls back to escapeLatexText if delimiters or braces are unbalanced.
 */
export function formatLatexTitle(value) {
  const text = asSource(value).trim();
  if (!text) return '';
  if (!hasLatexInTitle(text)) return escapeLatexText(text);
  const scanned = scanLatex(text);
  if (!scanned.complete || !scanLatex('{' + text + '}').complete) return escapeLatexText(text);
  const formatProseChunk = (chunk) => {
    const SPECIAL = { '%': '\\%', '&': '\\&', '#': '\\#', '~': '\\textasciitilde{}', '_': '\\_', '^': '\\textasciicircum{}' };
    const readSafeGroup = (str, pos, open, close) => {
      if (str[pos] !== open) return -1;
      let depth = 1, k = pos + 1;
      while (k < str.length && depth > 0) {
        if (str[k] === '\\') { k = Math.min(str.length, k + 2); continue; }
        if (str[k] === open) depth++;
        else if (str[k] === close) depth--;
        k++;
      }
      if (depth !== 0) return -1;
      const inner = str.slice(pos + 1, k - 1);
      for (let j = 0; j < inner.length; j++) {
        if (inner[j] === '\\') { j++; continue; }
        if (inner[j] === '%' || inner[j] === '&' || inner[j] === '#') return -1;
      }
      return k;
    };
    const readScriptOperand = (str, pos) => {
      let k = pos;
      while (k < str.length && (str[k] === ' ' || str[k] === '\t')) k++;
      if (k >= str.length) return -1;
      if (str[k] === '{') return readSafeGroup(str, k, '{', '}');
      if (str[k] === '\\') {
        const m = /^\\[A-Za-z]+/.exec(str.slice(k));
        return m ? k + m[0].length : -1;
      }
      if (/[A-Za-z0-9]/.test(str[k])) {
        if (/[A-Za-z0-9]/.test(str[k + 1] || '')) return -1;
        return k + 1;
      }
      return -1;
    };
    const readScriptTail = (str, pos) => {
      let k = pos, seenSub = false, seenSup = false, count = 0;
      while (k < str.length) {
        let s = k;
        while (s < str.length && (str[s] === ' ' || str[s] === '\t')) s++;
        const op = str[s];
        if (op !== '_' && op !== '^') break;
        if (op === '_' && seenSub) return -1;
        if (op === '^' && seenSup) return -1;
        const after = readScriptOperand(str, s + 1);
        if (after < 0) return -1;
        if (op === '_') seenSub = true; else seenSup = true;
        k = after;
        count++;
      }
      return count > 0 ? k : -1;
    };
    let out = '', i = 0;
    while (i < chunk.length) {
      const ch = chunk[i];
      if (ch === '\\') {
        if (i + 1 >= chunk.length) { out += '\\textbackslash{}'; i++; continue; }
        if (!/[A-Za-z]/.test(chunk[i + 1])) { out += chunk.slice(i, i + 2); i += 2; continue; }
        const m = /^\\([A-Za-z]+)/.exec(chunk.slice(i));
        const cmd = m[1];
        if (TITLE_TEXT_COMMANDS.has(cmd)) {
          out += m[0];
          i += m[0].length;
          continue;
        }
        let end = i + m[0].length;
        if (chunk[end] === '*') end++;
        while (end < chunk.length) {
          let s = end;
          while (s < chunk.length && (chunk[s] === ' ' || chunk[s] === '\t')) s++;
          if (chunk[s] === '{') {
            const gEnd = readSafeGroup(chunk, s, '{', '}');
            if (gEnd < 0) break;
            end = gEnd;
          } else if (chunk[s] === '[') {
            const gEnd = readSafeGroup(chunk, s, '[', ']');
            if (gEnd < 0) break;
            end = gEnd;
          } else break;
        }
        const tailEnd = readScriptTail(chunk, end);
        if (tailEnd > end) end = tailEnd;
        out += `\\ensuremath{${chunk.slice(i, end)}}`;
        i = end;
        continue;
      }
      if (/[A-Za-z0-9]/.test(ch)) {
        let baseEnd = i + 1;
        while (baseEnd < chunk.length && /[A-Za-z0-9]/.test(chunk[baseEnd])) baseEnd++;
        let look = baseEnd;
        while (look < chunk.length && (chunk[look] === ' ' || chunk[look] === '\t')) look++;
        if (chunk[look] === '_' || chunk[look] === '^') {
          const tailEnd = readScriptTail(chunk, baseEnd);
          if (tailEnd > baseEnd) {
            out += `\\ensuremath{${chunk.slice(i, tailEnd)}}`;
            i = tailEnd;
            continue;
          }
          let runEnd = baseEnd;
          while (runEnd < chunk.length && /[A-Za-z0-9_^]/.test(chunk[runEnd])) runEnd++;
          for (let k = i; k < runEnd; k++) out += SPECIAL[chunk[k]] || chunk[k];
          i = runEnd;
          continue;
        }
        out += chunk.slice(i, baseEnd);
        i = baseEnd;
        continue;
      }
      if (SPECIAL[ch]) { out += SPECIAL[ch]; i++; continue; }
      out += ch;
      i++;
    }
    return out;
  };
  return scanned.tokens.map((token) => {
    if (token.type === 'inline') return token.source;
    if (token.type === 'display') {
      const inner = token.source.slice(2, -2);
      return `$\\displaystyle ${inner.trim()}$`;
    }
    return formatProseChunk(token.source);
  }).join('');
}

/**
 * Produce a clean suggested filename stem from a note title by stripping
 * LaTeX math and commands that cannot be rendered in OS filenames.
 */
export function plainFilenameFromTitle(value) {
  const text = asSource(value).trim();
  if (!text) return 'AxiomaTeX-note';
  const stripped = text
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])?(?:\{([^{}]*)\})?/g, '$1 ')
    .replace(/[{}$\\^_~]/g, ' ')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 90);
  return stripped || 'AxiomaTeX-note';
}

/** Replace source wiki syntax only at prose positions; keep all other bytes. */
export function renderWikiLinksToLatex(value) {
  const source = asSource(value);
  const links = wikiLinkRanges(source);
  let output = '';
  let position = 0;
  for (const link of links) {
    output += source.slice(position, link.start);
    output += `\\textit{${escapeLatexText(link.alias)}}`;
    position = link.end;
  }
  return output + source.slice(position);
}

/** Update genuine wiki targets after renaming a note; keep explicit aliases. */
export function renameWikiLinks(value, oldTitle, newTitle) {
  return renameWikiLinksBatch(value, [[oldTitle, newTitle]]);
}

/**
 * Rename original wiki targets in one pass, so A→B and B→C never turns A into C.
 * Entries are [oldTitle, newTitle] pairs (an array or Map). Matching uses the
 * graph's case-insensitive title keys. The first entry wins for duplicate keys.
 */
export function renameWikiLinksBatch(value, entries = []) {
  const source = asSource(value);
  const replacements = new Map();
  for (const [oldTitle, newTitle] of entries) {
    const key = titleKey(oldTitle);
    const replacement = asSource(newTitle).trim();
    if (key && replacement && !replacements.has(key)) replacements.set(key, replacement);
  }
  if (!replacements.size) return source;
  const links = wikiLinkRanges(source).filter(link => replacements.has(titleKey(link.reference || link.target)) || replacements.has(titleKey(link.target)));
  let output = '';
  let position = 0;
  for (const link of links) {
    const exact = replacements.has(titleKey(link.reference || link.target));
    const replacement = replacements.get(titleKey(exact ? link.reference || link.target : link.target));
    const opening = link.start + (link.embed ? 3 : 2);
    const raw = source.slice(opening, link.end - 2), separator = raw.indexOf('|');
    const targetPart = separator < 0 ? raw : raw.slice(0, separator);
    const leading = targetPart.match(/^\s*/u)[0], trailing = targetPart.match(/\s*$/u)[0];
    const selectorAt = !exact && link.fragment ? targetPart.indexOf('#') : -1;
    // Keep the selector and every byte around it; rename only the note title.
    const beforeSelector = selectorAt >= 0 ? targetPart.slice(0, selectorAt) : targetPart;
    const between = selectorAt >= 0 ? beforeSelector.match(/\s*$/u)[0] : '';
    const suffix = selectorAt >= 0 ? between + targetPart.slice(selectorAt) : trailing;
    output += source.slice(position, link.start);
    output += `${link.embed ? '!' : ''}[[${leading}${replacement}${suffix}${separator < 0 ? '' : raw.slice(separator)}]]`;
    position = link.end;
  }
  return output + source.slice(position);
}

/** Detect a literal document class outside comments, math, verbatim, and arguments. */
export function hasDocumentClass(value) {
  const source = asSource(value);
  const parsed = parseLatex(source);
  return parsed.declarations.some((declaration) => declaration.kind === 'class' && declaration.complete &&
    !declaration.scopes.length && !declaration.environments.length && !declaration.mathScopes.length);
}

function documentParts(source, parsed) {
  const documentClass = parsed.declarations.find((declaration) => declaration.kind === 'class' && declaration.complete &&
    !declaration.scopes.length && !declaration.environments.length && !declaration.mathScopes.length);
  const document = parsed.nodes.find((node) => node.type === 'environment' && node.env === 'document');
  if (!documentClass && !document) return { body: source, offset: 0, endOffset: source.length, preamble: '', isFullDocument: false };
  if (!document) return { body: '', offset: source.length, endOffset: source.length, preamble: source, isFullDocument: true };
  const offset = document.bodyStart;
  const endOffset = document.bodyEnd ?? document.end;
  return { body: source.slice(offset, endOffset), offset, endOffset, preamble: source.slice(0, document.start), isFullDocument: true };
}

/**
 * Locate the active document body without matching commented examples or macro
 * replacements. Offsets are absolute UTF-16 positions in the original source.
 * A document still being typed may have no closing \end{document} yet.
 */
export function extractDocumentBody(value) {
  const source = asSource(value);
  return documentParts(source, parseLatex(source));
}

/** Literal, complete package declarations in document setup or at note level.
 * Comments, macro replacement bodies, local groups, math and nested environments
 * are excluded. As with the context scanner, this does not expand arbitrary TeX
 * conditionals or catcode changes. Returned spans are absolute UTF-16 offsets. */
export function latexPackageDeclarations(value) {
  const source = asSource(value), parsed = parseLatex(source);
  const parts = documentParts(source, parsed);
  return parsed.declarations.filter(item => item.kind === 'package' && item.complete &&
    item.start < parts.endOffset && !item.scopes.length && !item.environments.length && !item.mathScopes.length)
    .map(({start,end,name,packageOptions,packageNames,packageNamesStart,packageNamesEnd}) =>
      ({start,end,name,options:packageOptions,namesSource:packageNames,namesStart:packageNamesStart,namesEnd:packageNamesEnd}));
}

/** Literal top-level definitions, with exact spans for non-destructive editing.
 * A full document exposes only its preamble here: body-local declarations can
 * have intentionally different scopes and remain editable in Source. */
export function latexDefinitionDeclarations(value) {
  const source=asSource(value),parsed=parseLatex(source),parts=documentParts(source,parsed);
  const limit=parts.isFullDocument?parts.preamble.length:source.length;
  return parsed.declarations.filter(item=>item.kind==='definition'&&item.end<=limit&&
    !item.scopes.length&&!item.environments.length&&!item.mathScopes.length)
    .map(({start,end,name,complete})=>({start,end,name,complete,source:source.slice(start,end)}));
}

/**
 * Pass the user's explicit package options before the app loads its defaults.
 * Commands inside comments, replacement bodies, math and local groups are not
 * active package declarations. Raw option text (including multiline comments)
 * is retained for TeX to interpret rather than split with a comma regex.
 */
export function packageOptionPreamble(value) {
  const source = asSource(value);
  const parsed = parseLatex(source);
  const parts = documentParts(source, parsed);
  return parsed.declarations.filter((item) => item.kind === 'package' && item.complete && item.packageOptions.trim() &&
    item.start < parts.endOffset && !item.scopes.length && !item.environments.length && !item.mathScopes.length)
    .flatMap((item) => item.packageNames.replace(/%[^\r\n]*(?:\r?\n)?/g, '').split(',')
      .map((name) => name.trim()).filter(Boolean)
      .map((name) => `\\PassOptionsToPackage{${item.packageOptions}}{${name}}`)).join('\n');
}

/** Replace declarations with whitespace, retaining all source positions. */
export function maskLatexDeclarations(value, spans = []) {
  const source = asSource(value);
  let result = '', position = 0;
  for (const { start, end } of mergeSpans(spans)) {
    const first = Math.max(position, Math.max(0, start));
    const last = Math.min(source.length, end);
    if (last <= first) continue;
    result += source.slice(position, first) + source.slice(first, last).replace(/[^\r\n]/g, ' ');
    position = last;
  }
  return result + source.slice(position);
}

/**
 * Context for a Live fragment at beforeOffset (an absolute source position).
 * Keeps active preamble verbatim except its document class, hoists note-level
 * package declarations, and replays earlier macro/setup declarations in order.
 * Lexical scopes that ended before the fragment do not leak local definitions.
 * This does not pretend to execute conditionals, catcode changes or expansions;
 * the complete document compilation remains authoritative for advanced TeX.
 */
const PREAMBLE_ONLY_DECLARATIONS = new Set([
  'newtheorem', 'theoremstyle',
  'DeclareMathOperator', 'DeclarePairedDelimiter', 'DeclarePairedDelimiterX', 'DeclarePairedDelimiterXPP',
  'DeclareMathSymbol', 'DeclareMathDelimiter', 'DeclareMathAccent', 'DeclareMathAlphabet',
  'SetMathAlphabet', 'DeclareSymbolFont', 'SetSymbolFont', 'DeclareSymbolFontAlphabet',
  'numberwithin', 'newtagform', 'renewtagform',
  'setmainfont', 'setsansfont', 'setmonofont', 'setmathfont', 'newfontfamily', 'defaultfontfeatures',
  'setmainlanguage', 'setdefaultlanguage', 'setotherlanguage', 'setotherlanguages',
]);

export function extractLatexContext(value, beforeOffset = Infinity) {
  const source = asSource(value);
  const parsed = parseLatex(source);
  const parts = documentParts(source, parsed);
  const requested = typeof beforeOffset === 'object' ? beforeOffset.beforeOffset : beforeOffset;
  const limit = requested === Infinity || requested === undefined ? source.length : Math.max(0, Math.min(source.length, Number(requested) || 0));
  const bodyEnd = parts.endOffset;
  const beforeBody = parsed.declarations.filter((item) => item.start < parts.offset && parts.isFullDocument);
  const classes = beforeBody.filter((item) => item.kind === 'class');
  const bodyDeclarations = parsed.declarations.filter((item) => item.start >= parts.offset && item.start < bodyEnd);
  const packageDeclarations = bodyDeclarations.filter((item) => item.kind === 'package' && item.complete &&
    !item.scopes.length && !item.environments.length && !item.mathScopes.length);
  const preambleOnlyDeclarations = bodyDeclarations.filter((item) => item.kind === 'definition' && item.complete &&
    PREAMBLE_ONLY_DECLARATIONS.has(item.name) &&
    !item.scopes.length && !item.environments.length && !item.mathScopes.length);
  const definitionDeclarations = bodyDeclarations.filter((item) => item.kind === 'definition');
  const active = definitionDeclarations.filter((item) => item.complete && item.end <= limit && (item.global ||
    (item.scopes.every((start) => (parsed.scopeEnds.get(start) ?? source.length + 1) > limit) &&
     item.environments.every((node) => node.end > limit) && item.mathScopes.every((node) => node.end > limit))));
  const span = (item) => ({ start: item.start, end: item.end, name: item.name, kind: item.kind, complete: item.complete });
  const preamble = [
    ...(parts.preamble ? [maskLatexDeclarations(parts.preamble, classes)] : []),
    ...packageDeclarations.map((item) => source.slice(item.start, item.end)),
  ].join('\n');
  return {
    preamble,
    definitions: active.map((item) => source.slice(item.start, item.end)).join('\n'),
    definitionSpans: definitionDeclarations.map(span),
    declarationSpans: bodyDeclarations.map(span),
    packageSpans: packageDeclarations.map(span),
    preambleOnlySpans: preambleOnlyDeclarations.map(span),
    isFullDocument: parts.isFullDocument,
    bodyOffset: parts.offset,
  };
}

/** Build a compact, readable A5 article, or retain an existing full document. */
export function makeDocument(value, options = {}) {
  const source = asSource(value);
  const body = renderWikiLinksToLatex(source);
  if (hasDocumentClass(source)) return body;
  const fontSize = [10, 11, 12].includes(Number(options.fontSize)) ? Number(options.fontSize) : 12;
  const title = asSource(options.title).trim();
  return [
    `\\documentclass[${fontSize}pt]{article}`,
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage{lmodern}',
    '\\usepackage{amsmath,amssymb,amsthm,mathtools}',
    '\\usepackage[paperwidth=148mm,paperheight=210mm,margin=12mm]{geometry}',
    '\\usepackage{xcolor,graphicx,microtype}',
    '\\setlength{\\parindent}{0pt}',
    '\\setlength{\\parskip}{0.65em}',
    '\\setlength{\\emergencystretch}{2em}',
    '\\linespread{1.12}',
    '\\newtheorem{theorem}{Theorem}',
    '\\newtheorem{lemma}[theorem]{Lemma}',
    '\\newtheorem{proposition}[theorem]{Proposition}',
    '\\newtheorem{corollary}[theorem]{Corollary}',
    '\\newtheorem{claim}[theorem]{Claim}',
    '\\theoremstyle{definition}',
    '\\newtheorem{definition}[theorem]{Definition}',
    '\\newtheorem{example}[theorem]{Example}',
    '\\newtheorem{exercise}[theorem]{Exercise}',
    '\\theoremstyle{remark}',
    '\\newtheorem{remark}[theorem]{Remark}',
    ...(asSource(options.extraPreamble).trim() ? [asSource(options.extraPreamble)] : []),
    '\\begin{document}',
    ...(title ? [`\\begin{center}{\\Large\\bfseries ${/\$|\\[()[\]A-Za-z]/.test(title) ? formatLatexTitle(title) : escapeLatexText(title)}}\\end{center}`] : []),
    body,
    '\\end{document}',
    '',
  ].join('\n');
}
