import { LegadoSourceRule } from "./builtin-sources";
import { load } from "cheerio/slim";
import { selectAll } from "css-select";
import { isTag, type AnyNode } from "domhandler";
import { DOMImplementation, type Element as XmlElement, type Node as XmlNode } from "@xmldom/xmldom";
import { select as selectXPath } from "xpath";

export interface BookSearchResult {
  title: string;
  author: string;
  kind?: string;
  lastChapter?: string;
  intro?: string;
  coverUrl?: string;
  bookUrl: string;
  sourceUrl: string;
  sourceName: string;
}

export interface BookInfo {
  title: string;
  author: string;
  kind?: string;
  intro?: string;
  coverUrl?: string;
  tocUrl?: string;
  lastChapter?: string;
}

export interface ChapterItem {
  index: number;
  title: string;
  url: string;
}

class UnsupportedLegadoRuleError extends Error {
  constructor() {
    super("JavaScript and network-backed Legado rules are not supported in the Worker parser");
    this.name = "UnsupportedLegadoRuleError";
  }
}

function assertSupportedLegadoRule(rule?: string): void {
  if (rule && /@js:|<js>|@get:/i.test(rule)) throw new UnsupportedLegadoRuleError();
}

function rethrowUnsupportedLegadoRule(error: unknown): void {
  if (error instanceof UnsupportedLegadoRuleError) throw error;
}

// Utility to resolve relative URLs
export function resolveUrl(relative: string, base: string): string {
  if (!relative) return "";
  relative = relative.trim();
  if (relative.startsWith("http://") || relative.startsWith("https://")) {
    return relative;
  }
  try {
    return new URL(relative, base).href;
  } catch (e) {
    return relative;
  }
}

export interface SimpleNode {
  type: "element" | "text";
  tagName?: string;
  attributes: Record<string, string>;
  children: SimpleNode[];
  text: string;
  parent?: SimpleNode;
}

type SimpleElement = SimpleNode & { type: "element"; tagName: string };

export function parseHtmlTree(html: string): SimpleNode {
  const root: SimpleNode = { type: "element", tagName: "root", attributes: {}, children: [], text: "" };
  const parsed = load(html);
  for (const child of parsed.root().children().toArray()) {
    appendHtmlNode(child, root);
  }
  return root;
}

function appendHtmlNode(source: AnyNode, parent: SimpleNode): void {
  if (source.type === "text") {
    parent.children.push({
      type: "text",
      attributes: {},
      children: [],
      text: source.data,
      parent
    });
    return;
  }

  if (!isTag(source)) return;

  const node: SimpleNode = {
    type: "element",
    tagName: source.name.toLowerCase(),
    attributes: Object.fromEntries(
      Object.entries(source.attribs).map(([name, value]) => [name.toLowerCase(), value])
    ),
    children: [],
    text: "",
    parent
  };
  parent.children.push(node);
  for (const child of source.children) {
    appendHtmlNode(child, node);
  }
}

function getNodeText(node: SimpleNode): string {
  if (node.type === "text") return node.text;
  return node.children.map(getNodeText).join(" ").replace(/\s+/g, " ").trim();
}

function getNodeTextNodes(node: SimpleNode): string[] {
  if (node.type !== "element") return [];
  return node.children
    .filter(child => child.type === "text")
    .map(child => child.text.trim())
    .filter(Boolean);
}

