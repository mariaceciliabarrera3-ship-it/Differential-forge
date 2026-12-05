'use strict';

/*
 * Minimal builders for the Atlassian Document Format, limited to the nodes the
 * postmortem trace needs, plus a reader that turns a comment body into plain
 * text for previews.
 */

const strong = () => ({ type: 'strong' });
const em = () => ({ type: 'em' });
const code = () => ({ type: 'code' });
const link = (href) => ({ type: 'link', attrs: { href } });

function text(value, marks) {
  const node = { type: 'text', text: String(value) };
  if (Array.isArray(marks) && marks.length) node.marks = marks;
  return node;
}

function paragraph(...inline) {
  return { type: 'paragraph', content: inline.filter(Boolean) };
}

function heading(level, ...inline) {
  return { type: 'heading', attrs: { level }, content: inline.filter(Boolean) };
}

function listItem(...blocks) {
  return { type: 'listItem', content: blocks.filter(Boolean) };
}

/** `items` is a list of inline arrays, for example `[[text('a'), text('b')]]`. */
function bulletList(items) {
  return { type: 'bulletList', content: items.map((inline) => listItem(paragraph(...inline))) };
}

function rule() {
  return { type: 'rule' };
}

function doc(...content) {
  return { version: 1, type: 'doc', content: content.filter(Boolean) };
}

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'listItem', 'bulletList', 'orderedList', 'codeBlock', 'blockquote', 'panel', 'tableRow']);

/** Plain text of an ADF document, truncated to `limit` characters. */
function adfToText(node, limit = 200) {
  const parts = [];
  const walk = (current) => {
    if (!current) return;
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }
    switch (current.type) {
      case 'text':
        if (typeof current.text === 'string') parts.push(current.text);
        return;
      case 'hardBreak':
        parts.push(' ');
        return;
      case 'mention':
        parts.push(`@${(current.attrs && (current.attrs.text || current.attrs.id)) || ''}`);
        return;
      case 'emoji':
        parts.push((current.attrs && (current.attrs.text || current.attrs.shortName)) || '');
        return;
      case 'inlineCard':
        parts.push(`${(current.attrs && current.attrs.url) || ''} `);
        return;
      case 'media':
      case 'mediaSingle':
      case 'mediaGroup':
        parts.push('[media] ');
        return;
      default:
        break;
    }
    if (Array.isArray(current.content)) current.content.forEach(walk);
    if (BLOCK_TYPES.has(current.type)) parts.push(' ');
  };
  walk(node);
  const result = parts.join('').replace(/\s+/g, ' ').trim();
  return result.length > limit ? `${result.slice(0, limit - 1)}…` : result;
}

module.exports = { strong, em, code, link, text, paragraph, heading, listItem, bulletList, rule, doc, adfToText };