function getNodeOwnText(node: SimpleNode): string {
  if (node.type !== "element") return "";
  return node.children
    .filter(child => child.type === "text")
    .map(child => child.text.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getNodeHtml(node: SimpleNode, stripScriptAndStyle = false): string {
  if (node.type === "text") return escapeHtml(node.text);
  if (stripScriptAndStyle && ["script", "style"].includes(node.tagName || "")) return "";
  const attrs = Object.entries(node.attributes)
    .map(([k, v]) => `${k}="${escapeHtml(v).replace(/"/g, "&quot;")}"`)
    .join(" ");
  const open = attrs ? `<${node.tagName} ${attrs}>` : `<${node.tagName}>`;
  const childrenHtml = node.children.map(child => getNodeHtml(child, stripScriptAndStyle)).join("");
  if (/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i.test(node.tagName || "")) {
    return open;
  }
  return `${open}${childrenHtml}</${node.tagName}>`;
}

const simpleNodeAdapter = {
  isTag(node: SimpleNode): node is SimpleElement {
    return node.type === "element" && Boolean(node.tagName);
  },
  getAttributeValue(element: SimpleElement, name: string) {
    return element.attributes[name.toLowerCase()];
  },
  getChildren(node: SimpleNode) {
    return node.children;
  },
  getName(element: SimpleElement) {
    return element.tagName.toLowerCase();
  },
  getParent(element: SimpleElement) {
    return element.parent || null;
  },
  getSiblings(node: SimpleNode) {
    return node.parent?.children || [node];
  },
  getText: getNodeText,
  hasAttrib(element: SimpleElement, name: string) {
    return Object.hasOwn(element.attributes, name.toLowerCase());
  },
  removeSubsets(nodes: SimpleNode[]) {
    const nodeSet = new Set(nodes);
    return [...new Set(nodes)].filter(node => {
      let parent = node.parent;
      while (parent) {
        if (nodeSet.has(parent)) return false;
        parent = parent.parent;
      }
      return true;
    });
  }
};

export function querySelectorAll(root: SimpleNode, selectorStr: string): SimpleNode[] {
  if (!selectorStr) return [root];
  return selectAll<SimpleNode, SimpleElement>(selectorStr, root, {
    adapter: simpleNodeAdapter,
    pseudos: {
      contains: (element, value) => getNodeText(element).includes((value || "").replace(/['"]/g, ""))
    }
  });
}

type IndexSelection =
  | number
  | { start: number | null; end: number | null; step: number };

interface StepParsed {
  selector: string;
  textFilter?: string;
  indexSelection?: { exclude: boolean; values: IndexSelection[] };
}

function splitTopLevel(rule: string, separators: string[]): { parts: string[]; separator?: string } {
  const parts: string[] = [];
  let start = 0;
  let quote = "";
  let escaped = false;
  let roundDepth = 0;
  let squareDepth = 0;
  let braceDepth = 0;

  for (let index = 0; index < rule.length; index += 1) {
    const char = rule[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "(") roundDepth += 1;
    else if (char === ")") roundDepth = Math.max(0, roundDepth - 1);
    else if (char === "[") squareDepth += 1;
    else if (char === "]") squareDepth = Math.max(0, squareDepth - 1);
    else if (char === "{") braceDepth += 1;
    else if (char === "}") braceDepth = Math.max(0, braceDepth - 1);

    if (roundDepth || squareDepth || braceDepth) continue;

    const separator = separators.find(candidate => rule.startsWith(candidate, index));
    if (!separator) continue;
    parts.push(rule.slice(start, index).trim());
    start = index + separator.length;
    index = start - 1;
    return {
      parts: [...parts, ...splitTopLevel(rule.slice(start), separators).parts],
      separator
    };
  }

  return { parts: [rule.slice(start).trim()] };
}

function stripOuterParentheses(rule: string): string {
  let value = rule.trim();
  while (value.startsWith("(") && value.endsWith(")")) {
    let depth = 0;
    let quote = "";
    let escaped = false;
    let closesAtEnd = true;
    for (let index = 0; index < value.length; index += 1) {
      const char = value[index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (quote) {
        if (char === quote) quote = "";
        continue;
      }
      if (char === "'" || char === '"') quote = char;
      else if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0 && index !== value.length - 1) {
          closesAtEnd = false;
          break;
        }
      }
    }
    if (!closesAtEnd || depth !== 0) break;
    value = value.slice(1, -1).trim();
  }
  return value;
}

function splitIndexValues(value: string): IndexSelection[] {
  return value.split(",").map(part => {
    const components = part.trim().split(":");
    if (components.length === 1) return Number(components[0]);
    return {
      start: components[0] === "" ? null : Number(components[0]),
      end: components[1] === "" ? null : Number(components[1]),
      step: components[2] === undefined || components[2] === "" ? 1 : Number(components[2])
    };
  });
}

function parseLegadoStep(rawStep: string): StepParsed {
  let step = rawStep.trim();
  let indexSelection: StepParsed["indexSelection"];
  let textFilter: string | undefined;

  const bracketIndex = step.match(/\[([!+\-\d:,\s]+)\]$/);
  const legacyIndex = bracketIndex
    ? null
    : step.match(/([.!])([+-]?\d+(?::[+-]?\d+){0,2}(?:\s*,\s*[+-]?\d+(?::[+-]?\d+){0,2})*)$/);
  if (bracketIndex) {
    const expression = bracketIndex[1].trim();
    const exclude = expression.startsWith("!");
    const values = splitIndexValues(exclude ? expression.slice(1) : expression);
    if (values.every(value => typeof value === "number" ? Number.isInteger(value) : (
      (value.start === null || Number.isInteger(value.start)) &&
      (value.end === null || Number.isInteger(value.end)) &&
      Number.isInteger(value.step)
    ))) {
      indexSelection = { exclude, values };
      step = step.slice(0, -bracketIndex[0].length);
    }
  } else if (legacyIndex) {
    indexSelection = {
      exclude: legacyIndex[1] === "!",
      values: splitIndexValues(legacyIndex[2])
    };
    step = step.slice(0, -legacyIndex[0].length);
  }

  if (step.startsWith("text.")) {
    textFilter = step.substring(5);
    step = "*";
  }

  if (step.startsWith("class.")) {
    step = step.substring(6).trim().split(/\s+/)
      .map(className => `[class~="${className.replace(/["\\]/g, "\\$&")}"]`)
      .join("");
  } else if (step.startsWith("id.")) {
    const id = step.substring(3);
    step = `[id="${id.replace(/["\\]/g, "\\$&")}"]`;
  } else if (step.startsWith("tag.")) {
    step = step.substring(4);
  }

  return {
    selector: step || "*",
    textFilter,
    indexSelection
  };
}

function applyIndexSelection(nodes: SimpleNode[], selection?: StepParsed["indexSelection"]): SimpleNode[] {
  if (!selection || nodes.length === 0) return nodes;
  const selected = new Set<number>();
  const last = nodes.length - 1;

  const normalize = (index: number | null, fallback: number): number => {
    const value = index === null ? fallback : index < 0 ? nodes.length + index : index;
    return Math.max(0, Math.min(last, value));
  };

  for (const item of selection.values) {
    if (typeof item === "number") {
      const index = item < 0 ? nodes.length + item : item;
      if (index >= 0 && index <= last) selected.add(index);
      continue;
    }

    const start = normalize(item.start, 0);
    const end = normalize(item.end, last);
    const direction = start <= end ? 1 : -1;
    const step = Math.max(1, Math.abs(item.step)) * direction;
    for (let index = start; direction > 0 ? index <= end : index >= end; index += step) {
      selected.add(index);
    }
  }

  if (selection.exclude) return nodes.filter((_node, index) => !selected.has(index));
  return [...selected].map(index => nodes[index]);
}

function selectLegadoStep(root: SimpleNode, rawStep: string): SimpleNode[] {
    const parsedStep = parseLegadoStep(rawStep);
  let matches = parsedStep.selector === "children"
    ? root.children.filter(node => node.type === "element")
    : querySelectorAll(root, parsedStep.selector);
  if (parsedStep.textFilter) {
    matches = matches.filter(match => getNodeOwnText(match).includes(parsedStep.textFilter!));
  }
  return applyIndexSelection(matches, parsedStep.indexSelection);
}

function evaluateWithOperators<T>(rule: string, evaluateSingle: (part: string) => T[]): T[] {
  const expression = stripOuterParentheses(rule);
  if (!expression) return [];

  for (const operator of ["||", "&&", "%%"] as const) {
    const split = splitTopLevel(expression, [operator]);
    if (split.parts.length === 1) continue;
    if (operator === "||") {
      for (const part of split.parts) {
        const result = evaluateWithOperators(part, evaluateSingle);
        if (result.length > 0) return result;
      }
      return [];
    }
    const results = split.parts.map(part => evaluateWithOperators(part, evaluateSingle));
    if (operator === "&&") return results.flat();
    const interleaved: T[] = [];
    const maxLength = Math.max(0, ...results.map(result => result.length));
    for (let index = 0; index < maxLength; index += 1) {
      for (const result of results) {
        if (index < result.length) interleaved.push(result[index]);
      }
    }
    return interleaved;
  }
  return evaluateSingle(expression);
}

function isExtractionRule(rule: string): boolean {
  return ["text", "textNodes", "ownText", "html", "all"].includes(rule) ||
    rule.startsWith("attr.") ||
    /^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(rule);
}

function evaluateNodesSingle(root: SimpleNode, rule: string): SimpleNode[] {
  const expression = rule.trim();
  assertSupportedLegadoRule(expression);
  const xpathExpression = getXPathExpression(expression);
  if (xpathExpression !== null) return evaluateXPathNodes(root, xpathExpression);

  const cssMode = /^@css:/i.test(expression);
  const body = cssMode ? expression.slice(5) : expression;
  const parts = splitTopLevel(body, ["@"]).parts.filter(Boolean);
  if (cssMode) {
    const last = parts.at(-1) || "";
    const selectorParts = isExtractionRule(last) ? parts.slice(0, -1) : parts;
    const selector = selectorParts.join("@").trim();
    return selector ? querySelectorAll(root, selector) : [];
  }

  const steps = [...parts];
  if (steps.length > 1 && isExtractionRule(steps.at(-1)!)) steps.pop();
  if (steps.length === 0) return [root];

  let current = [root];
  for (const step of steps) {
    current = current.flatMap(node => selectLegadoStep(node, step));
    if (current.length === 0) break;
  }
  return current;
}

function queryLegadoNodes(root: SimpleNode, rule: string): SimpleNode[] {
  return evaluateWithOperators(rule, part => evaluateNodesSingle(root, part));
}

function getXPathExpression(rule: string): string | null {
  if (/^@xpath:/i.test(rule)) return rule.slice(7).trim();
  return rule.startsWith("/") ? rule : null;
}

type XPathNode = Parameters<typeof selectXPath>[1];

function isXPathNode(value: unknown): value is XPathNode {
  return value !== null && typeof value === "object" && "nodeType" in value;
}

function createXPathContext(root: SimpleNode): {
  document: XmlNode;
  context: XmlElement;
  nodes: Map<object, SimpleNode>;
} {
  const document = new DOMImplementation().createDocument(null, "root", null);
  const generatedRoot = document.documentElement;
  if (!generatedRoot) throw new Error("Unable to create XPath document");
  document.removeChild(generatedRoot);
  const nodes = new Map<object, SimpleNode>();

  const copyAttributes = (source: SimpleNode, target: XmlElement) => {
    for (const [name, value] of Object.entries(source.attributes)) target.setAttribute(name, value);
  };
  const append = (source: SimpleNode, parent: XmlNode): XmlElement | undefined => {
    if (source.type === "text") {
      const text = document.createTextNode(source.text);
      parent.appendChild(text);
      nodes.set(text, source);
      return;
    }

    const element = document.createElement(source.tagName || "div");
    copyAttributes(source, element);
    parent.appendChild(element);
    nodes.set(element, source);
    source.children.forEach(child => append(child, element));
    return element;
  };

  const sourceRoots = root.tagName === "root" ? root.children.filter(child => child.type === "element") : [root];
  if (sourceRoots.length === 1) {
    const context = append(sourceRoots[0], document);
    if (context) return { document, context, nodes };
  }
  const wrapper = document.createElement(root.tagName || "root");
  document.appendChild(wrapper);
  nodes.set(wrapper, root);
  sourceRoots.forEach(child => append(child, wrapper));
  return { document, context: wrapper, nodes };
}

function selectXPathFromXmldom(expression: string, context: XmlNode) {
  return selectXPath(expression, context as unknown as XPathNode);
}

function evaluateXPathNodes(root: SimpleNode, expression: string): SimpleNode[] {
  const { document, context, nodes } = createXPathContext(root);
  const result = selectXPathFromXmldom(expression, expression.startsWith("/") ? document : context);
  if (!Array.isArray(result)) return [];
  return result.flatMap(node => {
    const matched = nodes.get(node);
    return matched?.type === "element" ? [matched] : [];
  });
}

function evaluateXPathValues(root: SimpleNode, expression: string, baseUrl: string): string[] {
  const { document, context } = createXPathContext(root);
  const result = selectXPathFromXmldom(expression, expression.startsWith("/") ? document : context);
  const values = (Array.isArray(result) ? result : [result]).flatMap(value => {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return [String(value)];
    }
    if (!isXPathNode(value)) return [];
    const node = value;
    if (node.nodeType === 2 || node.nodeType === 3 || node.nodeType === 4) {
      return [node.nodeValue || ""];
    }
    return [node.textContent || ""];
  });
  if (/\/@(href|src)\s*$/i.test(expression) && baseUrl) {
    return values.map(value => resolveUrl(value, baseUrl));
  }
  return values;
}

function extractNodeValues(nodes: SimpleNode[], attribute: string, baseUrl: string): string[] {
  const values: string[] = [];
  for (const node of nodes) {
    let value = "";
    if (attribute === "text") value = getNodeText(node);
    else if (attribute === "textNodes") value = getNodeTextNodes(node).join("\n");
    else if (attribute === "ownText") value = getNodeOwnText(node);
    else if (attribute === "html") value = getNodeHtml(node, true);
    else if (attribute === "all") value = getNodeHtml(node);
    else if (node.type === "element") {
      const name = attribute.startsWith("attr.") ? attribute.slice(5) : attribute;
      value = node.attributes[name.toLowerCase()] || "";
      if (["href", "src"].includes(name.toLowerCase()) && value && baseUrl) {
        value = resolveUrl(value, baseUrl);
      }
      if (value && values.includes(value)) continue;
    }
    if (value) values.push(value);
  }
  return values;
}

function extractRuleValues(root: SimpleNode, rule: string, baseUrl: string): string[] {
  const expression = stripOuterParentheses(rule);
  assertSupportedLegadoRule(expression);

  const replacementParts = expression.split("##");
  const selectorExpression = replacementParts.shift()?.trim() || "";
  const xpathExpression = getXPathExpression(selectorExpression);
  if (xpathExpression !== null) {
    let values = evaluateXPathValues(root, xpathExpression, baseUrl);
    for (let index = 0; index + 1 < replacementParts.length; index += 2) {
      const pattern = replacementParts[index];
      const replacement = replacementParts[index + 1] || "";
      if (!pattern) continue;
      const regex = new RegExp(pattern, replacementParts.length > 3 ? "" : "g");
      values = values.map(value => value.replace(regex, replacement));
    }
    return values;
  }
  const cssMode = /^@css:/i.test(selectorExpression);
  const body = cssMode ? selectorExpression.slice(5) : selectorExpression;
  const parts = splitTopLevel(body, ["@"]).parts.filter(Boolean);
  let attribute = parts.pop() || "text";
  if (!cssMode && parts.length === 0 && !isExtractionRule(attribute)) {
    parts.push(attribute);
    attribute = "text";
  }
  if (attribute.startsWith("attr.")) attribute = attribute.slice(5);

  const nodes = cssMode
    ? (() => {
        const selector = parts.join("@").trim();
        return selector ? querySelectorAll(root, selector) : [];
      })()
    : parts.length
    ? parts.reduce<SimpleNode[]>((current, step) => current.flatMap(node => selectLegadoStep(node, step)), [root])
    : [root];
  let values = extractNodeValues(nodes, attribute, baseUrl);

  for (let index = 0; index + 1 < replacementParts.length; index += 2) {
    const pattern = replacementParts[index];
    const replacement = replacementParts[index + 1] || "";
    if (!pattern) continue;
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, replacementParts.length > 3 ? "" : "g");
    } catch (error) {
      throw new Error(`Invalid Legado replacement regex: ${String(error)}`);
    }
    values = values.map(value => value.replace(regex, replacement));
  }
  return values;
}

function evalRuleString(root: SimpleNode, rule?: string, baseUrl: string = ""): string {
  if (!rule?.trim()) return "";
  return evaluateWithOperators(rule, part => extractRuleValues(root, part, baseUrl))
    .join("\n")
    .trim();
}

type JsonPathStep =
  | { type: "property"; name: string; recursive?: boolean }
  | { type: "wildcard" }
  | { type: "index"; index: number }
  | { type: "union"; values: Array<string | number> }
  | { type: "slice"; start: number | null; end: number | null; step: number }
  | { type: "filter"; expression: string };

function readJsonPathBracket(path: string, start: number): { value: string; end: number } {
  let depth = 1;
  let quote = "";
  let escaped = false;
  for (let index = start + 1; index < path.length; index += 1) {
    const char = path[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (char === "[") depth += 1;
    else if (char === "]" && --depth === 0) {
      return { value: path.slice(start + 1, index).trim(), end: index + 1 };
    }
  }
  throw new Error("Unbalanced JSONPath bracket");
}

function parseJsonPath(path: string): JsonPathStep[] {
  const expression = path.replace(/^@json:/i, "").trim();
  if (!expression.startsWith("$")) throw new Error(`Unsupported JSONPath: ${path}`);

  const steps: JsonPathStep[] = [];
  let index = 1;
  while (index < expression.length) {
    if (expression[index] === ".") {
      const recursive = expression[index + 1] === ".";
      index += recursive ? 2 : 1;
      if (expression[index] === "*") {
        if (recursive) throw new Error("Recursive wildcard JSONPath is not supported");
        steps.push({ type: "wildcard" });
        index += 1;
        continue;
      }
      const start = index;
      while (index < expression.length && !".[".includes(expression[index])) index += 1;
      const name = expression.slice(start, index).trim();
      if (!name) throw new Error(`Invalid JSONPath: ${path}`);
      steps.push({ type: "property", name, recursive });
      continue;
    }

    if (expression[index] === "[") {
      const bracket = readJsonPathBracket(expression, index);
      index = bracket.end;
      const value = bracket.value;
      if (value === "*") {
        steps.push({ type: "wildcard" });
        continue;
      }
      if (value.startsWith("?(") && value.endsWith(")")) {
        steps.push({ type: "filter", expression: value.slice(2, -1).trim() });
        continue;
      }

      const values = splitTopLevel(value, [","]).parts;
      if (values.length > 1) {
        steps.push({
          type: "union",
          values: values.map(item => parseJsonPathIndexOrProperty(item))
        });
        continue;
      }

      if (value.includes(":")) {
        const [rawStart, rawEnd, rawStep] = value.split(":");
        const start = rawStart === "" ? null : Number(rawStart);
        const end = rawEnd === "" ? null : Number(rawEnd);
        const step = rawStep === undefined || rawStep === "" ? 1 : Number(rawStep);
        if ((start !== null && !Number.isInteger(start)) ||
            (end !== null && !Number.isInteger(end)) ||
            !Number.isInteger(step) || step === 0) {
          throw new Error(`Invalid JSONPath slice: [${value}]`);
        }
        steps.push({ type: "slice", start, end, step });
        continue;
      }
      const item = parseJsonPathIndexOrProperty(value);
      steps.push(typeof item === "number" ? { type: "index", index: item } : { type: "property", name: item });
      continue;
    }

    throw new Error(`Invalid JSONPath near: ${expression.slice(index)}`);
  }
  return steps;
}

function parseJsonPathIndexOrProperty(value: string): string | number {
  const item = value.trim();
  if (/^-?\d+$/.test(item)) return Number(item);
  if ((item.startsWith("'") && item.endsWith("'")) || (item.startsWith('"') && item.endsWith('"'))) {
    return item.slice(1, -1).replace(/\\(['"\\])/g, "$1");
  }
  if (/^[A-Za-z_$][\w$-]*$/.test(item)) return item;
  throw new Error(`Unsupported JSONPath selector: ${item}`);
}

function getJsonProperty(value: unknown, name: string): unknown {
  if (Array.isArray(value)) return value.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    return Object.hasOwn(item, name) ? [(item as Record<string, unknown>)[name]] : [];
  });
  if (value && typeof value === "object" && Object.hasOwn(value, name)) {
    return [(value as Record<string, unknown>)[name]];
  }
  return [];
}

function getFilterOperand(value: unknown, expression: string): unknown {
  const operand = expression.trim();
  if (operand === "@") return value;
  if (operand.startsWith("@.")) {
    return operand.slice(2).split(".").reduce<unknown>((current, key) => {
      if (current && typeof current === "object") {
        return (current as Record<string, unknown>)[key];
      }
      return undefined;
    }, value);
  }
  if ((operand.startsWith("'") && operand.endsWith("'")) || (operand.startsWith('"') && operand.endsWith('"'))) {
    return operand.slice(1, -1).replace(/\\(['"\\])/g, "$1");
  }
  if (/^-?\d+(?:\.\d+)?$/.test(operand)) return Number(operand);
  if (operand === "true") return true;
  if (operand === "false") return false;
  if (operand === "null") return null;
  throw new Error(`Unsupported JSONPath filter operand: ${operand}`);
}

function testJsonPathFilter(value: unknown, expression: string): boolean {
  const rule = stripOuterParentheses(expression);
  const alternatives = splitTopLevel(rule, ["||"]).parts;
  if (alternatives.length > 1) return alternatives.some(part => testJsonPathFilter(value, part));
  const conjunctions = splitTopLevel(rule, ["&&"]).parts;
  if (conjunctions.length > 1) return conjunctions.every(part => testJsonPathFilter(value, part));
  if (rule.startsWith("!")) return !testJsonPathFilter(value, rule.slice(1));

  const comparison = splitTopLevel(rule, [">=", "<=", "==", "!=", "=~", ">", "<"]);
  if (!comparison.separator || comparison.parts.length < 2) {
    return getFilterOperand(value, rule) !== undefined && getFilterOperand(value, rule) !== null;
  }
  const [leftExpression, ...rightParts] = comparison.parts;
  const left = getFilterOperand(value, leftExpression);
  const rightExpression = rightParts.join(comparison.separator);
  const right = comparison.separator === "=~" ? null : getFilterOperand(value, rightExpression);
  switch (comparison.separator) {
    case "==": return left === right;
    case "!=": return left !== right;
    case ">": return typeof left === "number" && typeof right === "number" && left > right;
    case "<": return typeof left === "number" && typeof right === "number" && left < right;
    case ">=": return typeof left === "number" && typeof right === "number" && left >= right;
    case "<=": return typeof left === "number" && typeof right === "number" && left <= right;
    case "=~": {
      const regexMatch = String(rightExpression).match(/^\/([\s\S]*)\/([dgimsuvy]*)$/);
      if (!regexMatch) throw new Error("JSONPath =~ filters require a /pattern/flags operand");
      return new RegExp(regexMatch[1], regexMatch[2]).test(String(left ?? ""));
    }
    default: return false;
  }
}

function applyJsonPathStep(values: unknown[], step: JsonPathStep): unknown[] {
  if (step.type === "property") {
    if (step.recursive) {
      const matches: unknown[] = [];
      const visit = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        if (!Array.isArray(value) && Object.hasOwn(value, step.name)) {
          matches.push((value as Record<string, unknown>)[step.name]);
        }
        for (const child of Array.isArray(value) ? value : Object.values(value)) visit(child);
      };
      values.forEach(visit);
      return matches;
    }
    return values.flatMap(value => getJsonProperty(value, step.name));
  }

  if (step.type === "wildcard") {
    return values.flatMap(value => {
      if (Array.isArray(value)) return value;
      if (value && typeof value === "object") return Object.values(value);
      return [];
    });
  }

  if (step.type === "index") {
    return values.flatMap(value => {
      if (!Array.isArray(value)) return [];
      const index = step.index < 0 ? value.length + step.index : step.index;
      return index >= 0 && index < value.length ? [value[index]] : [];
    });
  }

  if (step.type === "union") {
    return values.flatMap(value => step.values.flatMap(item => {
      if (Array.isArray(value) && typeof item === "number") {
        const index = item < 0 ? value.length + item : item;
        return index >= 0 && index < value.length ? [value[index]] : [];
      }
      if (value && typeof value === "object" && typeof item === "string" && Object.hasOwn(value, item)) {
        return [(value as Record<string, unknown>)[item]];
      }
      return [];
    }));
  }

  if (step.type === "slice") {
    return values.flatMap(value => {
      if (!Array.isArray(value)) return [];
      const start = step.start === null ? (step.step > 0 ? 0 : value.length - 1) :
        step.start < 0 ? value.length + step.start : step.start;
      const end = step.end === null ? (step.step > 0 ? value.length : -1) :
        step.end < 0 ? value.length + step.end : step.end;
      const selected: unknown[] = [];
      for (let index = start; step.step > 0 ? index < end : index > end; index += step.step) {
        if (index >= 0 && index < value.length) selected.push(value[index]);
      }
      return selected;
    });
  }

  return values.flatMap(value => {
    if (!Array.isArray(value)) return [];
    return value.filter(item => testJsonPathFilter(item, step.expression));
  });
}

function getJsonPathValues(root: unknown, path: string): unknown[] {
  return parseJsonPath(path).reduce(applyJsonPathStep, [root])
    .filter(value => value !== undefined && value !== null);
}

function evalJsonRule(root: unknown, rule?: string, context: Record<string, string> = {}): string {
  if (!rule) return "";
  assertSupportedLegadoRule(rule);
  const parts = rule.split("##");
  const path = parts[0].trim();
  const values = path.startsWith("$")
    ? getJsonPathValues(root, path)
    : /^@json:/i.test(path)
    ? getJsonPathValues(root, path)
    : path.includes("{{book.") ? [path] : [];
  let result = values
    .map(value => typeof value === "string" ? value : value == null ? "" : JSON.stringify(value))
    .join(" ");

  result = result.replace(/\{\{book\.([a-zA-Z0-9_]+)\}\}/g, (_match, field: string) => context[field] || "");
  for (let index = 1; index < parts.length; index += 2) {
    const pattern = parts[index];
    const replacement = parts[index + 1] || "";
    if (!pattern) continue;
    result = result.replace(new RegExp(pattern, parts.length > 3 ? "" : "g"), replacement);
  }
  return result.trim();
}

// Clean Chapter Content
export function cleanChapterContent(content: string, replaceRegexRule?: string): string {
  if (!content) return "";

  let cleaned = content
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/\r/g, "");

  if (replaceRegexRule) {
    const lines = replaceRegexRule.split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      const parts = line.split("##");
      const pattern = parts[0];
      const replace = parts[1] !== undefined ? parts[1] : "";
      if (pattern) {
        try {
          const reg = new RegExp(pattern, "gi");
          cleaned = cleaned.replace(reg, replace);
        } catch (e) {}
      }
    }
  }

  const paragraphs = cleaned
    .split("\n")
    .map(p => p.trim())
    .filter(p => p.length > 0);

  return paragraphs.map(p => "    " + p).join("\n\n");
}

// Parse Search Results
export function parseSearchResults(htmlOrJson: string, source: LegadoSourceRule, baseUrl: string): BookSearchResult[] {
  const results: BookSearchResult[] = [];

  if (htmlOrJson.trim().startsWith("{") || htmlOrJson.trim().startsWith("[")) {
    try {
      const data = JSON.parse(htmlOrJson);
      const ruleSearch = source.ruleSearch || {};
      const bookListRule = ruleSearch.bookList;
      assertSupportedLegadoRule(bookListRule);
      const configuredList = bookListRule && (bookListRule.startsWith("$") || /^@json:/i.test(bookListRule))
        ? getJsonPathValues(data, bookListRule)
        : [];
      const list = configuredList.length
        ? configuredList
        : Array.isArray(data)
        ? data
        : (data.data?.list || data.list || data.data || []);
      for (const item of list) {
        const context: Record<string, string> = {};
        const title = evalJsonRule(item, ruleSearch.name, context) || item.name || item.title || item.bookName || "";
        const author = evalJsonRule(item, ruleSearch.author, context) || item.author || item.writer || "未知作者";
        const kind = evalJsonRule(item, ruleSearch.kind, context) || item.kind || item.category || "小说";
        context.kind = kind;
        const bookUrl = evalJsonRule(item, ruleSearch.bookUrl, context) || item.bookUrl || item.url || item.link || "";
        if (title && bookUrl) {
          results.push({
            title,
            author,
            kind,
            lastChapter: evalJsonRule(item, ruleSearch.lastChapter, context) || item.lastChapter || item.latestChapter || "",
            intro: evalJsonRule(item, ruleSearch.intro, context) || item.intro || item.description || "",
            coverUrl: evalJsonRule(item, ruleSearch.coverUrl, context) || item.coverUrl || item.cover || "",
            bookUrl: resolveUrl(bookUrl, baseUrl),
            sourceUrl: source.bookSourceUrl,
            sourceName: source.bookSourceName
          });
        }
      }
      return results;
    } catch (error) {
      rethrowUnsupportedLegadoRule(error);
    }
  }

  const root = parseHtmlTree(htmlOrJson);
  const ruleSearch = source.ruleSearch || {};
  const listSelector = ruleSearch.bookList || ".bookbox";

  const itemNodes = queryLegadoNodes(root, listSelector);

  for (const node of itemNodes) {
    let name = evalRuleString(node, ruleSearch.name || "a@text", baseUrl);
    let author = evalRuleString(node, ruleSearch.author || ".author@text", baseUrl);
    let bookUrl = evalRuleString(node, ruleSearch.bookUrl || "a@href", baseUrl);
    let kind = evalRuleString(node, ruleSearch.kind || ".cat@text", baseUrl);
    let lastChapter = evalRuleString(node, ruleSearch.lastChapter || ".update a@text", baseUrl);
    let intro = evalRuleString(node, ruleSearch.intro || ".intro@text", baseUrl);
    let coverUrl = evalRuleString(node, ruleSearch.coverUrl || "img@src", baseUrl);

    if (!name) {
      const aNodes = querySelectorAll(node, "a");
      if (aNodes.length > 0) name = getNodeText(aNodes[0]).trim();
    }
    if (!bookUrl) {
      const aNodes = querySelectorAll(node, "a");
      if (aNodes.length > 0) bookUrl = aNodes[0].attributes["href"] || "";
    }
    if (bookUrl) {
      bookUrl = resolveUrl(bookUrl, baseUrl);
    }

    if (name && bookUrl) {
      results.push({
        title: name,
        author: author || "未知",
        kind: kind || "网络小说",
        lastChapter,
        intro,
        coverUrl: coverUrl ? resolveUrl(coverUrl, baseUrl) : "",
        bookUrl,
        sourceUrl: source.bookSourceUrl,
        sourceName: source.bookSourceName
      });
    }
  }

  return results.slice(0, 30);
}

// Parse Book Info
export function parseBookInfo(htmlOrJson: string, source: LegadoSourceRule, pageUrl: string): BookInfo {
  if (htmlOrJson.trim().startsWith("{") || htmlOrJson.trim().startsWith("[")) {
    try {
      const data = JSON.parse(htmlOrJson);
      const b = data.data || data;
      const ruleInfo = source.ruleBookInfo || {};
      const context: Record<string, string> = {};
      const title = evalJsonRule(data, ruleInfo.name, context) || b.name || b.title || "";
      const author = evalJsonRule(data, ruleInfo.author, context) || b.author || "未知";
      const kind = evalJsonRule(data, ruleInfo.kind, context) || b.kind || b.category || "";
      context.kind = kind;
      const tocUrl = evalJsonRule(data, ruleInfo.tocUrl, context) || b.tocUrl || "";
      return {
        title,
        author,
        kind,
        intro: evalJsonRule(data, ruleInfo.intro, context) || b.intro || b.description || "",
        coverUrl: evalJsonRule(data, ruleInfo.coverUrl, context) || b.coverUrl || b.cover || "",
        tocUrl: tocUrl ? resolveUrl(tocUrl, pageUrl) : pageUrl,
        lastChapter: evalJsonRule(data, ruleInfo.lastChapter, context) || b.lastChapter || ""
      };
    } catch (error) {
      rethrowUnsupportedLegadoRule(error);
    }
  }

  const root = parseHtmlTree(htmlOrJson);
  const ruleInfo = source.ruleBookInfo || {};

  let title = evalRuleString(root, ruleInfo.name || "h1@text", pageUrl);
  let author = evalRuleString(root, ruleInfo.author || ".author@text", pageUrl);
  let intro = evalRuleString(root, ruleInfo.intro || "#intro@text", pageUrl);
  let coverUrl = evalRuleString(root, ruleInfo.coverUrl || "img@src", pageUrl);
  let tocUrl = evalRuleString(root, ruleInfo.tocUrl || "a@href", pageUrl);
  let lastChapter = evalRuleString(root, ruleInfo.lastChapter || ".update a@text", pageUrl);

  if (!title) {
    const h1Nodes = querySelectorAll(root, "h1");
    if (h1Nodes.length > 0) title = getNodeText(h1Nodes[0]).trim();
  }

  return {
    title: title || "未知书名",
    author: author || "未知作者",
    intro,
    coverUrl: coverUrl ? resolveUrl(coverUrl, pageUrl) : "",
    tocUrl: tocUrl ? resolveUrl(tocUrl, pageUrl) : pageUrl,
    lastChapter
  };
}

// Parse Table of Contents
export function parseToc(htmlOrJson: string, source: LegadoSourceRule, baseUrl: string): ChapterItem[] {
  const chapters: ChapterItem[] = [];

  if (htmlOrJson.trim().startsWith("{") || htmlOrJson.trim().startsWith("[")) {
    try {
      const data = JSON.parse(htmlOrJson);
      const ruleToc = source.ruleToc || {};
      const chapterListRule = ruleToc.chapterList;
      assertSupportedLegadoRule(chapterListRule);
      const chapterUrlRule = ruleToc.chapterUrl?.split("\n")[0];
      if (ruleToc.chapterUrl?.includes("@js:") &&
        !(source.bookSourceUrl.startsWith("https://so.html5.qq.com") && chapterUrlRule === "$.serialID")) {
        assertSupportedLegadoRule(ruleToc.chapterUrl);
      }
      const configuredList = chapterListRule && (chapterListRule.startsWith("$") || /^@json:/i.test(chapterListRule))
        ? getJsonPathValues(data, chapterListRule)
        : [];
      const list = configuredList.length
        ? configuredList
        : data.chapters || data.data?.chapters || data.list || [];
      let idx = 1;
      for (const item of list) {
        const title = evalJsonRule(item, ruleToc.chapterName) || item.title || item.name || item.chapterName || `第${idx}章`;
        let url = evalJsonRule(item, chapterUrlRule) || item.url || item.chapterUrl || item.link || "";
        if (ruleToc.chapterUrl?.includes("@js:")) {
          const bookId = new URL(baseUrl).searchParams.get("bookId") || "";
          let chapterSequence: unknown = url;
          try {
            chapterSequence = JSON.parse(url);
          } catch {}
          const request = JSON.stringify({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ContentAnchorBatch: [{ BookID: bookId, ChapterSeqNo: [chapterSequence] }],
              Scene: "chapter"
            })
          });
          url = `https://novel.html5.qq.com/be-api/content/ads-read,${request}`;
        }
        if (title && url) {
          chapters.push({
            index: idx++,
            title,
            url: resolveUrl(url, baseUrl)
          });
        }
      }
      return chapters;
    } catch (error) {
      rethrowUnsupportedLegadoRule(error);
    }
  }

  const root = parseHtmlTree(htmlOrJson);
  const ruleToc = source.ruleToc || {};
  const listSelector = ruleToc.chapterList || "#list dd a";

  const chapterNodes = queryLegadoNodes(root, listSelector);
  let idx = 1;

  for (const node of chapterNodes) {
    let title = evalRuleString(node, ruleToc.chapterName || "text", baseUrl);
    let href = evalRuleString(node, ruleToc.chapterUrl || "href", baseUrl);

    if (!title) title = getNodeText(node).trim();
    if (!href) href = node.attributes["href"] || "";

    if (title && href) {
      chapters.push({
        index: idx++,
        title,
        url: resolveUrl(href, baseUrl)
      });
    }
  }

  // Fallback: search all <a> links containing "第" or "章"
  if (chapters.length === 0) {
    const allLinks = querySelectorAll(root, "a");
    for (const link of allLinks) {
      const text = getNodeText(link).trim();
      const href = link.attributes["href"];
      if (href && text && (text.includes("第") || text.includes("章"))) {
        const fullUrl = resolveUrl(href, baseUrl);
        if (!chapters.some(c => c.url === fullUrl)) {
          chapters.push({
            index: idx++,
            title: text,
            url: fullUrl
          });
        }
      }
    }
  }

  return chapters;
}

// Parse Chapter Content Page
export function parseChapterContent(htmlOrJson: string, source: LegadoSourceRule): string {
  if (htmlOrJson.trim().startsWith("{") || htmlOrJson.trim().startsWith("[")) {
    try {
      const data = JSON.parse(htmlOrJson);
      const raw = evalJsonRule(data, source.ruleContent?.content) || data.content || data.data?.content || data.text || "";
      return cleanChapterContent(raw, source.ruleContent?.replaceRegex);
    } catch (error) {
      rethrowUnsupportedLegadoRule(error);
    }
  }

  const root = parseHtmlTree(htmlOrJson);
  const ruleContent = source.ruleContent || {};
  const contentSelector = ruleContent.content || "#content@textNodes";

  let rawContent = evalRuleString(root, contentSelector, "");

  if (!rawContent || rawContent.length < 20) {
    const fallbacks = ["#content@textNodes", "#chaptercontent@textNodes", ".read-content@textNodes", ".txtnav@textNodes"];
    for (const fb of fallbacks) {
      rawContent = evalRuleString(root, fb, "");
      if (rawContent && rawContent.length > 30) break;
    }
  }

  return cleanChapterContent(rawContent, ruleContent.replaceRegex);
}
